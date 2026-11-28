"""Construit game/data/city.json (batiments, rues, parcs, eau, rails, arbres) depuis OpenStreetMap.

Usage : python -I tools/build_city.py game/data/network.json data/raw/osm game/data/city.json

1. Telecharge via Overpass, par tuiles de 1 km, les objets OSM autour de la O1 et du tram
   (cache dans data/raw/osm/tiles/ ; supprimer le dossier pour tout retelecharger),
   puis garde ceux qui sont dans le couloir.
2. Convertit en coordonnees locales (decimetres entiers) et calcule les hauteurs.

Donnees (c) contributeurs OpenStreetMap, licence ODbL.
"""
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import time

R_O1, R_TRAM = 380, 230  # rayon du couloir en metres
OVERPASS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter",  # miroir rapide
            "https://overpass-api.de/api/interpreter"]


def load_network(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def make_proj(net):
    lat0, lon0 = net["origin"]["lat"], net["origin"]["lon"]
    kx = math.radians(1) * 6371000 * math.cos(math.radians(lat0))
    kz = math.radians(1) * 6371000

    def fwd(lat, lon):
        return (lon - lon0) * kx, -(lat - lat0) * kz

    def inv(x, z):
        return lat0 - z / kz, lon0 + x / kx

    return fwd, inv


def corridors(net):
    """Couloirs (rayon, polyligne locale) : 2 sens de la O1 + traces de tram distincts les plus longs."""
    out = [(R_O1, net["shapes"][d["shape"]]) for d in net["o1"]["dirs"]]
    tram = sorted({p["shape"] for p in net["tram"]["patterns"]}, key=lambda s: -len(net["shapes"][s]))
    seen_ends = set()
    for s in tram:
        pts = net["shapes"][s]
        end = tuple(round(v / 200) for v in pts[0] + pts[-1])
        if end in seen_ends or tuple(reversed(end)) in seen_ends:
            continue
        seen_ends.add(end)
        out.append((R_TRAM, pts))
        if len(seen_ends) >= 4:
            break
    return out


class CorridorIndex:
    """Test rapide « ce point est-il dans un couloir ? » (points du trace tous les 15 m, grille de 100 m)."""

    def __init__(self, corr):
        self.cell, self.grid, self.rmax = 100.0, {}, max(r for r, _ in corr)
        for r, pts in corr:
            for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
                n = max(1, int(math.hypot(x1 - x0, z1 - z0) / 15))
                for i in range(n + 1):
                    x, z = x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n
                    self.grid.setdefault((int(x // self.cell), int(z // self.cell)), []).append((x, z, r))

    def dist_ok(self, x, z, margin=0.0):
        k = int(math.ceil((self.rmax + margin) / self.cell))
        cx, cz = int(x // self.cell), int(z // self.cell)
        for i in range(cx - k, cx + k + 1):
            for j in range(cz - k, cz + k + 1):
                for px, pz, r in self.grid.get((i, j), ()):
                    if (px - x) ** 2 + (pz - z) ** 2 <= (r + margin) ** 2:
                        return True
        return False


TILE = 1000.0
QUERY_BODY = (
    'way["building"];relation["building"];way["highway"];'
    'way["leisure"~"^(park|garden|pitch|playground|common)$"];relation["leisure"~"^(park|garden)$"];'
    'way["landuse"~"^(grass|recreation_ground|cemetery|forest|meadow|village_green|allotments|railway)$"];'
    'way["natural"~"^(water|wood|scrub|grassland)$"];relation["natural"="water"];'
    'way["waterway"~"^(river|canal)$"];way["railway"="rail"];'
    'node["natural"="tree"];way["natural"="tree_row"];'
)


def tile_list(index):
    xs = [k[0] * index.cell for k in index.grid]
    zs = [k[1] * index.cell for k in index.grid]
    tiles = []
    for i in range(int(min(xs) // TILE) - 1, int(max(xs) // TILE) + 2):
        for j in range(int(min(zs) // TILE) - 1, int(max(zs) // TILE) + 2):
            if index.dist_ok((i + 0.5) * TILE, (j + 0.5) * TILE, margin=TILE * 0.71):
                tiles.append((i, j))
    return tiles


def fetch_tiles(index, inv, tiles_dir):
    """Telecharge par tuiles de 1 km (requetes legeres pour le serveur public), avec reprise."""
    os.makedirs(tiles_dir, exist_ok=True)
    tiles = tile_list(index)
    print(f"{len(tiles)} tuiles de 1 km a telecharger")
    for n, (i, j) in enumerate(tiles):
        path = os.path.join(tiles_dir, f"t_{i}_{j}.json")
        if os.path.exists(path):
            continue
        n_lat, w_lon = inv(i * TILE, j * TILE)
        s_lat, e_lon = inv((i + 1) * TILE, (j + 1) * TILE)
        q = f"[out:json][timeout:180][bbox:{s_lat:.6f},{w_lon:.6f},{n_lat:.6f},{e_lon:.6f}];({QUERY_BODY});out geom qt;"
        for attempt in range(6):
            server = OVERPASS[attempt % len(OVERPASS)]
            r = subprocess.run(["curl", "-sS", "--fail", "-m", "240", "-A", "reims-bus-sim/0.1",
                                "--data-urlencode", f"data={q}", "-o", path + ".part", server])
            if r.returncode == 0:
                os.replace(path + ".part", path)
                break
            wait = 10 * (attempt + 1)
            print(f"  tuile {i},{j} : echec (code {r.returncode}), nouvel essai dans {wait} s")
            time.sleep(wait)
        else:
            raise SystemExit(f"Impossible de telecharger la tuile {i},{j}")
        print(f"  [{n + 1}/{len(tiles)}] tuile {i},{j} : {os.path.getsize(path) / 1e6:.1f} Mo")
        time.sleep(2)
    return [os.path.join(tiles_dir, f"t_{i}_{j}.json") for i, j in tiles]


# --- Batiments IGN (BD TOPO, licence ouverte Etalab 2.0) ------------------------------------------
WFS = "https://data.geopf.fr/wfs/ows"
BDTOPO_PROPS = ("cleabs,hauteur,nombre_d_etages,altitude_minimale_toit,altitude_maximale_toit,usage_1,usage_2,"
                "nature,date_d_apparition,materiaux_des_murs,materiaux_de_la_toiture,construction_legere,geometrie")
PAGE = 5000


def fetch_bdtopo(tiles, inv, bd_dir):
    """Batiments BD TOPO par tuiles de 1 km (WFS de la Geoplateforme IGN, sans cle), avec pagination et cache."""
    os.makedirs(bd_dir, exist_ok=True)
    paths = []
    for n, (i, j) in enumerate(tiles):
        path = os.path.join(bd_dir, f"b_{i}_{j}.json")
        paths.append(path)
        if os.path.exists(path):
            continue
        n_lat, w_lon = inv(i * TILE, j * TILE)
        s_lat, e_lon = inv((i + 1) * TILE, (j + 1) * TILE)
        feats, start = [], 0
        while True:
            url = (f"{WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment"
                   f"&OUTPUTFORMAT=application/json&COUNT={PAGE}&STARTINDEX={start}&SORTBY=cleabs"
                   f"&PROPERTYNAME={BDTOPO_PROPS}&BBOX={s_lat:.6f},{w_lon:.6f},{n_lat:.6f},{e_lon:.6f},urn:ogc:def:crs:EPSG::4326")
            for attempt in range(5):
                r = subprocess.run(["curl", "-sS", "--fail", "-m", "300", "-A", "reims-bus-sim/0.1", "-o", path + ".part", url])
                if r.returncode == 0:
                    break
                print(f"  BD TOPO {i},{j} : echec (code {r.returncode}), nouvel essai")
                time.sleep(10 * (attempt + 1))
            else:
                raise SystemExit(f"Impossible de telecharger la BD TOPO pour la tuile {i},{j}")
            with open(path + ".part", encoding="utf-8") as f:
                page = json.load(f)["features"]
            feats += page
            if len(page) < PAGE:
                break
            start += PAGE
        os.remove(path + ".part")
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"features": feats}, f, separators=(",", ":"))
        print(f"  [{n + 1}/{len(tiles)}] BD TOPO {i},{j} : {len(feats)} batiments")
        time.sleep(1)
    return paths


# Styles de facade (lus par game/js/buildings.js). +16 : vitrines au rez-de-chaussee.
STONE, BRICK, RENDER, CONCRETE, MODERN, INDUS, ANNEXE, CHURCH = range(8)
ROOF_COLORS = {  # par materiau de toiture (fichiers fonciers) : 1 tuiles, 2 ardoises, 3 zinc/alu, 4 beton
    "1": ["9b5a43", "a8664a", "8c4f3d", "b07050", "97604a"],
    "2": ["4d535c", "565c66", "454a52", "5b616b"],
    "3": ["7c848c", "8a9299", "6f777f", "939aa0"],
    "4": ["8f8b84", "9a968e", "85827c"],
    "flat": ["6f6d69", "7a7772", "64625f", "84817b", "5e5c59"],  # gravillons, membrane, zinc terne
}


def material_digits(code):
    return [c for c in (code or "") if c in "123456789"]


def choose_style(usage, usage2, nature, light, year, murs, levels, h, a, cdist, seed):
    if nature in ("Eglise", "Chapelle") or usage == "Religieux":
        return CHURCH
    if light or usage == "Annexe" or (h < 3.6 and a < 60):
        return ANNEXE
    if usage == "Industriel" or nature.startswith("Industriel"):
        return INDUS
    if usage in ("Commercial et services", "Sportif", "Agricole") and h < 10 and a > 700:
        return INDUS  # grandes surfaces, hangars, gymnases
    d = material_digits(murs)
    if "4" in d:
        return BRICK  # brique, ou brique et pierre (maison remoise)
    if "1" in d or "2" in d:
        return STONE
    if "3" in d:
        return CONCRETE if levels >= 4 else RENDER
    if "5" in d or "6" in d:
        return RENDER
    if usage == "Commercial et services" and (year or 0) >= 1975 and levels <= 6:
        return MODERN
    if year and year < 1940:  # Reims reconstruit dans les annees 1920
        if cdist < 2200 or levels >= 3:
            return STONE
        return BRICK if rnd(seed, 0, 1) < 0.5 else RENDER
    if levels >= 5:
        return CONCRETE if not year or year < 1990 else MODERN
    if year and 1945 <= year < 1985 and levels >= 4:
        return CONCRETE
    if usage == "Résidentiel":
        return RENDER if levels <= 3 else (CONCRETE if (year or 1970) < 1990 else RENDER)
    if cdist < 1500:
        return STONE
    return RENDER if levels <= 3 else MODERN


def roof_color(toit, style, hr, seed):
    d = material_digits(toit)
    if hr < 1.0 and (not d or d[0] in "349"):
        key = "flat"
    elif d and d[0] in ROOF_COLORS:
        key = d[0]
    elif style in (CONCRETE, MODERN, INDUS):
        key = "flat" if hr < 1.5 else "3"
    elif style in (BRICK, RENDER, ANNEXE):
        key = "1" if rnd(seed, 0, 1) < 0.75 else "2"
    else:  # pierre, eglise : ardoise ou zinc
        key = "2" if rnd(seed, 0, 1) < 0.6 else "3"
    pal = ROOF_COLORS[key]
    return int(pal[int(rnd(str(seed) + "r", 0, len(pal) - 0.001))], 16)


def bdtopo_record(p, pts, cdist, seed):
    """Attributs d'un batiment BD TOPO -> [kind, h*10, toit*10, niveaux, style, couleur toit]."""
    a = area(pts)
    usage, usage2 = p.get("usage_1") or "", p.get("usage_2") or ""
    nature = p.get("nature") or ""
    light = bool(p.get("construction_legere"))
    date = p.get("date_d_apparition") or ""
    year = int(date[:4]) if date[:4].isdigit() else None
    h = p.get("hauteur")
    if not h or h <= 0:
        h = rnd(seed, 3, 5) if a < 40 else rnd(seed, 6.5, 10)
    h = max(2.2, min(float(h), 120.0))
    et = p.get("nombre_d_etages")
    levels = int(et) + 1 if isinstance(et, (int, float)) and et >= 0 else max(1, round(h / 3.1))
    if h / levels < 2.4:
        levels = max(1, int(h / 2.6))
    if h / levels > 4.6:
        levels = max(1, round(h / 3.3))
    style = choose_style(usage, usage2, nature, light, year, p.get("materiaux_des_murs"), levels, h, a, cdist, seed)
    tmin, tmax = p.get("altitude_minimale_toit"), p.get("altitude_maximale_toit")
    if tmin is not None and tmax is not None:
        hr = float(tmax) - float(tmin)
    else:
        hr = {STONE: 2.5, BRICK: 3.0, RENDER: 3.0, ANNEXE: 1.2, CHURCH: 5.0}.get(style, 0.4)
    hr = max(0.0, min(hr, 9.0, 0.6 * math.sqrt(a)))
    if style == ANNEXE:
        hr = min(hr, 2.0)
    shop = levels >= 2 and style in (STONE, BRICK, RENDER, CONCRETE, MODERN) and (
        "Commercial" in usage or "Commercial" in usage2 or (cdist < 1000 and rnd(str(seed) + "s", 0, 1) < 0.55))
    return [0, int(round(h * 10)), int(round(hr * 10)), levels, style + (16 if shop else 0), roof_color(p.get("materiaux_de_la_toiture"), style, hr, seed)]


def point_in(pts, x, z):
    inside = False
    for (x0, z0), (x1, z1) in zip(pts, pts[1:] + pts[:1]):
        if (z0 > z) != (z1 > z) and x < x0 + (z - z0) * (x1 - x0) / (z1 - z0):
            inside = not inside
    return inside


def bdtopo_buildings(paths, fwd, index, specials):
    """Batiments BD TOPO dans le couloir, hors emprises speciales gardees d'OSM (cathedrale, chateaux d'eau)."""
    seen, out = set(), []
    for path in paths:
        with open(path, encoding="utf-8") as f:
            feats = json.load(f)["features"]
        for feat in feats:
            p = feat["properties"]
            if p["cleabs"] in seen or not feat.get("geometry"):
                continue
            seen.add(p["cleabs"])
            g = feat["geometry"]
            polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
            for k, poly in enumerate(polys):
                ring = []
                for c in poly[0]:
                    x, z = fwd(c[1], c[0])
                    q = (round(x, 1), round(z, 1))
                    if not ring or q != ring[-1]:
                        ring.append(q)
                if len(ring) > 1 and ring[0] == ring[-1]:
                    ring.pop()
                if len(ring) < 3 or area(ring) < 4:
                    continue
                cx = sum(q[0] for q in ring) / len(ring)
                cz = sum(q[1] for q in ring) / len(ring)
                if not index.dist_ok(cx, cz):
                    continue
                if any(point_in(sp, cx, cz) for sp in specials):
                    continue
                rec = bdtopo_record(p, ring, math.hypot(cx, cz), f"{p['cleabs']}{k}")
                out.append(rec + [int(round(v * 10)) for q in ring for v in q])
    return out


# ---------------------------------------------------------------------------------------------

def rnd(seed, lo, hi):
    h = int(hashlib.md5(str(seed).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return lo + (hi - lo) * h


def num(v):
    if v is None:
        return None
    m = re.match(r"\s*([0-9]+(?:[.,][0-9]+)?)", str(v))
    return float(m.group(1).replace(",", ".")) if m else None


def area(pts):
    return abs(sum(x0 * z1 - x1 * z0 for (x0, z0), (x1, z1) in zip(pts, pts[1:] + pts[:1]))) / 2


KIND = {"house": 1, "detached": 1, "semidetached_house": 1, "terrace": 1, "bungalow": 1,
        "apartments": 2, "residential": 2, "dormitory": 2,
        "commercial": 3, "retail": 3, "industrial": 3, "warehouse": 3, "office": 3, "supermarket": 3,
        "church": 4, "chapel": 4, "cathedral": 4, "religious": 4, "basilica": 4,
        "school": 5, "university": 5, "college": 5, "hospital": 5, "public": 5, "civic": 5,
        "government": 5, "train_station": 5, "transportation": 5, "sports_hall": 5,
        "garage": 7, "garages": 7, "shed": 7, "hut": 7, "kiosk": 7,
        "roof": 8, "carport": 8}  # 8 = auvent : toit sans murs, pas de collision


def building_height(tags, pts, center_dist, seed):
    h = num(tags.get("height")) or num(tags.get("building:height"))
    if h:
        return h
    lv = num(tags.get("building:levels"))
    if lv:
        return lv * 3.1 + (num(tags.get("roof:levels")) or 0) * 2.5 + 1.0
    kind = KIND.get(tags.get("building"), 0)
    a = area(pts)
    if kind == 7:
        return rnd(seed, 2.6, 3.4)
    if kind == 8:
        return rnd(seed, 4.5, 6.0)
    if kind == 1:
        return rnd(seed, 6.0, 8.5)
    if kind == 4:
        return rnd(seed, 14, 22)
    if kind == 3:
        return rnd(seed, 7, 12)
    if kind == 2:
        return rnd(seed, 13, 22)
    if kind == 5:
        return rnd(seed, 9, 15)
    if a < 40:
        return rnd(seed, 3, 5)
    if center_dist < 1300:  # centre-ville : immeubles de 3-4 etages
        return rnd(seed, 11, 17) if a > 90 else rnd(seed, 8, 13)
    return rnd(seed, 6.5, 10) if a < 250 else rnd(seed, 8, 14)


ROAD_W = {"motorway": 16, "trunk": 14, "primary": 11, "secondary": 10, "tertiary": 8.5,
          "unclassified": 7, "residential": 6.5, "living_street": 5.5, "service": 4.5,
          "motorway_link": 7, "trunk_link": 7, "primary_link": 7, "secondary_link": 6.5,
          "tertiary_link": 6, "busway": 6.5, "road": 6,
          "pedestrian": 6, "footway": 2.2, "path": 2, "cycleway": 2.2, "steps": 2, "track": 3,
          "bridleway": 2}
FOOT = {"pedestrian", "footway", "path", "cycleway", "steps", "track", "bridleway", "corridor"}

GREEN = {"park": 1, "garden": 1, "grass": 1, "village_green": 1, "common": 1, "recreation_ground": 1,
         "meadow": 2, "grassland": 2, "allotments": 2, "cemetery": 3, "forest": 4, "wood": 4, "scrub": 2,
         "pitch": 5, "playground": 5, "railway": 6}


def stitch(ways):
    """Assemble des morceaux de contour (relations multipolygones) en anneaux fermes."""
    rings, pool = [], [list(w) for w in ways if len(w) >= 2]
    while pool:
        ring = pool.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, w in enumerate(pool):
                if w[0] == ring[-1]:
                    ring += w[1:]
                elif w[-1] == ring[-1]:
                    ring += w[::-1][1:]
                elif w[-1] == ring[0]:
                    ring = w[:-1] + ring
                elif w[0] == ring[0]:
                    ring = w[::-1][:-1] + ring
                else:
                    continue
                pool.pop(i)
                changed = True
                break
        if len(ring) >= 4 and ring[0] == ring[-1]:
            rings.append(ring)
    return rings


def main(net_path, raw_dir, out, *flags):
    net = load_network(net_path)
    fwd, inv = make_proj(net)
    index = CorridorIndex(corridors(net))
    tiles = fetch_tiles(index, inv, os.path.join(raw_dir, "tiles"))
    elements, seen = [], set()
    for path in tiles:
        with open(path, encoding="utf-8") as f:
            for el in json.load(f)["elements"]:
                key = (el["type"], el["id"])
                if key not in seen:
                    seen.add(key)
                    elements.append(el)
    print(f"{len(elements)} objets OSM (avant filtrage du couloir)")

    def in_corridor(el):
        if el["type"] == "node":
            return index.dist_ok(*fwd(el["lat"], el["lon"]))
        geom = el.get("geometry") or [p for m in el.get("members", []) for p in m.get("geometry", [])]
        step = max(1, len(geom) // 8)
        return any(index.dist_ok(*fwd(p["lat"], p["lon"])) for p in geom[::step])

    elements = [el for el in elements if in_corridor(el)]
    print(f"{len(elements)} objets dans le couloir")

    def loc(geom):
        return [(round(x, 1), round(z, 1)) for x, z in (fwd(p["lat"], p["lon"]) for p in geom)]

    def flat(pts):
        return [int(round(v * 10)) for p in pts for v in p]

    buildings, roads, plazas, areas, water_lines, rails, trees = [], [], [], [], [], [], []
    landmarks, specials = [], []
    osm_only = "--osm-buildings" in flags  # ancien comportement : batiments OSM et hauteurs estimees
    seen_ways = set()

    for el in elements:
        tags = el.get("tags", {})
        t = el["type"]
        if t == "node":
            if tags.get("natural") == "tree":
                x, z = fwd(el["lat"], el["lon"])
                trees += [int(x * 10), int(z * 10)]
            continue
        if t == "way":
            if el["id"] in seen_ways or "geometry" not in el:
                continue
            seen_ways.add(el["id"])
            rings_ = [loc(el["geometry"])]
        else:
            outer = [loc(m["geometry"]) for m in el.get("members", [])
                     if m.get("role") == "outer" and "geometry" in m]
            rings_ = stitch(outer)
            if not rings_:
                continue

        if "building" in tags:
            # Les batiments viennent de la BD TOPO (vraies hauteurs) ; d'OSM on ne garde que les modeles
            # dedies (cathedrale, chateaux d'eau) et les auvents, absents de la BD TOPO.
            for ring in rings_:
                pts = ring[:-1] if ring[0] == ring[-1] else ring
                if len(pts) < 3:
                    continue
                cx = sum(p[0] for p in pts) / len(pts)
                cz = sum(p[1] for p in pts) / len(pts)
                name = tags.get("name", "")
                kind = KIND.get(tags.get("building"), 0)
                h = building_height(tags, pts, math.hypot(cx, cz), el["id"])
                if re.match(r"cath[ée]drale\s", name, re.I):
                    kind = 6
                    h = 38.0
                    landmarks.append({"name": name, "x": round(cx, 1), "z": round(cz, 1)})
                elif tags.get("man_made") == "water_tower":
                    kind = 9  # chateau d'eau : modele dedie (pas de prisme a fenetres)
                    landmarks.append({"name": tags.get("name", "chateau d'eau"), "x": round(cx, 1), "z": round(cz, 1)})
                if kind in (6, 9):
                    specials.append(pts)
                elif kind != 8 and not osm_only:
                    continue
                buildings.append([kind, int(round(h * 10)), 0, max(1, round(h / 3.1)), CHURCH if kind == 6 else RENDER, -1] + flat(pts))
            continue

        hw = tags.get("highway")
        if hw and t == "way":
            if hw in ("proposed", "construction", "platform", "elevator", "raceway", "abandoned"):
                continue
            pts = rings_[0]
            if tags.get("area") == "yes" and pts[0] == pts[-1]:
                plazas.append(flat(pts[:-1]))
                continue
            w = ROAD_W.get(hw, 5)
            lanes = num(tags.get("lanes"))
            if lanes and hw not in FOOT:
                w = max(w, min(lanes, 6) * 3.1 + 1)
            oneway = tags.get("oneway") in ("yes", "1", "-1") or tags.get("junction") in ("roundabout", "circular")
            cls = 1 if hw in FOOT else 2 if oneway else 0  # 0 voiture double sens, 2 sens unique, 1 pietons
            if tags.get("tunnel") in ("yes", "building_passage") or tags.get("layer", "0").startswith("-"):
                continue
            roads.append([cls, int(round(w * 10))] + flat(pts))
            continue

        if tags.get("railway") == "rail" and t == "way":
            if tags.get("tunnel") == "yes":
                continue
            rails.append(flat(rings_[0]))
            continue

        if tags.get("natural") == "tree_row" and t == "way":
            pts = rings_[0]
            for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
                n = max(1, int(math.hypot(x1 - x0, z1 - z0) / 9))
                for i in range(n):
                    trees += [int((x0 + (x1 - x0) * i / n) * 10), int((z0 + (z1 - z0) * i / n) * 10)]
            continue

        ww = tags.get("waterway")
        if ww and t == "way":
            water_lines.append([200 if ww == "canal" else 120] + flat(rings_[0]))
            continue

        if tags.get("natural") == "water":
            for ring in rings_:
                if ring[0] == ring[-1] and len(ring) >= 4:
                    areas.append([0] + flat(ring[:-1]))
            continue

        key = tags.get("leisure") or tags.get("landuse") or tags.get("natural")
        if key in GREEN:
            for ring in rings_:
                if ring[0] == ring[-1] and len(ring) >= 4:
                    areas.append([GREEN[key]] + flat(ring[:-1]))

    if not osm_only:
        bd = fetch_bdtopo(tile_list(index), inv, os.path.join(raw_dir, "..", "ign", "bdtopo"))
        n0 = len(buildings)
        buildings += bdtopo_buildings(bd, fwd, index, specials)
        print(f"BD TOPO : {len(buildings) - n0} batiments")

    city = {"version": 2, "attribution": "(c) contributeurs OpenStreetMap (ODbL) ; batiments BD TOPO (c) IGN, licence ouverte Etalab 2.0",
            "buildings": buildings, "roads": roads, "plazas": plazas, "areas": areas,
            "water_lines": water_lines, "rails": rails, "trees": trees, "landmarks": landmarks}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(city, f, separators=(",", ":"))
    print(f"batiments {len(buildings)}, rues {len(roads)}, places {len(plazas)}, zones {len(areas)}, "
          f"cours d'eau {len(water_lines)}, rails {len(rails)}, arbres {len(trees) // 2}, reperes {landmarks}")
    print(f"-> {out} ({os.path.getsize(out) / 1e6:.1f} Mo)")


if __name__ == "__main__":
    main(*sys.argv[1:])
