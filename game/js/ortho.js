// Sol photo-realiste le long de la O1 : photo aerienne IGN (BD ORTHO, 20 cm) decoupee en carres de 100 m
// (tools/build_ortho.py), chargee autour de la camera et fondue sur les bords du couloir.
import * as THREE from '../vendor/three.module.js';
import { heightAt, terrainInfo, gridIndex } from './terrain.js';

// Distance au trace GTFS de la O1 (grille de points tous les 6 m).
export function makeCorridor(net) {
  const cell = 25, grid = new Map();
  const add = (x, z) => {
    const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    let a = grid.get(k);
    if (!a) grid.set(k, (a = []));
    a.push(x, z);
  };
  for (const d of net.o1.dirs) {
    const sh = net.shapes[d.shape];
    for (let i = 1; i < sh.length; i++) {
      const [x0, z0] = sh[i - 1], [x1, z1] = sh[i];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 6));
      for (let k = 0; k < n; k++) add(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n);
    }
  }
  return {
    dist(x, z, max = 60) {
      const r = Math.ceil(max / cell), cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      let best = max * max;
      for (let i = cx - r; i <= cx + r; i++) {
        for (let j = cz - r; j <= cz + r; j++) {
          const a = grid.get(`${i},${j}`);
          if (!a) continue;
          for (let k = 0; k < a.length; k += 2) {
            const d2 = (a[k] - x) ** 2 + (a[k + 1] - z) ** 2;
            if (d2 < best) best = d2;
          }
        }
      }
      return Math.sqrt(best);
    },
  };
}

export class OrthoGround {
  constructor(scene, index, corridor, renderer, quality) {
    this.scene = scene;
    this.size = index.size;
    this.r0 = index.radius - 16; // photo pleine jusqu'ici...
    this.r1 = index.radius - 2;  // ... fondue jusqu'ici
    this.corridor = corridor;
    this.loadR = quality === 'basse' ? 300 : 480;
    this.dropR = this.loadR + 220;
    this.aniso = renderer.capabilities.getMaxAnisotropy();
    this.loader = new THREE.TextureLoader();
    this.t = 0;
    this.chunks = index.chunks.map(([i, j]) => ({ i, j, cx: (i + 0.5) * this.size, cz: (j + 0.5) * this.size, mesh: null, empty: false }));
  }

  // Maillage pose sur le relief : memes sommets et meme diagonale que le sol (terrain.js) quand les carres
  // tombent sur la grille de 8 m, d'ou une photo parfaitement collee au sol.
  alphaGeometry(c) {
    const T = terrainInfo, x0 = c.i * this.size, z0 = c.j * this.size;
    const k = T.ok ? this.size / T.cell : 0;
    const seg = T.ok ? Math.ceil(k - 1e-6) : 10, N = seg + 1, step = this.size / seg;
    const pos = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3), uv = new Float32Array(N * N * 2), col = new Float32Array(N * N * 4);
    let any = false;
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
      const v = b * N + a, x = x0 + a * step, z = z0 + b * step;
      const y = heightAt(x, z);
      pos[3 * v] = x; pos[3 * v + 1] = y + 0.195; pos[3 * v + 2] = z;
      const gx = (heightAt(x + 4, z) - heightAt(x - 4, z)) / 8, gz = (heightAt(x, z + 4) - heightAt(x, z - 4)) / 8, L = Math.hypot(gx, 1, gz);
      nor[3 * v] = -gx / L; nor[3 * v + 1] = 1 / L; nor[3 * v + 2] = -gz / L;
      uv[2 * v] = a / seg; uv[2 * v + 1] = 1 - b / seg;
      const d = this.corridor.dist(x, z, this.r1 + 5);
      const al = Math.min(1, Math.max(0, (this.r1 - d) / (this.r1 - this.r0)));
      col[4 * v] = col[4 * v + 1] = col[4 * v + 2] = 1;
      col[4 * v + 3] = al;
      if (al > 0) any = true;
    }
    if (!any) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    g.setIndex(gridIndex(seg));
    g.computeBoundingSphere();
    return g;
  }

  load(c) {
    const geo = this.alphaGeometry(c);
    if (!geo) { c.empty = true; return; }
    const mat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(1.12, 1.12, 1.12), vertexColors: true, transparent: true,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -1;          // avant les autres objets transparents
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;           // affiche une fois la photo chargee
    c.mesh = mesh;
    this.scene.add(mesh);
    this.loader.load(`data/ortho/o_${c.i}_${c.j}.jpg`, (tex) => {
      if (c.mesh !== mesh) { tex.dispose(); return; }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.aniso;
      mat.map = tex;
      mat.needsUpdate = true;
      mesh.visible = true;
    });
  }

  unload(c) {
    const m = c.mesh;
    c.mesh = null;
    if (!m) return;
    this.scene.remove(m);
    m.geometry.dispose();
    if (m.material.map) m.material.map.dispose();
    m.material.dispose();
  }

  update(dt, x, z) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.4;
    for (const c of this.chunks) {
      if (c.empty) continue;
      const d = Math.hypot(c.cx - x, c.cz - z);
      if (!c.mesh && d < this.loadR) this.load(c);
      else if (c.mesh && d > this.dropR) this.unload(c);
    }
  }
}
