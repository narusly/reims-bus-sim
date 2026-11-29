// Relief : grille d'altitude LiDAR HD de l'IGN au pas de 8 m (tools/build_terrain.py) et tabliers des ponts.
//
// Tout ce qui est pose au sol (rues, rails, batiments, arbres, vehicules) lit sa hauteur ici. La hauteur est
// interpolee sur les deux triangles de chaque case, exactement comme le maillage du sol est decoupe : les
// rubans de rue et la photo aerienne epousent ainsi le sol au centimetre pres.
import * as THREE from '../vendor/three.module.js';
import { Grid } from './geo.js';

const T = { ok: false, x0: 0, z0: 0, cell: 8, nx: 2, nz: 2, h: new Float32Array(4), min: 0, max: 0 };
const bridges = [];
const bridgeGrid = new Grid(40);

export async function loadTerrain(base = 'data/') {
  try {
    const [meta, buf] = await Promise.all([
      fetch(`${base}terrain.json`).then((r) => (r.ok ? r.json() : null)),
      fetch(`${base}terrain.bin`).then((r) => (r.ok ? r.arrayBuffer() : null)),
    ]);
    if (!meta || !buf || buf.byteLength !== meta.nx * meta.nz * 2) return false;
    const raw = new Int16Array(buf);
    const h = new Float32Array(raw.length);
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < raw.length; i++) { const v = raw[i] * meta.scale; h[i] = v; if (v < mn) mn = v; if (v > mx) mx = v; }
    Object.assign(T, { ok: true, x0: meta.x0, z0: meta.z0, cell: meta.cell, nx: meta.nx, nz: meta.nz, h, min: mn, max: mx, base: meta.base });
    for (const b of meta.bridges || []) addBridge(b);
    return true;
  } catch (e) {
    return false;
  }
}

export const terrainInfo = T;

// Hauteur du sol (m, 0 = parvis de la cathedrale).
export function heightAt(x, z) {
  if (!T.ok) return 0;
  let fx = (x - T.x0) / T.cell, fz = (z - T.z0) / T.cell;
  fx = fx < 0 ? 0 : fx > T.nx - 1.0001 ? T.nx - 1.0001 : fx;
  fz = fz < 0 ? 0 : fz > T.nz - 1.0001 ? T.nz - 1.0001 : fz;
  const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * T.nx + i;
  const ha = T.h[k], hd = T.h[k + T.nx + 1];
  // diagonale (i,j)-(i+1,j+1), comme le maillage
  return u >= v ? ha + u * (T.h[k + 1] - ha) + v * (hd - T.h[k + 1]) : ha + v * (T.h[k + T.nx] - ha) + u * (hd - T.h[k + T.nx]);
}

// --- Ponts -------------------------------------------------------------------------------------------
// [type (0 route, 1 train, 2 tram), largeur*10, altitude culee debut (cm), fin (cm), x0, z0, x1, z1...] en dm
function addBridge(rec) {
  const pts = [];
  for (let i = 4; i + 1 < rec.length; i += 2) pts.push([rec[i] / 10, rec[i + 1] / 10]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const br = { kind: rec[0], w: rec[1] / 10, y0: rec[2] / 100, y1: rec[3] / 100, pts, cum, L: cum[cum.length - 1] || 1 };
  bridges.push(br);
  const r = br.w / 2 + 3;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    bridgeGrid.insertBox(Math.min(ax, bx) - r, Math.min(az, bz) - r, Math.max(ax, bx) + r, Math.max(az, bz) + r, { br, i });
  }
}

// Altitude du tablier sous (x, z) pour un objet qui avance dans la direction (dx, dz) (null : pas de pont).
// La direction evite de « monter » sur un pont quand on passe dessous en travers.
export function deckAt(x, z, dx = 0, dz = 0, margin = 2.5) {
  let best = null, bd = Infinity;
  for (const { br, i } of bridgeGrid.query(x, z)) {
    const [ax, az] = br.pts[i], [bx, bz] = br.pts[i + 1];
    const sx = bx - ax, sz = bz - az, L = Math.hypot(sx, sz) || 1e-6;
    const t = ((x - ax) * sx + (z - az) * sz) / (L * L);
    if (t < -0.02 || t > 1.02) continue;
    const d = Math.abs((x - ax) * sz - (z - az) * sx) / L;
    if (d > br.w / 2 + margin) continue;
    if ((dx || dz) && Math.abs(dx * sx + dz * sz) / (L * (Math.hypot(dx, dz) || 1)) < 0.6) continue;
    if (d < bd) {
      bd = d;
      const s = br.cum[i] + Math.min(1, Math.max(0, t)) * L;
      best = br.y0 + ((br.y1 - br.y0) * s) / br.L;
    }
  }
  return best;
}

