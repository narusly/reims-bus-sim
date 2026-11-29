// Accumulateur de geometrie : on fusionne des milliers d'objets en quelques maillages
// (indispensable pour tenir 60 i/s sur une puce graphique integree).
import * as THREE from '../vendor/three.module.js';
import { offsetPts, densify, cleanPts } from './geo.js';
import { surfaceAt, heightAt } from './terrain.js';

const tmpColor = new THREE.Color();

// Recoupe une polyligne la ou le relief s'ecarte de plus de 4 cm d'une ligne droite (rien a faire sur le plat :
// on garde des maillages legers pour les puces graphiques integrees).
const TOL = 0.04;
function drape(pts) {
  const out = [pts[0]];
  const split = (a, b, ha, hb, depth) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (depth < 7 && L > 2.5) {
      let bad = L > 48;
      for (const t of [0.25, 0.5, 0.75]) {
        if (bad) break;
        bad = Math.abs(heightAt(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) - (ha + (hb - ha) * t)) > TOL;
      }
      if (bad) {
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], hm = heightAt(m[0], m[1]);
        split(a, m, ha, hm, depth + 1);
        split(m, b, hm, hb, depth + 1);
        return;
      }
    }
    out.push(b);
  };
  for (let i = 1; i < pts.length; i++) split(pts[i - 1], pts[i], heightAt(...pts[i - 1]), heightAt(...pts[i]), 0);
  return out;
}

export class GeoBuilder {
  constructor() {
    this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = [];
  }
  get count() { return this.pos.length / 3; }

