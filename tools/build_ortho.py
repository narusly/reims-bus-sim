"""Photo aerienne IGN le long de la ligne O1 : sol photo-realiste, couleur reelle des toits, vrais arbres.

    python -I tools/build_ortho.py game/data/network.json data/raw/ign/ortho game/data

1. Telecharge les dalles BD ORTHO (20 cm, WMTS de la Geoplateforme IGN, sans cle) dans un couloir
   autour des traces GTFS de la O1 (cache dans data/raw/ign/ortho).
2. Les recadre en carres de 100 m alignes sur le repere du jeu : game/data/ortho/o_I_J.jpg (512 px)
   + game/data/ortho/index.json.
3. Repere les houppiers d'arbres (vert sombre et texture) : game/data/ortho/trees.json.
4. Releve la couleur des toits sur la photo et la reporte dans game/data/city.json (a relancer apres
   build_city.py).

Photographies (c) IGN, BD ORTHO, licence ouverte Etalab 2.0.
"""
import json
import math
import os
import subprocess
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

Z = 19                  # niveau WMTS (~0.195 m/px a Reims)
CHUNK, RES = 100.0, 512  # carres de 100 m, 512 px
RADIUS = 48.0           # demi-largeur du couloir photo (m)
WMTS = ("https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS"
        "&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg")


def make_proj(net):
    lat0, lon0 = net["origin"]["lat"], net["origin"]["lon"]
    kx = math.radians(1) * 6371000 * math.cos(math.radians(lat0))
    kz = math.radians(1) * 6371000
    return (lambda lat, lon: ((lon - lon0) * kx, -(lat - lat0) * kz)), (lambda x, z: (lat0 - z / kz, lon0 + x / kx))


def merc_px(lat, lon):
    n = 256 * 2 ** Z
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


def corridor_points(net):
    pts = []
    for d in net["o1"]["dirs"]:
        sh = net["shapes"][d["shape"]]
        for (x0, z0), (x1, z1) in zip(sh, sh[1:]):
            n = max(1, int(math.hypot(x1 - x0, z1 - z0) / 8))
            pts += [(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n) for i in range(n)]
    return np.array(pts)