// Surface de roulement : tablier si l'on est sur un pont dans son sens, sinon le sol.
export function surfaceAt(x, z, dx = 0, dz = 0) {
  if (!T.ok) return 0;
  if (dx || dz) {
    const d = deckAt(x, z, dx, dz);
    if (d !== null) return d;
  }
  return heightAt(x, z);
}

export function bridgeList() { return bridges; }

// --- Sol : maillage du relief par carres de 200 m, charge autour de la camera ---------------------------
// Les parcs, l'eau et les places sont peints dans une petite texture par carre (plus de polygones plats
// qui traverseraient les bosses).
const AREA_COLORS = { 0: '#6f9fbd', 1: '#8bb06f', 2: '#a3bb7c', 3: '#98ac86', 4: '#6a9556', 5: '#77aa65', 6: '#b1a898' };
const GROUND = '#a5ab95';

export class TerrainGround {
  constructor(scene, city, quality) {
    this.scene = scene;
    this.cells = 25;                         // 25 cases de 8 m = 200 m
    this.size = this.cells * T.cell;
    this.res = quality === 'basse' ? 64 : 128;
    this.loadR = quality === 'basse' ? 650 : quality === 'haute' ? 1250 : 950;
    this.dropR = this.loadR + 250;
    this.shadows = quality === 'haute';
    this.t = 0;
    this.mat = new THREE.MeshLambertMaterial({ color: '#ffffff', polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 });
    this.index = new Map();
    const put = (shape) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < shape.pts.length; i += 2) {
        x0 = Math.min(x0, shape.pts[i]); x1 = Math.max(x1, shape.pts[i]);
        z0 = Math.min(z0, shape.pts[i + 1]); z1 = Math.max(z1, shape.pts[i + 1]);
      }
      const pad = shape.w || 0;
      for (let i = Math.floor((x0 - pad - T.x0) / this.size); i <= Math.floor((x1 + pad - T.x0) / this.size); i++) {
        for (let j = Math.floor((z0 - pad - T.z0) / this.size); j <= Math.floor((z1 + pad - T.z0) / this.size); j++) {
          const k = `${i},${j}`;
          if (!this.index.has(k)) this.index.set(k, []);
          this.index.get(k).push(shape);
        }
      }
    };
    for (const a of city.areas) if (a.length >= 7) put({ color: AREA_COLORS[a[0]] || AREA_COLORS[1], pts: a.slice(1).map((v) => v / 10), order: a[0] === 0 ? 1 : 0 });
    for (const p of city.plazas) if (p.length >= 6) put({ color: '#d6cfbf', pts: p.map((v) => v / 10), order: 2 });
    for (const w of city.water_lines) put({ color: AREA_COLORS[0], pts: w.slice(1).map((v) => v / 10), w: w[0] / 10, order: 1 });
    for (const list of this.index.values()) list.sort((a, b) => a.order - b.order);
    this.chunks = [];
    const ci = Math.floor((T.nx - 1) / this.cells), cj = Math.floor((T.nz - 1) / this.cells);
    for (let i = 0; i < ci; i++) for (let j = 0; j < cj; j++) {
      this.chunks.push({ i, j, cx: T.x0 + (i + 0.5) * this.size, cz: T.z0 + (j + 0.5) * this.size, mesh: null });
    }
  }

  texture(c) {
    const R = this.res, cv = document.createElement('canvas');
    cv.width = cv.height = R;
    const g = cv.getContext('2d');
    g.fillStyle = GROUND; g.fillRect(0, 0, R, R);
    let s = (c.i * 73856093) ^ (c.j * 19349663);
    const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    for (let k = 0; k < R * 2; k++) { // grain discret : le sol n'est jamais d'une couleur parfaitement unie
      g.fillStyle = rnd() > 0.5 ? 'rgba(255,255,240,0.06)' : 'rgba(40,50,30,0.07)';
      g.fillRect(rnd() * R, rnd() * R, 1 + rnd() * 4, 1 + rnd() * 4);
    }
    const x0 = T.x0 + c.i * this.size, z0 = T.z0 + c.j * this.size, k = R / this.size;
    for (const sh of this.index.get(`${c.i},${c.j}`) || []) {
      g.beginPath();
      for (let i = 0; i < sh.pts.length; i += 2) {
        const px = (sh.pts[i] - x0) * k, pz = (sh.pts[i + 1] - z0) * k;
        if (i === 0) g.moveTo(px, pz); else g.lineTo(px, pz);
      }
      if (sh.w) { g.strokeStyle = sh.color; g.lineWidth = sh.w * k; g.lineCap = g.lineJoin = 'round'; g.stroke(); }
      else { g.closePath(); g.fillStyle = sh.color; g.fill('evenodd'); }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  geometry(c) {
    const n = this.cells, N = n + 1, nx = T.nx;
    const pos = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2);
    const i0 = c.i * n, j0 = c.j * n, cell = T.cell;
    const H = (i, j) => T.h[Math.min(T.nz - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))];
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
      const k = b * N + a, i = i0 + a, j = j0 + b;
      pos[3 * k] = T.x0 + i * cell; pos[3 * k + 1] = H(i, j); pos[3 * k + 2] = T.z0 + j * cell;
      const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * cell), gz = (H(i, j + 1) - H(i, j - 1)) / (2 * cell);
      const L = Math.hypot(gx, 1, gz);
      nor[3 * k] = -gx / L; nor[3 * k + 1] = 1 / L; nor[3 * k + 2] = -gz / L;
      uv[2 * k] = a / n; uv[2 * k + 1] = 1 - b / n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(gridIndex(n));
    geo.computeBoundingSphere();
    return geo;
  }

  load(c) {
    const mat = this.mat.clone();
    mat.map = this.texture(c);
    const m = new THREE.Mesh(this.geometry(c), mat);
    m.matrixAutoUpdate = false;
    m.receiveShadow = this.shadows;
    c.mesh = m;
    this.scene.add(m);
  }

  unload(c) {
    const m = c.mesh;
    c.mesh = null;
    this.scene.remove(m);
    m.geometry.dispose();
    m.material.map.dispose();
    m.material.dispose();
  }

  // budget : nombre de carres construits par appel (le premier appel construit tout ce qui est proche)
  update(dt, x, z, budget = 4) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.3;
    const todo = [];
    for (const c of this.chunks) {
      const d = Math.hypot(c.cx - x, c.cz - z);
      if (!c.mesh && d < this.loadR) todo.push([d, c]);
      else if (c.mesh && d > this.dropR) this.unload(c);
    }
    todo.sort((a, b) => a[0] - b[0]);
    const n = this.first ? budget : todo.length;
    this.first = true;
    for (const [, c] of todo.slice(0, n)) this.load(c);
  }
}

