"""Toits reels le long de la O1 : forme, hauteurs et cheminees, d'apres le LiDAR HD de l'IGN.

    python -I tools/build_roofs.py game/data/network.json game/data/city.json data/raw

A lancer apres build_city.py, build_terrain.py et build_ortho.py.

1. Telecharge le modele numerique de surface LiDAR HD (sol + batiments, pas de 50 cm) autour de la O1
   (WMS de la Geoplateforme IGN, sans cle ; cache dans data/raw/ign/mns).
2. Pour chaque batiment BD TOPO a moins de RADIUS m de la ligne :
   - si une forme simple colle au releve (terrasse, deux pans, croupes, mansarde), le toit est reconstruit
     parfaitement plan avec son orientation et ses hauteurs reelles ;
   - sinon (coupoles, cours interieures, ailes de hauteurs differentes), le jeu garde son toit dessine d'apres
     la BD TOPO (le releve brut donne des toits froisses).
   Le toit retenu est livre comme un maillage de triangles (TIN) qui s'ecarte de moins de 8 cm de la forme.
3. Les petites pointes (moins de 1,5 m de large, plus de 70 cm de haut) deviennent des cheminees.
4. Ecrit le resultat dans city.json, cle "roofs" (lue par game/js/buildings.js) :
   [indice du batiment, nb, (x dm, z dm, y cm) x nb = contour a l'egout, ni, (x, z, y) x ni = points
   interieurs, nt, (a, b, c) x nt = triangles (indices dans le contour densifie tous les 3 m puis les points
   interieurs), nc, (x dm, z dm, cote dm, sommet cm, saillie dm) x nc = cheminees]. nb = 0 : toit complexe,
   cheminees seules. x et z relatifs au premier sommet du batiment ; hauteurs en cm au-dessus de l'origine du
   relief (terrain.json) ; saillie = hauteur de la cheminee au-dessus du toit.

Altimetrie (c) IGN, LiDAR HD, licence ouverte Etalab 2.0.
"""
import json
import math
import os
import subprocess
import sys
import time

import numpy as np
from scipy import ndimage
from scipy.spatial import Delaunay

RADIUS = 110.0     # batiments traites autour de la O1 (m)
PIX = 0.5          # pas du MNS (m)
TILE = 200.0       # dalles de 200 m (400 x 400 px)
WMS = ("https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap"
       "&LAYERS=IGNF_LIDAR-HD_MNS_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G&STYLES=&CRS=EPSG:4326"
       "&BBOX={s:.7f},{w:.7f},{n:.7f},{e:.7f}&WIDTH={W}&HEIGHT={W}&FORMAT=image/x-bil;bits=32")


def make_proj(net):
    lat0, lon0 = net["origin"]["lat"], net["origin"]["lon"]
    kx = math.radians(1) * 6371000 * math.cos(math.radians(lat0))
    kz = math.radians(1) * 6371000
    return (lambda lat, lon: ((lon - lon0) * kx, -(lat - lat0) * kz)), (lambda x, z: (lat0 - z / kz, lon0 + x / kx))


