"""Photo aerienne IGN le long de la ligne O1 : sol photo-realiste, couleur reelle des toits, vrais arbres.

    python -I tools/build_ortho.py game/data/network.json data/raw/ign/ortho game/data

1. Telecharge les dalles BD ORTHO (20 cm, WMTS de la Geoplateforme IGN, sans cle) dans un couloir
   autour des traces GTFS de la O1 (cache dans data/raw/ign/ortho).
2. Les recadre en carres de 96 m (12 cases de la grille du relief, tools/build_terrain.py) alignes sur le
   repere du jeu : game/data/ortho/o_I_J.jpg (512 px) + game/data/ortho/index.json.
3. Repere les houppiers d'arbres (vert sombre et texture) : game/data/ortho/trees.json.
4. Efface les voitures (en circulation ou garees) : la chaussee (largeur OSM) et les parkings sont repaves avec
   un enrobe propre de la teinte locale de la photo (les grandes ombres restent) ; seuls les marquages au sol
   (traits clairs etroits) sont repris de la photo.
5. Releve la couleur des toits sur la photo et la reporte dans game/data/city.json (a relancer apres
   build_city.py).

Photographies (c) IGN, BD ORTHO, licence ouverte Etalab 2.0 ; rues et parkings (c) contributeurs OpenStreetMap.
"""
import json
import math
import os
import subprocess
import sys
import warnings

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from numpy.lib.stride_tricks import sliding_window_view

Z = 19                  # niveau WMTS (~0.195 m/px a Reims)
CHUNK, RES = 96.0, 512   # carres de 96 m (12 cases de 8 m du relief), 512 px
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


# --- Chaussee sans voitures ------------------------------------------------------------------------------
OVERPASS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter"]


def fetch_parkings(chunks, inv, fwd, cache):
    """Parkings a ciel ouvert (OSM amenity=parking) sur l'emprise des carres photo."""
    path = os.path.join(cache, "parkings.json")
    if not os.path.exists(path):
        xs = [i * CHUNK for i, _ in chunks] + [(i + 1) * CHUNK for i, _ in chunks]
        zs = [j * CHUNK for _, j in chunks] + [(j + 1) * CHUNK for _, j in chunks]
        n, w = inv(min(xs), min(zs))
        s, e = inv(max(xs), max(zs))
        q = (f"[out:json][timeout:120][bbox:{s:.6f},{w:.6f},{n:.6f},{e:.6f}];"
             'way["amenity"="parking"]["parking"!~"underground|multi-storey|rooftop"];out geom;')
        for k in range(4):
            r = subprocess.run(["curl", "-sS", "--fail", "-m", "180", "-A", "reims-bus-sim/0.1", "--data-urlencode",
                                f"data={q}", "-o", path + ".part", OVERPASS[k % 2]])
            if r.returncode == 0:
                os.replace(path + ".part", path)
                break
        else:
            print("parkings OSM indisponibles : seules les rues seront nettoyees")
            return []
    with open(path, encoding="utf-8") as f:
        els = json.load(f)["elements"]
    return [[fwd(p["lat"], p["lon"]) for p in el["geometry"]] for el in els if el.get("geometry") and len(el["geometry"]) >= 4]