// Indices d'une grille de n x n cases (n+1 sommets par cote), diagonale (i,j)-(i+1,j+1), faces vers le haut.
// (un tableau d'indices neuf par maillage : un meme attribut partage serait libere avec le premier carre decharge)
const indexCache = new Map();
export function gridIndex(n) {
  if (indexCache.has(n)) return new THREE.BufferAttribute(indexCache.get(n).slice(), 1);
  const N = n + 1, idx = new Uint16Array(n * n * 6);
  let p = 0;
  for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
    const v00 = b * N + a, v10 = v00 + 1, v01 = v00 + N, v11 = v01 + 1;
    idx[p++] = v00; idx[p++] = v01; idx[p++] = v11; // (a, c, d)
    idx[p++] = v00; idx[p++] = v11; idx[p++] = v10; // (a, d, b)
  }
  indexCache.set(n, idx);
  return new THREE.BufferAttribute(idx.slice(), 1);
}

// Profil en long d'un trace (tram, bus) : hauteur de roulement lissee tous les 2 m, pour les vehicules.
export function attachProfile(path, smoothM = 10) {
  const step = 2, n = Math.max(2, Math.ceil(path.length / step) + 1);
  const raw = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = path.at(Math.min(path.length, k * step));
    raw[k] = surfaceAt(a.x, a.z, a.tx, a.tz);
  }
  const r = Math.max(1, Math.round(smoothM / step)), ys = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let q = k - r; q <= k + r; q++) { s += raw[Math.min(n - 1, Math.max(0, q))]; c++; }
    ys[k] = s / c;
  }
  path.yAt = (s) => {
    const f = Math.min(n - 1.0001, Math.max(0, s / step)), k = f | 0, t = f - k;
    return ys[k] * (1 - t) + ys[k + 1] * t;
  };
  return path;
}
