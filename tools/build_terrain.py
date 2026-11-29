"""Relief du jeu : grille d'altitude (LiDAR HD de l'IGN) et ponts (OpenStreetMap).

    python -I tools/build_terrain.py game/data/network.json game/data/city.json data/raw game/data

1. Telecharge le modele numerique de terrain LiDAR HD (sol nu, sans batiments ni arbres) sur toute la zone du
   jeu via le WMS de la Geoplateforme IGN (sans cle), au pas de 4 m, puis le moyenne au pas de 8 m.
   Les trous eventuels du LiDAR sont combles par le RGE ALTI.
2. Telecharge les ponts OSM (routes, voies ferrees, tram) : le terrain LiDAR passe sous les ponts (il « voit »
   le canal ou les rails en dessous), le jeu pose donc les tabliers a part, d'une culee a l'autre.
3. Ecrit game/data/terrain.bin (Int16, centimetres au-dessus de l'altitude de l'origine, lignes = z croissant)
   et game/data/terrain.json (grille, ponts, attribution).

Altimetrie (c) IGN, LiDAR HD et RGE ALTI, licence ouverte Etalab 2.0 ; ponts (c) contributeurs OpenStreetMap.
"""
import json
import math
import os
import subprocess
import sys
import time

import numpy as np

CELL = 8.0        # pas de la grille du jeu (m)
FETCH = 4.0       # pas de telechargement (m), moyenne 2 x 2 ensuite
MARGIN = 700.0    # marge autour des donnees de la ville (m) : le relief reste visible jusqu'au brouillard
TILE_PX = 1000    # taille des requetes WMS
WMS = ("https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={layer}&STYLES="
       "&CRS=EPSG:4326&BBOX={s:.7f},{w:.7f},{n:.7f},{e:.7f}&WIDTH={W}&HEIGHT={H}&FORMAT=image/x-bil;bits=32")
LIDAR = "IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G"
RGEALTI = "ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES"
OVERPASS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter"]
UA = "reims-bus-sim/0.1"


def make_proj(net):
    lat0, lon0 = net["origin"]["lat"], net["origin"]["lon"]
    kx = math.radians(1) * 6371000 * math.cos(math.radians(lat0))
    kz = math.radians(1) * 6371000
    return (lambda lat, lon: ((lon - lon0) * kx, -(lat - lat0) * kz)), (lambda x, z: (lat0 - z / kz, lon0 + x / kx))


def curl(url, out, data=None, tries=5):
    for attempt in range(tries):
        args = ["curl", "-sS", "--fail", "-m", "240", "-A", UA, "-o", out + ".part"]
        if data:
            args += ["--data-urlencode", data]
        r = subprocess.run(args + [url])
        if r.returncode == 0:
            os.replace(out + ".part", out)
            return
        print(f"  echec (code {r.returncode}), nouvel essai")
        time.sleep(8 * (attempt + 1))
    raise SystemExit(f"Telechargement impossible : {url[:120]}")


def city_bounds(city):
    xs, zs = [], []
    for b in city["buildings"]:
        xs += b[6::2] if city.get("version", 1) >= 2 else b[2::2]
        zs += b[7::2] if city.get("version", 1) >= 2 else b[3::2]
    for r in city["roads"]:
        xs += r[2::2]
        zs += r[3::2]
    return min(xs) / 10, max(xs) / 10, min(zs) / 10, max(zs) / 10


def fetch_grid(layer, x0, z0, nx, nz, step, inv, cache, tag):
    """Grille (nz, nx) d'altitudes au pas step, coin (x0, z0), par requetes WMS de TILE_PX pixels."""
    os.makedirs(cache, exist_ok=True)
    out = np.full((nz, nx), np.nan, np.float32)
    for tj in range(0, nz, TILE_PX):
        for ti in range(0, nx, TILE_PX):
            W, H = min(TILE_PX, nx - ti), min(TILE_PX, nz - tj)
            # bords des pixels : le centre du pixel (i, j) tombe sur x0 + (i + 0.5) * step
            xa, xb = x0 + ti * step, x0 + (ti + W) * step
            za, zb = z0 + tj * step, z0 + (tj + H) * step
            n, w = inv(xa, za)
            s, e = inv(xb, zb)
            path = os.path.join(cache, f"{tag}_{ti}_{tj}_{W}x{H}.bil")
            if not os.path.exists(path):
                curl(WMS.format(layer=layer, s=s, w=w, n=n, e=e, W=W, H=H), path)
            raw = np.fromfile(path, "<f4")
            if raw.size != W * H:
                raise SystemExit(f"Reponse inattendue pour {path} ({raw.size} valeurs)")
            out[tj:tj + H, ti:ti + W] = raw.reshape(H, W)  # ligne 0 = nord = z le plus petit
    out[(out < -100) | (out > 5000)] = np.nan
    return out


