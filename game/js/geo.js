// Outils de geometrie 2D (plan x/z, en metres). x = est, z = sud.

export function cleanPts(pts, minGap = 0.5) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i], q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= minGap) out.push(p);
  }
  return out;
}

// Lissage de Chaikin (coupe les angles, ne deborde jamais du trace d'origine).
export function chaikin(pts, iters = 2) {
  let p = pts;
  for (let k = 0; k < iters; k++) {
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      q.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

// Decoupe les longs segments pour que le lissage garde les lignes droites... droites.
export function densify(pts, maxSeg = 25) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxSeg);
    for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

// Droite d'une direction (tx, tz) : (-tz, tx). Voir bus.js pour la convention.
export const rightOf = (tx, tz) => [-tz, tx];

export class Path {
  constructor(pts) {
    this.pts = pts;
    this.cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      this.cum[i] = this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    this.length = this.cum[pts.length - 1];
  }

  static smooth(raw, maxSeg = 25, iters = 3) {
    return new Path(chaikin(densify(cleanPts(raw), maxSeg), iters));
  }

  segAt(s) {
    let lo = 0, hi = this.pts.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.cum[m] <= s) lo = m; else hi = m;
    }
    return lo;
  }

  // Point, tangente unitaire et indice du segment a l'abscisse curviligne s.
  at(s) {
    s = Math.max(0, Math.min(this.length, s));
    const i = this.segAt(s);
    const a = this.pts[i], b = this.pts[i + 1] || a;
    const L = (this.cum[i + 1] ?? this.cum[i]) - this.cum[i] || 1e-9;
    const t = (s - this.cum[i]) / L;
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const n = Math.hypot(tx, tz) || 1;
    tx /= n; tz /= n;
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx, tz, i };
  }

  // Projection d'un point sur le trace. lat > 0 = a droite du sens de marche.
  // hint/win : ne cherche qu'autour d'un segment connu (rapide, evite les sauts sur les boucles).
  project(x, z, hint = -1, win = 60) {
    let i0 = 0, i1 = this.pts.length - 1;
    if (hint >= 0) { i0 = Math.max(0, hint - win); i1 = Math.min(this.pts.length - 1, hint + win); }
    let best = Infinity, bs = 0, bi = 0, blat = 0;
    for (let i = i0; i < i1; i++) {
      const a = this.pts[i], b = this.pts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const L2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - a[0]) * dx + (z - a[1]) * dz) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const d2 = (x - px) ** 2 + (z - pz) ** 2;
      if (d2 < best) {
        best = d2; bi = i; bs = this.cum[i] + Math.sqrt(L2) * t;
        const L = Math.sqrt(L2);
        const [rx, rz] = rightOf(dx / L, dz / L);
        blat = (x - px) * rx + (z - pz) * rz;
      }
    }
    return { s: bs, dist: Math.sqrt(best), lat: blat, i: bi };
  }

  // Morceau du trace entre les abscisses s0 et s1.
  slice(s0, s1) {
    s0 = Math.max(0, s0); s1 = Math.min(this.length, s1);
    const a = this.at(s0), b = this.at(s1);
    const pts = [[a.x, a.z]];
    for (let i = 0; i < this.pts.length; i++) if (this.cum[i] > s0 + 0.01 && this.cum[i] < s1 - 0.01) pts.push(this.pts[i]);
    pts.push([b.x, b.z]);
    return new Path(pts);
  }

  // Copie du trace decalee lateralement (offset > 0 = a droite).
  offset(off) {
    return new Path(offsetPts(this.pts, off));
  }
}

export function offsetPts(pts, off, maxMiter = 2.5) {
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let d0x = p[0] - a[0], d0z = p[1] - a[1], d1x = b[0] - p[0], d1z = b[1] - p[1];
    const l0 = Math.hypot(d0x, d0z), l1 = Math.hypot(d1x, d1z);
    if (l0 < 1e-6) { d0x = d1x; d0z = d1z; } else { d0x /= l0; d0z /= l0; }
    if (l1 < 1e-6) { d1x = d0x; d1z = d0z; } else { d1x /= l1; d1z /= l1; }
    const [r0x, r0z] = rightOf(d0x, d0z), [r1x, r1z] = rightOf(d1x, d1z);
    let mx = r0x + r1x, mz = r0z + r1z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) { mx = r1x; mz = r1z; } else { mx /= ml; mz /= ml; }
    const cos = mx * r1x + mz * r1z;
    const k = Math.min(maxMiter, 1 / Math.max(cos, 1e-3));
    out.push([p[0] + mx * off * k, p[1] + mz * off * k]);
  }
  return out;
}

export function pointInPoly(x, z, poly) {
  // poly : Float32Array/Array plat [x0,z0,x1,z1,...]
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i], zi = poly[2 * i + 1], xj = poly[2 * j], zj = poly[2 * j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function signedArea(flat) {
  let a = 0;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += flat[2 * j] * flat[2 * i + 1] - flat[2 * i] * flat[2 * j + 1];
  return a / 2;
}

// Grille spatiale simple pour retrouver les objets proches d'un point.
export class Grid {
  constructor(cell = 40) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 100003 + j; }
  insertBox(minX, minZ, maxX, maxZ, item) {
    const c = this.cell;
    for (let i = Math.floor(minX / c); i <= Math.floor(maxX / c); i++)
      for (let j = Math.floor(minZ / c); j <= Math.floor(maxZ / c); j++) {
        const k = this.key(i, j);
        let arr = this.map.get(k);
        if (!arr) this.map.set(k, (arr = []));
        arr.push(item);
      }
  }
  query(x, z) {
    return this.map.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell))) || [];
  }
}

// Petit generateur pseudo-aleatoire deterministe.
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => t * t * (3 - 2 * t);