def chunk_masks(i, j, roads, parkings, bridges, buildings=(), rails=()):
    """Masques du carre (i, j) : chaussee elargie (stationnement), axe de chaussee, parkings, dessous des ponts,
    et ce qu'il ne faut jamais repeindre (toits, voies ferrees)."""
    x0, z0, k = i * CHUNK, j * CHUNK, RES / CHUNK

    def to_px(x, z):
        return ((x - x0) * k, (z - z0) * k)

    out = {}
    for name, extra in (("road", 0.7), ("core", -1.0)):  # chaussee OSM + 70 cm de chaque cote
        im = Image.new("L", (RES, RES), 0)
        d = ImageDraw.Draw(im)
        for w, pts in roads:
            ww = max(1.5, w + 2 * extra) * k
            px = [to_px(x, z) for x, z in pts]
            d.line(px, fill=255, width=int(round(ww)), joint="curve")
            for x, z in (px[0], px[-1]):
                d.ellipse([x - ww / 2, z - ww / 2, x + ww / 2, z + ww / 2], fill=255)
        out[name] = np.asarray(im) > 0
    im = Image.new("L", (RES, RES), 0)
    d = ImageDraw.Draw(im)
    for poly in parkings:
        d.polygon([to_px(x, z) for x, z in poly], fill=255)
    out["park"] = np.asarray(im) > 0
    im = Image.new("L", (RES, RES), 0)
    d = ImageDraw.Draw(im)
    for w, pts in bridges:
        d.line([to_px(x, z) for x, z in pts], fill=255, width=int(round((w + 1.5) * k)))
    out["bridge"] = (np.asarray(im) > 0) & out["road"]
    im = Image.new("L", (RES, RES), 0)
    d = ImageDraw.Draw(im)
    for poly in buildings:
        d.polygon([to_px(x, z) for x, z in poly], fill=255)
    for pts in rails:
        d.line([to_px(x, z) for x, z in pts], fill=255, width=int(round(5.0 * k)))
    out["keep"] = (np.asarray(im) > 0) & ~out["bridge"]
    return out


def _nanmedian(v, axis):
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return np.nanmedian(v, axis=axis)