def fetch_bridges(inv, bbox, cache):
    path = os.path.join(cache, "bridges.json")
    if not os.path.exists(path):
        x0, x1, z0, z1 = bbox
        n, w = inv(x0, z0)
        s, e = inv(x1, z1)
        q = (f"[out:json][timeout:180][bbox:{s:.6f},{w:.6f},{n:.6f},{e:.6f}];"
             '(way["bridge"]["bridge"!="no"]["highway"];way["bridge"]["bridge"!="no"]["railway"~"^(rail|tram|light_rail)$"];);out geom;')
        for k in range(len(OVERPASS) * 2):
            try:
                curl(OVERPASS[k % len(OVERPASS)], path, data=f"data={q}", tries=1)
                break
            except SystemExit:
                time.sleep(10)
        else:
            raise SystemExit("Impossible de telecharger les ponts OSM")
    with open(path, encoding="utf-8") as f:
        return json.load(f)["elements"]


ROAD_W = {"motorway": 11, "trunk": 10, "primary": 9, "secondary": 8, "tertiary": 7, "residential": 6,
          "unclassified": 6, "service": 4.5, "living_street": 5, "pedestrian": 6, "footway": 3, "cycleway": 3,
          "path": 2.5, "steps": 3, "motorway_link": 7, "trunk_link": 7, "primary_link": 7, "secondary_link": 7}