class Dsm:
    """Dalles du MNS a la demande (cache disque + memoire). Valeurs absolues (m), NaN hors donnees."""

    def __init__(self, inv, cache):
        self.inv, self.cache, self.mem = inv, cache, {}
        os.makedirs(cache, exist_ok=True)
        self.W = int(round(TILE / PIX))

    def tile(self, ti, tj):
        key = (ti, tj)
        if key in self.mem:
            return self.mem[key]
        path = os.path.join(self.cache, f"m_{ti}_{tj}.bil")
        if not os.path.exists(path):
            n, w = self.inv(ti * TILE, tj * TILE)
            s, e = self.inv((ti + 1) * TILE, (tj + 1) * TILE)
            url = WMS.format(s=s, w=w, n=n, e=e, W=self.W)
            for attempt in range(5):
                r = subprocess.run(["curl", "-sS", "--fail", "-m", "120", "-A", "reims-bus-sim/0.1", "-o", path + ".part", url])
                if r.returncode == 0 and os.path.getsize(path + ".part") == self.W * self.W * 4:
                    os.replace(path + ".part", path)
                    break
                time.sleep(5 * (attempt + 1))
            else:
                raise SystemExit(f"MNS indisponible pour la dalle {ti},{tj}")
        a = np.fromfile(path, "<f4").reshape(self.W, self.W)
        a = np.where((a < -100) | (a > 5000), np.nan, a)
        if len(self.mem) > 64:
            self.mem.pop(next(iter(self.mem)))
        self.mem[key] = a
        return a

    def sample(self, xs, zs):
        """Valeur au pixel qui contient chaque point."""
        out = np.full(len(xs), np.nan, np.float32)
        ti, tj = np.floor(xs / TILE).astype(int), np.floor(zs / TILE).astype(int)
        for key in set(zip(ti.tolist(), tj.tolist())):
            sel = (ti == key[0]) & (tj == key[1])
            a = self.tile(*key)
            px = np.clip(((xs[sel] - key[0] * TILE) / PIX).astype(int), 0, self.W - 1)
            pz = np.clip(((zs[sel] - key[1] * TILE) / PIX).astype(int), 0, self.W - 1)
            out[sel] = a[pz, px]
        return out