def chunk_list(pts):
    keys = set()
    reach = RADIUS + CHUNK * 0.71
    for x, z in pts:
        for i in range(int((x - reach) // CHUNK), int((x + reach) // CHUNK) + 1):
            for j in range(int((z - reach) // CHUNK), int((z + reach) // CHUNK) + 1):
                cx, cz = (i + 0.5) * CHUNK, (j + 0.5) * CHUNK
                if (cx - x) ** 2 + (cz - z) ** 2 < reach ** 2:
                    keys.add((i, j))
    return sorted(keys)


def fetch(tiles, cache):
    """Telecharge les dalles manquantes par lots, en parallele raisonnable (6 connexions)."""
    os.makedirs(cache, exist_ok=True)
    todo = [(x, y) for x, y in tiles if not os.path.exists(os.path.join(cache, f"{x}_{y}.jpg"))]
    print(f"{len(tiles)} dalles, {len(todo)} a telecharger")
    for k in range(0, len(todo), 60):
        args = ["curl", "-sS", "--parallel", "--parallel-max", "6", "-A", "reims-bus-sim/0.1", "--retry", "3", "-m", "60"]
        for x, y in todo[k:k + 60]:
            args += ["-o", os.path.join(cache, f"{x}_{y}.jpg"), WMTS.format(z=Z, x=x, y=y)]
        subprocess.run(args)
        print(f"  {min(k + 60, len(todo))}/{len(todo)}")


def chunk_image(i, j, inv, cache):
    x0, z0 = i * CHUNK, j * CHUNK
    corners = [inv(x0, z0), inv(x0, z0 + CHUNK), inv(x0 + CHUNK, z0 + CHUNK), inv(x0 + CHUNK, z0)]  # NO, SO, SE, NE
    px = [merc_px(lat, lon) for lat, lon in corners]
    tx0, ty0 = int(min(p[0] for p in px) // 256), int(min(p[1] for p in px) // 256)
    tx1, ty1 = int(max(p[0] for p in px) // 256), int(max(p[1] for p in px) // 256)
    mosaic = Image.new("RGB", ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            p = os.path.join(cache, f"{tx}_{ty}.jpg")
            try:
                mosaic.paste(Image.open(p).convert("RGB"), ((tx - tx0) * 256, (ty - ty0) * 256))
            except (OSError, ValueError):
                pass
    quad = []
    for qx, qy in px:  # ordre attendu par PIL : haut-gauche, bas-gauche, bas-droite, haut-droite
        quad += [qx - tx0 * 256, qy - ty0 * 256]
    return mosaic.transform((RES, RES), Image.Transform.QUAD, quad, Image.Resampling.BICUBIC)


def detect_trees(img, i, j):
    """Houppiers : pixels verts et sombres, texture marquee ; un arbre par tache (ou tous les ~6 m)."""
    a = np.asarray(img).astype(np.float32) / 255
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    lum = 0.3 * r + 0.59 * g + 0.11 * b
    green = (g > r * 1.06) & (g > b * 1.04) & (lum < 0.40) & (lum > 0.06)
    tex = np.abs(lum - ndimage.uniform_filter(lum, 7))  # ecart local : feuillage granuleux, pelouse lisse
    mask = green & (ndimage.uniform_filter(tex, 9) > 0.022)
    mask = ndimage.binary_opening(mask, iterations=2)
    mask = ndimage.binary_closing(mask, iterations=2)
    lab, n = ndimage.label(mask)
    m_per_px = CHUNK / RES
    out = []
    for k, sl in enumerate(ndimage.find_objects(lab), start=1):
        if sl is None:
            continue
        blob = lab[sl] == k
        area = blob.sum() * m_per_px ** 2
        if area < 9:  # moins de 9 m2 : buisson ou bruit
            continue
        ys, xs = np.nonzero(blob)
        ys = ys + sl[0].start
        xs = xs + sl[1].start
        if area < 70:
            cx, cy = xs.mean(), ys.mean()
            out.append((cx, cy, math.sqrt(area / math.pi)))
        else:  # alignement ou bosquet : arbres repartis tous les ~6 m dans la tache
            step = int(6.0 / m_per_px)
            grid = {}
            for x, y in zip(xs, ys):
                grid.setdefault((x // step, y // step), []).append((x, y))
            for cell in grid.values():
                if len(cell) * m_per_px ** 2 > 10:
                    cx = sum(p[0] for p in cell) / len(cell)
                    cy = sum(p[1] for p in cell) / len(cell)
                    out.append((cx, cy, 3.2))
    x0, z0 = i * CHUNK, j * CHUNK
    return [(round(x0 + cx * m_per_px, 1), round(z0 + cy * m_per_px, 1), round(min(rr, 6.5), 1)) for cx, cy, rr in out]


def roof_colors(city_path, chunks, out_dir):
    """Couleur mediane des toits sur la photo (zone interieure, sans les ombres)."""
    with open(city_path, encoding="utf-8") as f:
        city = json.load(f)
    if city.get("version", 1) < 2:
        print("city.json au format v1 : couleurs de toits ignorees")
        return
    have = set(chunks)
    cache = {}
    done = 0
    for b in city["buildings"]:
        if b[0] != 0:
            continue
        xs, zs = b[6::2], b[7::2]
        cx, cz = sum(xs) / len(xs) / 10, sum(zs) / len(zs) / 10
        key = (int(cx // CHUNK), int(cz // CHUNK))
        if key not in have:
            continue
        if key not in cache:
            cache[key] = np.asarray(Image.open(os.path.join(out_dir, f"o_{key[0]}_{key[1]}.jpg")).convert("RGB")).astype(np.float32)
        img = cache[key]
        x0, z0 = key[0] * CHUNK, key[1] * CHUNK
        pts = [((x / 10 - x0) / CHUNK * RES, (z / 10 - z0) / CHUNK * RES) for x, z in zip(xs, zs)]
        ux0, ux1 = max(0, int(min(p[0] for p in pts))), min(RES - 1, int(max(p[0] for p in pts)))
        uy0, uy1 = max(0, int(min(p[1] for p in pts))), min(RES - 1, int(max(p[1] for p in pts)))
        if ux1 - ux0 < 4 or uy1 - uy0 < 4:
            continue
        # points de la grille a l'interieur du contour (test pair-impair), a 1 m au moins du bord
        yy, xx = np.mgrid[uy0:uy1 + 1:2, ux0:ux1 + 1:2]
        inside = np.zeros(xx.shape, bool)
        n = len(pts)
        for k in range(n):
            (xa, ya), (xb, yb) = pts[k], pts[(k + 1) % n]
            cond = (ya > yy) != (yb > yy)
            with np.errstate(divide="ignore", invalid="ignore"):
                xint = xa + (yy - ya) * (xb - xa) / (yb - ya)
            inside ^= cond & (xx < xint)
        inside = ndimage.binary_erosion(inside, iterations=2)
        if inside.sum() < 6:
            continue
        px = img[yy[inside], xx[inside]]
        lum = px @ np.array([0.3, 0.59, 0.11])
        lo, hi = np.percentile(lum, 30), np.percentile(lum, 80)
        keep = px[(lum >= lo) & (lum <= hi)]  # ni les ombres portees, ni les reflets des pans au soleil
        med = np.median(keep, axis=0) if len(keep) else np.median(px, axis=0)
        med = np.clip(med * 0.88, 0, 255).astype(int)  # le jeu eclaire deja les toits plein ciel
        b[5] = int(med[0]) << 16 | int(med[1]) << 8 | int(med[2])
        done += 1
    with open(city_path, "w", encoding="utf-8") as f:
        json.dump(city, f, separators=(",", ":"))
    print(f"couleur de toit relevee sur la photo pour {done} batiments")


def main(net_path, cache, data_dir):
    with open(net_path, encoding="utf-8") as f:
        net = json.load(f)
    fwd, inv = make_proj(net)
    pts = corridor_points(net)
    chunks = chunk_list(pts)
    print(f"{len(chunks)} carres de 100 m le long de la O1")
    tiles = set()
    for i, j in chunks:
        lat_a, lon_a = inv(i * CHUNK, j * CHUNK)
        lat_b, lon_b = inv((i + 1) * CHUNK, (j + 1) * CHUNK)
        (xa, ya), (xb, yb) = merc_px(lat_a, lon_a), merc_px(lat_b, lon_b)
        for tx in range(int(min(xa, xb) // 256), int(max(xa, xb) // 256) + 1):
            for ty in range(int(min(ya, yb) // 256), int(max(ya, yb) // 256) + 1):
                tiles.add((tx, ty))
    fetch(sorted(tiles), cache)
    out_dir = os.path.join(data_dir, "ortho")
    os.makedirs(out_dir, exist_ok=True)
    trees = []
    for k, (i, j) in enumerate(chunks):
        img = chunk_image(i, j, inv, cache)
        img.save(os.path.join(out_dir, f"o_{i}_{j}.jpg"), quality=82, optimize=True)
        trees += detect_trees(img, i, j)
        if (k + 1) % 25 == 0:
            print(f"  {k + 1}/{len(chunks)} carres")
    with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"attribution": "Photographies (c) IGN BD ORTHO, licence ouverte Etalab 2.0", "size": CHUNK,
                   "res": RES, "radius": RADIUS, "chunks": chunks}, f, separators=(",", ":"))
    with open(os.path.join(out_dir, "trees.json"), "w", encoding="utf-8") as f:
        json.dump([v for t in trees for v in t], f, separators=(",", ":"))
    print(f"{len(trees)} arbres reperes sur la photo")
    roof_colors(os.path.join(data_dir, "city.json"), chunks, out_dir)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