def main(net_path, city_path, raw_dir, data_dir):
    with open(net_path, encoding="utf-8") as f:
        net = json.load(f)
    with open(city_path, encoding="utf-8") as f:
        city = json.load(f)
    fwd, inv = make_proj(net)
    bx0, bx1, bz0, bz1 = city_bounds(city)
    x0 = math.floor((bx0 - MARGIN) / CELL) * CELL
    z0 = math.floor((bz0 - MARGIN) / CELL) * CELL
    nx = int(math.ceil((bx1 + MARGIN - x0) / CELL)) + 1
    nz = int(math.ceil((bz1 + MARGIN - z0) / CELL)) + 1
    print(f"grille {nx} x {nz} au pas de {CELL:g} m ({nx * CELL / 1000:.1f} x {nz * CELL / 1000:.1f} km)")

    # Les sommets de la grille du jeu sont en (x0 + i*CELL, z0 + j*CELL) : on telecharge au pas FETCH des
    # pixels centres de facon a ce que la moyenne 2 x 2 tombe exactement sur ces sommets.
    k = int(round(CELL / FETCH))
    fx0, fz0 = x0 - CELL / 2, z0 - CELL / 2
    fnx, fnz = nx * k, nz * k
    cache = os.path.join(raw_dir, "ign", "alti")
    fine = fetch_grid(LIDAR, fx0, fz0, fnx, fnz, FETCH, inv, cache, "lidar")
    miss = np.isnan(fine).mean()
    if miss > 0:
        print(f"LiDAR HD absent sur {miss * 100:.1f} % de la zone : complement RGE ALTI")
        rge = fetch_grid(RGEALTI, fx0, fz0, fnx, fnz, FETCH, inv, cache, "rge")
        fine = np.where(np.isnan(fine), rge, fine)
    if np.isnan(fine).any():
        fine = np.where(np.isnan(fine), np.nanmedian(fine), fine)
    grid = fine.reshape(nz, k, nx, k).mean(axis=(1, 3))

    def h_at(x, z):
        fi, fj = (x - x0) / CELL, (z - z0) / CELL
        i, j = min(max(int(fi), 0), nx - 2), min(max(int(fj), 0), nz - 2)
        u, v = min(max(fi - i, 0), 1), min(max(fj - j, 0), 1)
        return float((grid[j, i] * (1 - u) + grid[j, i + 1] * u) * (1 - v) + (grid[j + 1, i] * (1 - u) + grid[j + 1, i + 1] * u) * v)

    base = round(h_at(0, 0), 2)
    print(f"altitude a l'origine (parvis de la cathedrale) : {base} m ; min {grid.min():.1f} m, max {grid.max():.1f} m")

    # --- Ponts -------------------------------------------------------------------------------------------
    bridges = []
    for el in fetch_bridges(inv, (x0, x0 + nx * CELL, z0, z0 + nz * CELL), os.path.join(raw_dir, "osm")):
        tags, geom = el.get("tags", {}), el.get("geometry")
        if not geom or len(geom) < 2 or tags.get("layer", "1").startswith("-"):
            continue
        pts = [fwd(p["lat"], p["lon"]) for p in geom]
        L = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))
        if L < 6:
            continue
        hw, rw = tags.get("highway"), tags.get("railway")
        if hw in ("proposed", "construction", "abandoned", "platform"):
            continue
        kind = 0 if hw else (2 if rw in ("tram", "light_rail") else 1)
        w = ROAD_W.get(hw, 5) if hw else 4.0

        def outside(p, q):  # altitude de la culee : point le plus haut du sol juste au-dela du bout du pont
            dx, dz = p[0] - q[0], p[1] - q[1]
            n = math.hypot(dx, dz) or 1
            return max(h_at(p[0] + dx / n * d, p[1] + dz / n * d) for d in (0, 2, 4, 6, 8, 10))

        y0, y1 = outside(pts[0], pts[1]), outside(pts[-1], pts[-2])
        if abs(y1 - y0) > 0.06 * L + 0.3:  # culee « dans le trou » (ponts accoles, tranchee large) : tablier de niveau
            y0 = y1 = max(y0, y1)

        def extend(p, q, y):  # prolonge le tablier tant que le sol reste nettement plus bas (passage biais)
            dx, dz = p[0] - q[0], p[1] - q[1]
            n = math.hypot(dx, dz) or 1
            d = 0.0
            while d < 30 and h_at(p[0] + dx / n * (d + 1), p[1] + dz / n * (d + 1)) < y - 0.6:
                d += 1
            return (p[0] + dx / n * d, p[1] + dz / n * d)

        pts[0], pts[-1] = extend(pts[0], pts[1], y0), extend(pts[-1], pts[-2], y1)
        L = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))
        # ce n'est un vrai pont (tablier au-dessus du sol) que si le sol plonge en dessous (releve tous les 3 m)
        depth, acc = 0.0, 0.0
        for a, b in zip(pts, pts[1:]):
            seg = math.hypot(b[0] - a[0], b[1] - a[1])
            for t in np.arange(0, seg, 3.0):
                x, z = a[0] + (b[0] - a[0]) * t / seg, a[1] + (b[1] - a[1]) * t / seg
                depth = max(depth, y0 + (y1 - y0) * (acc + t) / L - h_at(x, z))
            acc += seg
        if depth < 1.0:
            continue
        bridges.append([kind, int(round(w * 10)), int(round((y0 - base) * 100)), int(round((y1 - base) * 100))]
                       + [int(round(v * 10)) for p in pts for v in p])
    print(f"{len(bridges)} ponts au-dessus d'un creux du terrain")

    rel = np.clip(np.round((grid - base) * 100), -32767, 32767).astype("<i2")
    os.makedirs(data_dir, exist_ok=True)
    rel.tofile(os.path.join(data_dir, "terrain.bin"))
    meta = {"attribution": "Altimetrie (c) IGN LiDAR HD / RGE ALTI, licence ouverte Etalab 2.0 ; ponts (c) contributeurs OpenStreetMap",
            "x0": x0, "z0": z0, "cell": CELL, "nx": nx, "nz": nz, "base": base, "scale": 0.01, "bridges": bridges}
    with open(os.path.join(data_dir, "terrain.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(f"-> terrain.bin ({os.path.getsize(os.path.join(data_dir, 'terrain.bin')) / 1e6:.1f} Mo) + terrain.json")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    main(*sys.argv[1:])