def masked_block_median(a, mask, blk=4):
    """Mediane par blocs de blk x blk pixels, en ne gardant que les pixels du masque (NaN si trop peu)."""
    H = a.shape[0] // blk
    v = np.where(mask[..., None], a, np.nan).reshape(H, blk, H, blk, 3).transpose(0, 2, 1, 3, 4).reshape(H, H, blk * blk, 3)
    cnt = mask.reshape(H, blk, H, blk).sum(axis=(1, 3))
    med = _nanmedian(v, 2)
    med[cnt < blk * blk // 4] = np.nan
    return med


def window_median(blocks, r):
    """Mediane glissante (fenetre de (2r+1)^2 blocs) qui ignore les NaN."""
    pad = np.pad(blocks, ((r, r), (r, r), (0, 0)), constant_values=np.nan)
    win = sliding_window_view(pad, (2 * r + 1, 2 * r + 1), axis=(0, 1))  # (H, H, 3, w, w)
    return _nanmedian(win.reshape(*win.shape[:3], -1), 3)


def fill_nan_nearest(b):
    bad = np.isnan(b[..., 0])
    if bad.all():
        return None
    if bad.any():
        idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
        b = b[idx[0], idx[1]]
    return b


def upsample(b, blk=4):
    """Blocs -> pixels, interpolation bilineaire entre les centres de blocs."""
    H = b.shape[0]
    y = (np.arange(H * blk) + 0.5) / blk - 0.5
    y0 = np.clip(np.floor(y).astype(int), 0, H - 1)
    y1 = np.clip(y0 + 1, 0, H - 1)
    t = np.clip(y - np.floor(y), 0, 1)
    rows = b[y0] * (1 - t)[:, None, None] + b[y1] * t[:, None, None]
    return rows[:, y0] * (1 - t)[None, :, None] + rows[:, y1] * t[None, :, None]


LUMA = np.array([0.3, 0.59, 0.11], np.float32)
DISK4 = np.hypot(*np.mgrid[-2:3, -2:3]) <= 1.6   # ~4 px (75 cm) : un marquage est plus etroit, une voiture plus large


def clean_cars(img, m, seed):
    """Chaussee et parkings sans voitures : on repave avec un enrobe propre (teinte locale de la photo, qui garde
    les grandes ombres des facades) et on ne reprend de la photo que les marquages au sol. Renvoie (image, pixels)."""
    a = np.asarray(img).astype(np.float32)
    area = (m["road"] | m["park"]) & ~m["keep"]
    if area.sum() < 400:
        return img, 0
    lum = a @ LUMA
    sat = a.max(axis=2) - a.min(axis=2)
    # Marquages a garder : traits clairs etroits (moins de ~75 cm de large), blancs ou jaunes
    tophat = lum - ndimage.grey_opening(lum, footprint=DISK4)
    paint = (tophat > 22) & area & ((sat < 40) | ((a[..., 0] > a[..., 2] + 30) & (a[..., 1] > a[..., 2] + 15)))
    # un marquage est long (trait, bande de passage pieton, fleche) ; un reflet de carrosserie est court
    lab, n = ndimage.label(ndimage.binary_dilation(paint, iterations=1))
    if n:
        keep = np.zeros(n + 1, bool)
        for k, sl in enumerate(ndimage.find_objects(lab), start=1):
            if sl is not None and max(sl[0].stop - sl[0].start, sl[1].stop - sl[1].start) >= 9:  # ~1,7 m
                keep[k] = True
        paint &= keep[lab]
    road = m["road"] & area & ~m["bridge"]
    # Pixels d'enrobe plausibles : gris, ni voiture claire ni tache tres sombre (les ombres restent)
    asph = road & ~paint & (sat < 35) & (lum > 25)
    if asph.sum() > 200:
        ref = np.median(a[asph], axis=0)
        asph &= lum < ref @ LUMA + 30
    elif road.sum() > 50:
        ref = np.median(a[road], axis=0)
    else:
        ref = np.median(a.reshape(-1, 3), axis=0)
    bg = fill_nan_nearest(window_median(masked_block_median(a, asph), 6))
    if bg is None:
        bg = np.broadcast_to(ref, (RES // 4, RES // 4, 3)).copy()
    for ch in range(3):  # pas de marbrures : variations lentes seulement (ombres portees, usure)
        bg[..., ch] = ndimage.gaussian_filter(bg[..., ch], 2.0, mode="nearest")
    B = upsample(bg)
    B[m["park"] & ~m["road"]] = ref  # parkings : voitures et ombre d'arbres dominent, enrobe des rues voisines
    rng = np.random.default_rng(abs(seed))
    grain = ndimage.gaussian_filter(rng.normal(0, 1, (RES, RES)).astype(np.float32), 1.1)
    grain *= 2.6 / (grain.std() + 1e-6)
    new = B + grain[..., None]
    pm = ndimage.gaussian_filter(ndimage.binary_dilation(paint, iterations=1).astype(np.float32), 0.6)[..., None]
    new = new * (1 - pm) + a * pm
    w = np.minimum(1.0, ndimage.gaussian_filter(area.astype(np.float32), 1.2) * 1.6)
    w = np.where(area, np.maximum(w, 0.9), w * 0.8)[..., None]  # bord fondu sur ~40 cm
    out = a * (1 - w) + new * w
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)), int(area.sum())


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


def load_ways(data_dir):
    """Rues carrossables (city.json) et ponts (terrain.json) : (largeur, [(x, z)...]) en metres."""
    with open(os.path.join(data_dir, "city.json"), encoding="utf-8") as f:
        city = json.load(f)
    roads = [(r[1] / 10, [(r[i] / 10, r[i + 1] / 10) for i in range(2, len(r) - 1, 2)]) for r in city["roads"] if r[0] != 1]
    off = 6 if city.get("version", 1) >= 2 else 2
    buildings = [(0, [(b[i] / 10, b[i + 1] / 10) for i in range(off, len(b) - 1, 2)]) for b in city["buildings"] if b[0] in (0, 6)]
    rails = [(0, [(r[i] / 10, r[i + 1] / 10) for i in range(0, len(r) - 1, 2)]) for r in city["rails"]]
    bridges = []
    tpath = os.path.join(data_dir, "terrain.json")
    if os.path.exists(tpath):
        with open(tpath, encoding="utf-8") as f:
            for b in json.load(f)["bridges"]:
                bridges.append((b[1] / 10, [(b[i] / 10, b[i + 1] / 10) for i in range(4, len(b) - 1, 2)]))
    return roads, bridges, buildings, rails


def near_chunk(ways, i, j, pad=20.0):
    x0, z0, x1, z1 = i * CHUNK - pad, j * CHUNK - pad, (i + 1) * CHUNK + pad, (j + 1) * CHUNK + pad
    return [w for w in ways if any(x0 <= x <= x1 and z0 <= z <= z1 for x, z in w[1])
            or any(min(a[0], b[0]) <= x1 and max(a[0], b[0]) >= x0 and min(a[1], b[1]) <= z1 and max(a[1], b[1]) >= z0
                   for a, b in zip(w[1], w[1][1:]))]


def main(net_path, cache, data_dir, only=None):
    with open(net_path, encoding="utf-8") as f:
        net = json.load(f)
    fwd, inv = make_proj(net)
    pts = corridor_points(net)
    chunks = chunk_list(pts)
    print(f"{len(chunks)} carres de {CHUNK:g} m le long de la O1")
    tiles = set()
    for i, j in chunks:  # les 4 coins, comme chunk_image (sinon une dalle de bord peut manquer : carre noir)
        px = [merc_px(*inv(x, z)) for x in (i * CHUNK, (i + 1) * CHUNK) for z in (j * CHUNK, (j + 1) * CHUNK)]
        for tx in range(int(min(p[0] for p in px) // 256), int(max(p[0] for p in px) // 256) + 1):
            for ty in range(int(min(p[1] for p in px) // 256), int(max(p[1] for p in px) // 256) + 1):
                tiles.add((tx, ty))
    fetch(sorted(tiles), cache)
    out_dir = os.path.join(data_dir, "ortho")
    os.makedirs(out_dir, exist_ok=True)
    roads, bridges, buildings, rails = load_ways(data_dir)
    parkings = fetch_parkings(chunks, inv, fwd, os.path.join(cache, "..", "..", "osm"))
    parkings = [(0, p) for p in parkings]
    print(f"{len(roads)} rues, {len(parkings)} parkings, {len(bridges)} ponts pour le nettoyage des voitures")
    if only:  # essai sur quelques carres : python ... "i,j;i,j" -> images avant/apres dans data/raw/ortho_test
        test_dir = os.path.join(cache, "..", "..", "ortho_test")
        os.makedirs(test_dir, exist_ok=True)
        for key in only.split(";"):
            i, j = map(int, key.split(","))
            img = chunk_image(i, j, inv, cache)
            m = chunk_masks(i, j, near_chunk(roads, i, j), [p for _, p in near_chunk(parkings, i, j)], near_chunk(bridges, i, j),
                            [p for _, p in near_chunk(buildings, i, j, 2)], [p for _, p in near_chunk(rails, i, j)])
            out, n = clean_cars(img, m, i * 7919 + j)
            both = Image.new("RGB", (RES * 2, RES))
            both.paste(img, (0, 0)); both.paste(out, (RES, 0))
            both.save(os.path.join(test_dir, f"t_{i}_{j}.jpg"), quality=90)
            print(f"  {i},{j} : {n * (CHUNK / RES) ** 2:.0f} m2 repaves")
        return
    trees, painted = [], 0
    for k, (i, j) in enumerate(chunks):
        img = chunk_image(i, j, inv, cache)
        trees += detect_trees(img, i, j)  # sur la photo d'origine (les houppiers au-dessus des rues comptent)
        m = chunk_masks(i, j, near_chunk(roads, i, j), [p for _, p in near_chunk(parkings, i, j)], near_chunk(bridges, i, j),
                        [p for _, p in near_chunk(buildings, i, j, 2)], [p for _, p in near_chunk(rails, i, j)])
        img, n = clean_cars(img, m, i * 7919 + j)
        painted += n
        img.save(os.path.join(out_dir, f"o_{i}_{j}.jpg"), quality=82, optimize=True)
        if (k + 1) % 25 == 0:
            print(f"  {k + 1}/{len(chunks)} carres")
    print(f"chaussee et parkings repaves sans voitures : {painted * (CHUNK / RES) ** 2 / 1e4:.1f} ha")
    with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"attribution": "Photographies (c) IGN BD ORTHO, licence ouverte Etalab 2.0", "size": CHUNK,
                   "res": RES, "radius": RADIUS, "chunks": chunks}, f, separators=(",", ":"))
    with open(os.path.join(out_dir, "trees.json"), "w", encoding="utf-8") as f:
        json.dump([v for t in trees for v in t], f, separators=(",", ":"))
    print(f"{len(trees)} arbres reperes sur la photo")
    roof_colors(os.path.join(data_dir, "city.json"), chunks, out_dir)


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    main(*sys.argv[1:])