  vert(x, y, z, nx, ny, nz, u, v, c) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v); this.col.push(c.r, c.g, c.b);
    return this.count - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  quad(a, b, c, d) { this.idx.push(a, b, c, a, c, d); }

  // Ruban le long d'une polyligne (route, trottoir, rail...), pose sur le relief a y au-dessus du sol (ou du
  // tablier d'un pont). flat=true : hauteur y absolue. Les rubans larges sont recoupes en long pour suivre le sol.
  ribbon(pts, width, y, color, uvScale = 0, flat = false) {
    if (pts.length < 2) return;
    const c = color.isColor ? color : tmpColor.set(color);
    if (!flat) pts = drape(cleanPts(pts, 0.05));
    if (pts.length < 2) return;
    let cols = 1;
    if (!flat && width > 8) { // ruban large : recoupe en long seulement si le devers du sol l'exige
      const L = offsetPts(pts, -width / 2), R = offsetPts(pts, width / 2);
      if (pts.some((p, i) => Math.abs(heightAt(p[0], p[1]) - (heightAt(...L[i]) + heightAt(...R[i])) / 2) > TOL)) cols = Math.ceil(width / 8);
    }
    const lines = [];
    for (let k = 0; k <= cols; k++) lines.push(offsetPts(pts, -width / 2 + (width * k) / cols));
    let s = 0;
    const base = this.count, n = pts.length;
    for (let i = 0; i < n; i++) {
      if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const v = uvScale ? s / uvScale : 0;
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      const tx = b[0] - a[0], tz = b[1] - a[1];
      for (let k = 0; k <= cols; k++) {
        const [x, z] = lines[k][i];
        this.vert(x, flat ? y : surfaceAt(x, z, tx, tz) + y, z, 0, 1, 0, k / cols, v, c);
      }
    }
    const W = cols + 1;
    for (let i = 0; i < n - 1; i++) {
      for (let k = 0; k < cols; k++) {
        const v00 = base + i * W + k, v01 = v00 + 1, v10 = v00 + W, v11 = v10 + 1;
        // Ordre choisi pour que la face regarde vers +y (gauche = +offset negatif, cf. geo.js)
        this.idx.push(v00, v11, v10, v00, v01, v11);
      }
    }
  }

  // Dalle posee sur le relief le long d'une polyligne (quai de tram) : dessus a h au-dessus du sol, flancs et
  // bouts descendus 30 cm sous le sol (pas de jour sous un quai en pente).
  slab(pts, width, h, color) {
    pts = densify(cleanPts(pts, 0.05), 4);
    if (pts.length < 2) return;
    const c = color.isColor ? color.clone() : new THREE.Color(color);
    this.ribbon(pts, width, h, c);
    const n = pts.length;
    const edges = [offsetPts(pts, -width / 2), offsetPts(pts, width / 2)];
    const col = (x, z) => [[x, heightAt(x, z) - 0.3, z], [x, heightAt(x, z) + h, z]];
    for (let i = 0; i < n - 1; i++) {
      for (const e of edges) {
        const [b0, t0] = col(...e[i]), [b1, t1] = col(...e[i + 1]);
        const dx = e[i + 1][0] - e[i][0], dz = e[i + 1][1] - e[i][1], L = Math.hypot(dx, dz) || 1;
        const side = e === edges[1] ? 1 : -1; // normale vers l'exterieur
        this.wall(b0, b1, t1, t0, (-dz / L) * side, (dx / L) * side, c);
      }
    }
    for (const [k, s] of [[0, -1], [n - 1, 1]]) {
      const [lb, lt] = col(...edges[0][k]), [rb, rt] = col(...edges[1][k]);
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(n - 1, k + 1)];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      this.wall(lb, rb, rt, lt, ((b[0] - a[0]) / L) * s, ((b[1] - a[1]) / L) * s, c);
    }
  }

  // Quadrilatere vertical (p0 p1 en bas, p2 p3 en haut) tourne vers la normale horizontale (nx, nz).
  wall(p0, p1, p2, p3, nx, nz, c) {
    const v = [p0, p1, p2, p3].map((p) => this.vert(p[0], p[1], p[2], nx, 0, nz, 0.02, 0.02, c));
    const ux = p1[0] - p0[0], uz = p1[2] - p0[2], wy = p3[1] - p0[1];
    // normale geometrique de (p0, p1, p3) ~ (u x w) : (-uz*wy, 0, ux*wy)
    if (-uz * wy * nx + ux * wy * nz >= 0) this.idx.push(v[0], v[1], v[3], v[3], v[1], v[2]);
    else this.idx.push(v[0], v[3], v[1], v[3], v[2], v[1]);
  }

  disc(x, z, r, y, color, seg = 10) {
    const c = color.isColor ? color : tmpColor.set(color);
    const center = this.vert(x, heightAt(x, z) + y, z, 0, 1, 0, 0, 0, c);
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      this.vert(px, heightAt(px, pz) + y, pz, 0, 1, 0, 0, 0, c);
    }
    for (let k = 0; k < seg; k++) this.tri(center, center + 2 + k, center + 1 + k);
  }

  // Polygone plat (plat = [x0,z0,x1,z1,...]) triangule, face vers le haut.
  polygon(flat, y, color) {
    const c = color.isColor ? color : tmpColor.set(color);
    const contour = [];
    for (let i = 0; i < flat.length; i += 2) contour.push(new THREE.Vector2(flat[i], flat[i + 1]));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const base = this.count;
    for (const p of contour) this.vert(p.x, y, p.y, 0, 1, 0, 0.02, 0.02, c);
    for (const [a, b, d] of tris) this.upTri(base + a, base + b, base + d);
  }

  // Triangle horizontal oriente vers +y quelle que soit la sortie du trianguleur.
  upTri(a, b, c) {
    const p = this.pos;
    const ax = p[3 * a], az = p[3 * a + 2], bx = p[3 * b], bz = p[3 * b + 2], cx = p[3 * c], cz = p[3 * c + 2];
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (ny >= 0) this.tri(a, b, c); else this.tri(a, c, b);
  }

  // Boite orientee (pour mobilier urbain, quais...). (cx, cz) centre, (dx, dz) direction de la longueur.
  box(cx, y0, cz, len, wid, h, dx, dz, color) {
    const c = color.isColor ? color.clone() : new THREE.Color(color);
    const rx = -dz, rz = dx;
    const hl = len / 2, hw = wid / 2;
    const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([l, w]) => [cx + dx * l + rx * w, cz + dz * l + rz * w]);
    const flat = corners.flat();
    this.prism(flat, y0, y0 + h, c, false);
  }

  // Extrusion verticale d'un polygone (batiment). windows=true : coordonnees UV pour la texture de fenetres.
  prism(flat, y0, y1, color, windows = true, roofColor = null, withRoof = true) {
    const n = flat.length / 2;
    const h = y1 - y0;
    let perim = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = flat[2 * i], az = flat[2 * i + 1], bx = flat[2 * j], bz = flat[2 * j + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const nx = (bz - az) / len, nz = -(bx - ax) / len;
      const u0 = windows ? perim / 3.2 : 0.02, u1 = windows ? (perim + len) / 3.2 : 0.02;
      const v1 = windows ? h / 3.1 : 0.02;
      const v0 = windows ? 0 : 0.02;
      const a0 = this.vert(ax, y0, az, nx, 0, nz, u0, v0, color);
      const b0 = this.vert(bx, y0, bz, nx, 0, nz, u1, v0, color);
      const b1 = this.vert(bx, y1, bz, nx, 0, nz, u1, v1, color);
      const a1 = this.vert(ax, y1, az, nx, 0, nz, u0, v1, color);
      this.idx.push(a0, a1, b1, a0, b1, b0);
      perim += len;
    }
    if (withRoof) this.polygon(flat, y1, roofColor || color);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// Plusieurs constructeurs, un par case de grille, pour que le moteur ne dessine que ce qui est visible.
export class ChunkedBuilder {
  constructor(size = 400) { this.size = size; this.chunks = new Map(); }
  at(x, z) {
    const k = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
    let b = this.chunks.get(k);
    if (!b) this.chunks.set(k, (b = new GeoBuilder()));
    return b;
  }
  meshes(material, opts = {}) {
    const out = [];
    for (const b of this.chunks.values()) {
      if (!b.count) continue;
      const m = new THREE.Mesh(b.build(), material);
      m.matrixAutoUpdate = false;
      m.castShadow = !!opts.castShadow;
      m.receiveShadow = !!opts.receiveShadow;
      out.push(m);
    }
    return out;
  }
}
