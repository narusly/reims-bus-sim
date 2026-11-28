// Accumulateur de geometrie : on fusionne des milliers d'objets en quelques maillages
// (indispensable pour tenir 60 i/s sur une puce graphique integree).
import * as THREE from '../vendor/three.module.js';
import { offsetPts } from './geo.js';

const tmpColor = new THREE.Color();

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

  // Ruban plat le long d'une polyligne (route, trottoir, rail...).
  ribbon(pts, width, y, color, uvScale = 0) {
    if (pts.length < 2) return;
    const c = color.isColor ? color : tmpColor.set(color);
    const L = offsetPts(pts, -width / 2), R = offsetPts(pts, width / 2);
    let s = 0;
    const base = this.count;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      const v = uvScale ? s / uvScale : 0;
      this.vert(L[i][0], y, L[i][1], 0, 1, 0, 0, v, c);
      this.vert(R[i][0], y, R[i][1], 0, 1, 0, 1, v, c);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = base + 2 * i;
      // Ordre choisi pour que la face regarde vers +y (gauche = +offset negatif, cf. geo.js)
      this.idx.push(a, a + 3, a + 2, a, a + 1, a + 3);
    }
  }

  disc(x, z, r, y, color, seg = 10) {
    const c = color.isColor ? color : tmpColor.set(color);
    const center = this.vert(x, y, z, 0, 1, 0, 0, 0, c);
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      this.vert(x + Math.cos(a) * r, y, z + Math.sin(a) * r, 0, 1, 0, 0, 0, c);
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