def corridor_dist_fn(net):
    pts = []
    for d in net["o1"]["dirs"]:
        sh = net["shapes"][d["shape"]]
        for (x0, z0), (x1, z1) in zip(sh, sh[1:]):
            n = max(1, int(math.hypot(x1 - x0, z1 - z0) / 10))
            pts += [(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n) for i in range(n)]
    cell, grid = 50.0, {}
    for x, z in pts:
        grid.setdefault((int(x // cell), int(z // cell)), []).append((x, z))

    def dist(x, z):
        best = 1e9
        cx, cz = int(x // cell), int(z // cell)
        for i in range(cx - 3, cx + 4):
            for j in range(cz - 3, cz + 4):
                for px, pz in grid.get((i, j), ()):
                    best = min(best, (px - x) ** 2 + (pz - z) ** 2)
        return math.sqrt(best)
    return dist


def terrain_fn(tpath):
    with open(tpath, encoding="utf-8") as f:
        m = json.load(f)
    a = np.fromfile(os.path.join(os.path.dirname(tpath), "terrain.bin"), "<i2").reshape(m["nz"], m["nx"]).astype(np.float32) * m["scale"]

    def h(x, z):  # meme interpolation que le jeu (deux triangles par case)
        fx = min(max((x - m["x0"]) / m["cell"], 0), m["nx"] - 1.0001)
        fz = min(max((z - m["z0"]) / m["cell"], 0), m["nz"] - 1.0001)
        i, j = int(fx), int(fz)
        u, v = fx - i, fz - j
        ha, hb, hc, hd = a[j, i], a[j, i + 1], a[j + 1, i], a[j + 1, i + 1]
        return ha + u * (hb - ha) + v * (hd - hb) if u >= v else ha + v * (hc - ha) + u * (hd - hc)
    return h, m["base"]


def poly_inside(px, pz, ring):
    inside = np.zeros(len(px), bool)
    n = len(ring)
    for k in range(n):
        (xa, za), (xb, zb) = ring[k], ring[(k + 1) % n]
        cond = (za > pz) != (zb > pz)
        with np.errstate(divide="ignore", invalid="ignore"):
            xint = xa + (pz - za) * (xb - xa) / (zb - za)
        inside ^= cond & (px < xint)
    return inside


def edge_dist(px, pz, ring):
    d = np.full(len(px), np.inf)
    n = len(ring)
    for k in range(n):
        (xa, za), (xb, zb) = ring[k], ring[(k + 1) % n]
        dx, dz = xb - xa, zb - za
        L2 = dx * dx + dz * dz or 1e-9
        t = np.clip(((px - xa) * dx + (pz - za) * dz) / L2, 0, 1)
        d = np.minimum(d, np.hypot(px - xa - t * dx, pz - za - t * dz))
    return d


def seg_count(dx_dm, dz_dm):
    """Nombre de morceaux de 3 m au plus pour un cote de (dx, dz) decimetres, en arithmetique entiere : le jeu
    (game/js/buildings.js) trouve exactement le meme nombre, donc les memes indices de triangles."""
    L2 = dx_dm * dx_dm + dz_dm * dz_dm
    m = max(1, math.ceil(math.sqrt(L2) / 30))
    while m > 1 and (m - 1) * (m - 1) * 900 >= L2:
        m -= 1
    while m * m * 900 < L2:
        m += 1
    return m


def densify_ring(pts):
    """Points du contour tous les 3 m au plus, hauteur interpolee (meme regle dans game/js/buildings.js)."""
    out = []
    n = len(pts)
    for k in range(n):
        (xa, za, ya), (xb, zb, yb) = pts[k], pts[(k + 1) % n]
        m = seg_count(round(xb * 10) - round(xa * 10), round(zb * 10) - round(za * 10))
        for j in range(m):
            t = j / m
            out.append((xa + (xb - xa) * t, za + (zb - za) * t, ya + (yb - ya) * t))
    return out


def simplify_1d(ts, hs, tol):
    """Douglas-Peucker sur un profil (t, h) : indices des points a garder."""
    keep = {0, len(ts) - 1}
    stack = [(0, len(ts) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        seg = hs[a] + (hs[b] - hs[a]) * (ts[a + 1:b] - ts[a]) / (ts[b] - ts[a] + 1e-9)
        err = np.abs(hs[a + 1:b] - seg)
        k = int(np.argmax(err))
        if err[k] > tol:
            m = a + 1 + k
            keep.add(m)
            stack += [(a, m), (m, b)]
    return sorted(keep)


def min_area_rect(ring):
    """Rectangle d'emprise minimale : angle du grand cote, centre, demi-longueurs (long, court)."""
    pts = np.array(ring)
    best = None
    for k in range(len(pts)):
        a, b = pts[k], pts[(k + 1) % len(pts)]
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        c, s = math.cos(ang), math.sin(ang)
        u = pts[:, 0] * c + pts[:, 1] * s
        v = -pts[:, 0] * s + pts[:, 1] * c
        area = (u.max() - u.min()) * (v.max() - v.min())
        if best is None or area < best[0]:
            best = (area, ang, u.min(), u.max(), v.min(), v.max())
    _, ang, u0, u1, v0, v1 = best
    if (v1 - v0) > (u1 - u0):  # axe u = grand cote
        ang += math.pi / 2
        u0, u1, v0, v1 = v0, v1, -u1, -u0
    c, s = math.cos(ang), math.sin(ang)
    uc, vc = (u0 + u1) / 2, (v0 + v1) / 2
    return ang, (uc * c - vc * s, uc * s + vc * c), (u1 - u0) / 2, (v1 - v0) / 2


def robust_fit(X, z, rounds=3):
    """Moindres carres en ecartant les points aberrants (arbres, antennes). Renvoie (coefficients, ecart moyen)."""
    keep = np.ones(len(z), bool)
    beta = None
    for _ in range(rounds):
        if keep.sum() < X.shape[1] + 4:
            return None, np.inf
        beta, *_ = np.linalg.lstsq(X[keep], z[keep], rcond=None)
        res = z - X @ beta
        mad = np.median(np.abs(res[keep])) + 1e-3
        keep = np.abs(res) < max(0.6, 3.0 * mad)
    return beta, float(np.mean(np.minimum(np.abs(z - X @ beta), 2.0)))


def fit_shape(ring, S, accept=0.5):
    """Cherche une forme simple qui colle aux echantillons S (x, z, h) : terrasse, deux pans (faitage le long
    du grand ou du petit cote), croupes, mansarde. Renvoie la hauteur du toit h(x, z), ou None si aucune ne
    s'ecarte de moins de `accept` m en moyenne."""
    x, z, h = S[:, 0], S[:, 1], S[:, 2]
    ang, (cx, cz), hl, hw = min_area_rect(ring)
    c, s = math.cos(ang), math.sin(ang)

    def U(X, Z):
        return (X - cx) * c + (Z - cz) * s

    def V(X, Z):
        return -(X - cx) * s + (Z - cz) * c

    u, v = U(x, z), V(x, z)
    one = np.ones_like(h)
    b, err = robust_fit(one[:, None], h)
    cands = [(err, "flat", b, None)]
    if hw > 1.2:
        feats = {"long": lambda u, v: np.abs(v), "short": lambda u, v: np.abs(u),
                 "hip": lambda u, v: np.maximum(np.abs(v), np.abs(u) - (hl - hw))}
        for name, f in feats.items():
            if name == "short" and hl > 2.6 * hw:
                continue
            b, err = robust_fit(np.stack([one, f(u, v)], 1), h)
            if b is not None and 0.2 < -b[1] < 2.6:
                cands.append((err, name, b, f))
        d = edge_dist(x, z, ring)
        for dm in (1.5, 2.0, 2.5, 3.0, 3.5, 4.0):
            if dm > d.max():
                break
            b, err = robust_fit(np.stack([one, np.minimum(d, dm)], 1), h)
            if b is not None and 0.6 < b[1] < 3.5:
                cands.append((err + 0.02, "mansard", b, dm))
    cands.sort(key=lambda t: t[0])
    best = cands[0]
    flat = next(t for t in cands if t[1] == "flat")
    if best[1] != "flat" and flat[0] < best[0] * 1.15 + 0.03:
        best = flat
    err, name, b, f = best
    if err > accept:
        return None
    if name == "flat":
        top = float(b[0])
        return lambda X, Z: np.full(np.shape(X), top)
    if name == "mansard":
        e0, k, dm = float(b[0]), float(b[1]), f
        return lambda X, Z: e0 + k * np.minimum(edge_dist(np.atleast_1d(X), np.atleast_1d(Z), ring), dm)
    r, k = float(b[0]), float(b[1])
    return lambda X, Z: r + k * f(U(X, Z), V(X, Z))


def roof_tin(ring, dsm, ground, cap, tol=0.08, max_pts=220):
    """Toit d'apres la surface LiDAR. Si une forme simple colle au releve : contour (hauteur de l'egout), points
    interieurs et triangles (TIN a moins de tol de la forme), plus les cheminees ; sinon les cheminees seules.
    None si le LiDAR ne couvre pas le batiment."""
    xs, zs = [p[0] for p in ring], [p[1] for p in ring]
    x0, z0 = math.floor(min(xs)) - 1.0, math.floor(min(zs)) - 1.0
    W, H = int(math.ceil((max(xs) + 1 - x0) / 1.0)) * 2, int(math.ceil((max(zs) + 1 - z0) / 1.0)) * 2
    if W * H > 400000:
        return None
    gx, gz = x0 + (np.arange(W) + 0.5) * PIX, z0 + (np.arange(H) + 0.5) * PIX
    PX, PZ = np.meshgrid(gx, gz)
    D = dsm.sample(PX.ravel(), PZ.ravel()).reshape(H, W)
    if np.isnan(D).mean() > 0.3:
        return None
    D = np.where(np.isnan(D), ground, D)
    D = np.clip(D, ground + 0.3, cap)
    ins = poly_inside(PX.ravel(), PZ.ravel(), ring).reshape(H, W)
    if ins.sum() < 40:
        return None
    ed = edge_dist(PX.ravel(), PZ.ravel(), ring).reshape(H, W)
    # Cheminees : pointes etroites (moins de 1,5 m) qui depassent de plus de 70 cm
    O = ndimage.grey_opening(D, size=(3, 3))
    spike = ((D - O) > 0.7) & ins & (ed > 0.3)
    chim = []
    lab, n = ndimage.label(spike)
    for k, sl in enumerate(ndimage.find_objects(lab), start=1):
        blob = lab[sl] == k
        npx = int(blob.sum())
        if npx > 12:
            continue
        ys, xs_ = np.nonzero(blob)
        top = float(D[sl][blob].max())
        base_roof = float(O[sl][blob].mean())
        if top - base_roof < 0.8 or top - base_roof > 4:
            continue
        chim.append((x0 + (sl[1].start + xs_.mean() + 0.5) * PIX, z0 + (sl[0].start + ys.mean() + 0.5) * PIX,
                     min(1.4, max(0.5, math.sqrt(npx) * PIX)), top, top - base_roof))
    chim.sort(key=lambda c: -c[3])
    chim = chim[:6]
    C = np.where(ndimage.binary_dilation(spike, iterations=1), O, D)  # surface sans les cheminees

    # Echantillons interieurs au pas de 1 m (mediane des 4 pixels de 50 cm)
    H2, W2 = H // 2, W // 2
    C1 = np.median(C[:H2 * 2, :W2 * 2].reshape(H2, 2, W2, 2).transpose(0, 2, 1, 3).reshape(H2, W2, 4), axis=2)
    ok = ndimage.binary_erosion(ins[:H2 * 2, :W2 * 2].reshape(H2, 2, W2, 2).all(axis=(1, 3)), iterations=1)
    sj, si = np.nonzero(ok)
    S = np.stack([x0 + (si + 0.5) * 1.0, z0 + (sj + 0.5) * 1.0, C1[sj, si]], 1)
    # Forme simple qui colle au releve (terrasse, deux pans, croupes, mansarde) : toit parfaitement plan
    model = fit_shape(ring, S) if len(S) >= 12 else None
    if model is None:  # toit complexe (coupole, cour, ailes) : le jeu garde son toit dessine, on ne livre que les cheminees
        return {"boundary": [], "interior": [], "tris": [], "chim": chim} if chim else None
    S[:, 2] = model(S[:, 0], S[:, 1])

    # Contour : hauteur de l'egout donnee par la forme, simplifiee le long de chaque mur
    bpts = []
    n = len(ring)
    for k in range(n):
        (xa, za), (xb, zb) = ring[k], ring[(k + 1) % n]
        L = math.hypot(xb - xa, zb - za)
        if L < 0.05:
            continue
        ts = np.linspace(0.0, 1.0, max(2, int(math.ceil(L / 0.5)) + 1))
        hs = model(xa + (xb - xa) * ts, za + (zb - za) * ts).astype(float)
        for i in simplify_1d(ts * L, hs, 0.05)[:-1]:
            bpts.append([xa + (xb - xa) * ts[i], za + (zb - za) * ts[i], hs[i]])
    if len(bpts) < 3:
        return {"boundary": [], "interior": [], "tris": [], "chim": chim} if chim else None
    # arrondi au format du fichier (dm, cm) avant de construire le TIN : le jeu refait la meme densification
    bpts = [(round(x * 10) / 10, round(z * 10) / 10, round(y * 100) / 100) for x, z, y in bpts]
    dense = densify_ring(bpts)
    pts = np.array(dense)
    tri = Delaunay(pts[:, :2], incremental=True)
    allp = [tuple(p) for p in pts]
    interior = []
    if len(S):
        for _ in range(60):
            simp = tri.find_simplex(S[:, :2])
            good = simp >= 0
            T = tri.transform[simp[good]]
            bary = np.einsum("ijk,ik->ij", T[:, :2, :], S[good, :2] - T[:, 2, :])
            w = np.c_[bary, 1 - bary.sum(1)]
            P = np.array(allp)
            zi = (P[tri.simplices[simp[good]]][:, :, 2] * w).sum(1)
            err = np.zeros(len(S))
            err[good] = np.abs(S[good, 2] - zi)
            order = np.argsort(-err)
            new = []
            for k in order[:400]:
                if err[k] < tol or len(allp) + len(new) >= max_pts:
                    break
                if all((S[k, 0] - q[0]) ** 2 + (S[k, 1] - q[1]) ** 2 > 6.0 for q in new):
                    new.append(tuple(S[k]))
                if len(new) >= 12:
                    break
            if not new:
                break
            tri.add_points(np.array(new)[:, :2])
            allp += new
            interior += new
        tri.close()
    P = np.array(allp)
    tris = []
    for a, b, c in tri.simplices:
        cx_, cz_ = (P[a, 0] + P[b, 0] + P[c, 0]) / 3, (P[a, 1] + P[b, 1] + P[c, 1]) / 3
        area2 = (P[b, 0] - P[a, 0]) * (P[c, 1] - P[a, 1]) - (P[c, 0] - P[a, 0]) * (P[b, 1] - P[a, 1])
        if abs(area2) > 0.02 and poly_inside(np.array([cx_]), np.array([cz_]), ring)[0]:
            tris.append((int(a), int(b), int(c)))
    if len(tris) < 1:
        return {"boundary": [], "interior": [], "tris": [], "chim": chim} if chim else None
    return {"boundary": bpts, "interior": [(round(x * 10) / 10, round(z * 10) / 10, round(y * 100) / 100) for x, z, y in interior],
            "tris": tris, "chim": chim}


def main(net_path, city_path, raw_dir):
    with open(net_path, encoding="utf-8") as f:
        net = json.load(f)
    with open(city_path, encoding="utf-8") as f:
        city = json.load(f)
    if city.get("version", 1) < 2:
        raise SystemExit("city.json v2 attendu (tools/build_city.py)")
    fwd, inv = make_proj(net)
    tpath = os.path.join(os.path.dirname(city_path), "terrain.json")
    ground_h, base = terrain_fn(tpath)
    dist = corridor_dist_fn(net)
    dsm = Dsm(inv, os.path.join(raw_dir, "ign", "mns"))
    roofs = []
    todo = []
    for idx, b in enumerate(city["buildings"]):
        if b[0] != 0:
            continue
        ring = [(b[i] / 10, b[i + 1] / 10) for i in range(6, len(b) - 1, 2)]
        cx, cz = sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
        if dist(cx, cz) < RADIUS:
            todo.append((idx, ring, cx, cz, b[1] / 10, b[2] / 10))
    todo.sort(key=lambda t: (int(t[2] // TILE), int(t[3] // TILE)))  # dalle par dalle : cache memoire efficace
    print(f"{len(todo)} batiments a moins de {RADIUS:g} m de la O1")
    nchim = ntri = 0
    for k, (idx, ring, cx, cz, h, hr) in enumerate(todo):
        ground = min(ground_h(x, z) for x, z in ring) + base
        rec = roof_tin(ring, dsm, ground, ground + h + hr + 2.0)
        if (k + 1) % 250 == 0:
            print(f"  {k + 1}/{len(todo)}")
        if not rec:
            continue
        cm = lambda alt: int(round((alt - base) * 100))
        dm = lambda v: int(round(v * 10))
        b = city["buildings"][idx]
        ox, oz = b[6], b[7]  # x, z relatifs au premier sommet du batiment : nombres courts
        out = [idx, len(rec["boundary"])]
        for x, z, y in rec["boundary"]:
            out += [dm(x) - ox, dm(z) - oz, cm(y)]
        out.append(len(rec["interior"]))
        for x, z, y in rec["interior"]:
            out += [dm(x) - ox, dm(z) - oz, cm(y)]
        out.append(len(rec["tris"]))
        for t in rec["tris"]:
            out += list(t)
        out.append(len(rec["chim"]))
        for x, z, size, top, prot in rec["chim"]:
            out += [dm(x) - ox, dm(z) - oz, dm(size), cm(top), dm(prot)]
        roofs.append(out)
        nchim += len(rec["chim"])
        ntri += len(rec["tris"])
    city["roofs"] = roofs
    with open(city_path, "w", encoding="utf-8") as f:
        json.dump(city, f, separators=(",", ":"))
    nshape = sum(1 for r in roofs if r[1] > 0)
    print(f"toits LiDAR : {nshape} toits reconstruits ({ntri} triangles), {len(roofs) - nshape} toits complexes laisses au jeu, "
          f"{nchim} cheminees -> {city_path} "
          f"({os.path.getsize(city_path) / 1e6:.1f} Mo)")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
