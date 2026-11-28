// Batiments realistes (donnees BD TOPO de l'IGN) : vraie hauteur et vrai nombre d'etages, facade selon le
// style (pierre des annees 1920, brique, crepi, beton, moderne, industriel, annexe, eglise), vitrines au
// rez-de-chaussee, toits a deux ou quatre pans, mansardes ou terrasses, fenetres allumees au hasard la nuit.
//
// Une seule matiere pour toutes les facades : un atlas de textures (une case = une travee sur un etage)
// lu par un petit ajout au shader Lambert, et une graine par facade pour l'eclairage des fenetres.
import * as THREE from '../vendor/three.module.js';

export const STONE = 0, BRICK = 1, RENDER = 2, CONCRETE = 3, MODERN = 4, INDUS = 5, ANNEXE = 6, CHURCH = 7;
const COLS = 8, ROWS = 3, T = 128;                     // atlas : colonne = style ; ligne 0 etage, 1 rez, 2 vitrine
const BAY = [3.0, 2.9, 3.1, 3.0, 3.3, 6.0, 4.0, 5.0];  // largeur d'une travee (m) selon le style
const TINTS = [
  ['#ffffff', '#fbf3e6', '#f5ecdc', '#f2efe9', '#efe3cf', '#f7f1e8'],
  ['#ffffff', '#f2e6e0', '#e8ddd8', '#fff4ec', '#f0e0d6'],
  ['#ffffff', '#fff6e6', '#f6f0e4', '#fdeee0', '#eef0ee', '#fff2d9', '#f3e7e1', '#f8f4ec'],
  ['#ffffff', '#f0ede6', '#e6e6e4', '#f4ead8', '#ece8e0'],
  ['#ffffff', '#e8eef2', '#f0f0f0', '#e4ebe8'],
  ['#ffffff', '#dfe6ee', '#f0efe9', '#e2e7e2', '#e9e4dc'],
  ['#ffffff', '#efe9df', '#e6e2da', '#f2ece4'],
  ['#ffffff', '#f0e8d8'],
];
const ROOF_DEFAULT = ['#56606a', '#8e5a48', '#9a5b45', '#8d8a84', '#9aa0a6', '#7d8186', '#8c5a48', '#4f5a63'];

// --- Atlas des facades (dessine une fois au chargement) ----------------------------------------------
function makeAtlas() {
  const W = COLS * T, H = ROWS * T;
  const col = document.createElement('canvas'), msk = document.createElement('canvas');
  col.width = msk.width = W; col.height = msk.height = H;
  const g = col.getContext('2d'), m = msk.getContext('2d');
  m.fillStyle = '#000'; m.fillRect(0, 0, W, H);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  // Outils de dessin dans la case (c, r), coordonnees 0..128 (haut de la case = haut de l'etage)
  const cell = (c, r, fn) => {
    const ox = c * T, oy = (ROWS - 1 - r) * T;
    g.save(); g.translate(ox, oy); g.beginPath(); g.rect(0, 0, T, T); g.clip();
    m.save(); m.translate(ox, oy); m.beginPath(); m.rect(0, 0, T, T); m.clip();
    fn();
    g.restore(); m.restore();
  };
  const fill = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const noise = (x, y, w, h, amp, n = 260) => {
    for (let i = 0; i < n; i++) {
      const v = (rnd() - 0.5) * amp;
      g.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
      g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 3, 1 + rnd() * 2);
    }
  };
  const glass = (x, y, w, h, tone = '#2f3d4b', lit = true) => {
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#6f8597'); gr.addColorStop(0.35, tone); gr.addColorStop(1, '#1c2630');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    if (lit) { m.fillStyle = '#fff'; m.fillRect(x, y, w, h); }
  };
  const windowFr = (x, y, w, h, frame, opts = {}) => {
    fill(x - 3, y - 3, w + 6, h + 6, frame);
    glass(x, y, w, h, opts.tone);
    fill(x + w / 2 - 1.5, y, 3, h, frame);                 // meneau
    if (opts.transom) fill(x, y + h * 0.28, w, 3, frame);  // imposte
    if (opts.sill !== false) fill(x - 6, y + h + 2, w + 12, 4, opts.sillColor || frame);
  };
  const shopFront = (bg, frame, sign) => {
    fill(0, 0, T, T, bg);
    fill(0, 0, T, 24, sign);
    fill(10, 6, T - 20, 10, 'rgba(255,255,255,0.18)');
    fill(6, 26, T - 12, 102, frame);
    glass(10, 30, T - 20, 90, '#33444f');
    fill(T / 2 - 2, 30, 4, 90, frame);
    fill(0, 124, T, 4, '#4a4a4a');
  };

  // 0. Pierre (annees 1920) : appareil de pierre, haute fenetre a imposte, balconnet en fer forge
  cell(STONE, 0, () => {
    fill(0, 0, T, T, '#e4d8bf'); noise(0, 0, T, T, 0.08);
    g.fillStyle = 'rgba(120,100,70,0.18)';
    for (let y = 0; y < T; y += 16) { g.fillRect(0, y, T, 1); for (let x = (y / 16) % 2 ? 0 : 22; x < T; x += 44) g.fillRect(x, y, 1, 16); }
    fill(0, 0, T, 5, '#efe6d2');                                                   // bandeau d'etage
    fill(36, 12, 56, 7, '#f0e8d6'); fill(60, 10, 8, 10, '#f3ecdd');                // linteau, clef
    windowFr(40, 22, 48, 78, '#efe9dc', { transom: true, sillColor: '#e9e0cc' });
    g.fillStyle = '#26272a'; g.fillRect(36, 92, 56, 3); g.fillRect(36, 106, 56, 3); // balconnet
    for (let x = 38; x < 92; x += 6) g.fillRect(x, 92, 2, 16);
  });
  cell(STONE, 1, () => {
    fill(0, 0, T, T, '#e0d3b8'); noise(0, 0, T, T, 0.08);
    g.fillStyle = 'rgba(120,100,70,0.22)';
    for (let y = 0; y < T; y += 18) g.fillRect(0, y, T, 2);                        // refends du soubassement
    fill(0, 104, T, 24, '#c7b99c');
    windowFr(42, 26, 44, 66, '#e9e2d2', { transom: true });
    g.fillStyle = '#2a2b2e'; for (let x = 44; x < 86; x += 7) g.fillRect(x, 26, 2, 66); // grille
  });
  cell(STONE, 2, () => shopFront('#e2d5ba', '#3b3f44', '#2d3a4a'));

  // 1. Brique rouge a encadrements de pierre (maison remoise)
  const bricks = (y0, y1) => {
    fill(0, y0, T, y1 - y0, '#d2c4b0');
    for (let y = y0, row = 0; y < y1; y += 7, row++) {
      for (let x = row % 2 ? -8 : 0; x < T; x += 16) {
        const s = 0.85 + rnd() * 0.25;
        g.fillStyle = `rgb(${Math.round(166 * s)},${Math.round(84 * s)},${Math.round(60 * s)})`;
        g.fillRect(x + 1, y + 1, 14, 5);
      }
    }
  };
  cell(BRICK, 0, () => {
    bricks(0, T);
    fill(32, 14, 64, 10, '#e6dccb');                                               // linteau de pierre
    fill(32, 24, 7, 76, '#e6dccb'); fill(89, 24, 7, 76, '#e6dccb');                // jambages
    windowFr(42, 26, 44, 72, '#f2efe8', { transom: true, sillColor: '#e6dccb' });
  });
  cell(BRICK, 1, () => {
    bricks(0, T);
    fill(0, 108, T, 20, '#cfc4b4');                                                // soubassement
    fill(32, 18, 64, 10, '#e6dccb');
    windowFr(42, 30, 44, 64, '#f2efe8', { sillColor: '#e6dccb' });
  });
  cell(BRICK, 2, () => shopFront('#a8573f', '#4a3528', '#5a1f22'));

  // 2. Crepi clair : fenetre PVC a coffre de volet roulant
  cell(RENDER, 0, () => {
    fill(0, 0, T, T, '#f1ece3'); noise(0, 0, T, T, 0.06, 400);
    fill(36, 18, 56, 10, '#e2ddd5');                                               // coffre de volet
    windowFr(40, 30, 48, 64, '#fafafa', { sillColor: '#ddd6cb' });
  });
  cell(RENDER, 1, () => {
    fill(0, 0, T, T, '#efe9df'); noise(0, 0, T, T, 0.06, 400);
    fill(0, 110, T, 18, '#d9d2c6');
    fill(36, 22, 56, 10, '#e2ddd5');
    windowFr(40, 34, 48, 60, '#fafafa', { sillColor: '#ddd6cb' });
  });
  cell(RENDER, 2, () => shopFront('#ece6dc', '#2f3337', '#7a2f2f'));

  // 3. Beton des grands ensembles : panneaux, large baie, nez de balcon
  cell(CONCRETE, 0, () => {
    fill(0, 0, T, T, '#d3cec4'); noise(0, 0, T, T, 0.07);
    g.fillStyle = 'rgba(80,80,80,0.25)'; g.fillRect(0, 0, T, 2); g.fillRect(0, 0, 2, T);
    windowFr(20, 26, 88, 62, '#e8e8e6', { sill: false });
    fill(14, 98, 100, 10, '#e9e6df'); fill(14, 108, 100, 4, '#9c978e');            // balcon
    g.fillStyle = 'rgba(40,40,40,0.5)'; for (let x = 18; x < 112; x += 8) g.fillRect(x, 88, 2, 10);
  });
  cell(CONCRETE, 1, () => {
    fill(0, 0, T, T, '#cbc6bb'); noise(0, 0, T, T, 0.07);
    fill(0, 0, T, 3, '#9f9a90');
    windowFr(28, 30, 72, 58, '#e3e3e1', { sill: false });
  });
  cell(CONCRETE, 2, () => shopFront('#d0cbc1', '#3a3d40', '#1f4b6b'));

  // 4. Moderne : mur-rideau de verre, allege opaque
  const curtain = (spandrel) => {
    glass(0, 0, T, T, '#4f6a80');
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, 0, T * 0.45, T);
    if (spandrel) { fill(0, 100, T, 28, '#5d6a74'); m.fillStyle = '#000'; m.fillRect(0, 100, T, 28); }
    g.fillStyle = '#c9cfd4'; for (let x = 0; x < T; x += 32) g.fillRect(x, 0, 3, T);
    g.fillRect(0, 0, T, 3);
  };
  cell(MODERN, 0, () => curtain(true));
  cell(MODERN, 1, () => curtain(false));
  cell(MODERN, 2, () => curtain(false));

  // 5. Industriel / grande surface : bardage nervure, bandeau vitre haut
  const cladding = () => {
    fill(0, 0, T, T, '#c9cdd1');
    for (let x = 0; x < T; x += 8) { fill(x, 0, 2, T, '#a9aeb3'); fill(x + 2, 0, 1, T, '#dde0e3'); }
  };
  cell(INDUS, 0, () => { cladding(); glass(0, 12, T, 16, '#40566a'); fill(0, 28, T, 3, '#8d9297'); });
  cell(INDUS, 1, () => { cladding(); fill(0, 120, T, 8, '#7d8186'); });
  cell(INDUS, 2, () => { cladding(); glass(8, 40, T - 16, 80, '#3e5262'); fill(4, 36, T - 8, 4, '#585d62'); });

  // 6. Annexe : mur aveugle ; au rez, porte de garage
  cell(ANNEXE, 0, () => { fill(0, 0, T, T, '#ddd6ca'); noise(0, 0, T, T, 0.07, 400); });
  cell(ANNEXE, 1, () => {
    fill(0, 0, T, T, '#ddd6ca'); noise(0, 0, T, T, 0.07, 400);
    fill(14, 34, 100, 94, '#9aa0a5');
    g.fillStyle = 'rgba(0,0,0,0.18)'; for (let y = 44; y < 128; y += 12) g.fillRect(14, y, 100, 2);
  });
  cell(ANNEXE, 2, () => { fill(0, 0, T, T, '#ddd6ca'); noise(0, 0, T, T, 0.07, 400); });

  // 7. Eglise : grand appareil, baie en arc brise (vitrail sombre)
  const lancet = () => {
    fill(0, 0, T, T, '#d9cfb9'); noise(0, 0, T, T, 0.08);
    g.fillStyle = 'rgba(110,95,70,0.2)';
    for (let y = 0; y < T; y += 12) g.fillRect(0, y, T, 1);
    g.fillStyle = '#cfc4ab'; g.beginPath(); g.moveTo(44, 120); g.lineTo(44, 40); g.quadraticCurveTo(44, 14, 64, 8); g.quadraticCurveTo(84, 14, 84, 40); g.lineTo(84, 120); g.fill();
    const gr = g.createLinearGradient(0, 14, 0, 116); gr.addColorStop(0, '#2c3550'); gr.addColorStop(0.5, '#3b2b3e'); gr.addColorStop(1, '#1f2230');
    g.fillStyle = gr; g.beginPath(); g.moveTo(50, 116); g.lineTo(50, 42); g.quadraticCurveTo(50, 20, 64, 14); g.quadraticCurveTo(78, 20, 78, 42); g.lineTo(78, 116); g.fill();
    g.fillStyle = '#b9ad94'; g.fillRect(63, 16, 2, 100);
  };
  for (let r = 0; r < ROWS; r++) cell(CHURCH, r, lancet);

  // Couleur + masque des vitres (canal alpha) dans une texture de donnees, ligne 0 en bas
  const c = g.getImageData(0, 0, W, H).data, a = m.getImageData(0, 0, W, H).data;
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const src = (H - 1 - y) * W * 4, dst = y * W * 4;
    for (let x = 0; x < W * 4; x += 4) {
      data[dst + x] = c[src + x]; data[dst + x + 1] = c[src + x + 1]; data[dst + x + 2] = c[src + x + 2];
      data[dst + x + 3] = a[src + x];
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function facadeMaterial() {
  const atlas = makeAtlas();
  const night = { value: 0 };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.facadeAtlas = { value: atlas };
    sh.uniforms.nightLevel = night;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 facadeUv;\nattribute vec3 tileInfo;\nvarying vec2 vFacadeUv;\nvarying vec3 vTileInfo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacadeUv = facadeUv;\nvTileInfo = tileInfo;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D facadeAtlas;
uniform float nightLevel;
varying vec2 vFacadeUv;
varying vec3 vTileInfo;
float facadeHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <map_fragment>', `
float winMask = 0.0;
float rowSel = 0.0;
if (vTileInfo.z >= 0.0) {
  rowSel = vFacadeUv.y < 1.0 ? vTileInfo.y : 0.0;           // rez-de-chaussee sur le premier niveau
  vec2 cellSz = vec2(1.0 / ${COLS}.0, 1.0 / ${ROWS}.0);
  vec2 pad = vec2(1.5 / ${COLS * T}.0, 1.5 / ${ROWS * T}.0);
  vec2 span = cellSz - 2.0 * pad;
  vec2 auv = vec2(vTileInfo.x, rowSel) * cellSz + pad + fract(vFacadeUv) * span;
  vec2 gd = vFacadeUv * span;
  vec4 tx = textureGrad(facadeAtlas, auv, dFdx(gd), dFdy(gd));
  diffuseColor.rgb *= tx.rgb;
  winMask = tx.a;
}`)
      .replace('#include <emissivemap_fragment>', `
if (winMask > 0.5 && nightLevel > 0.01) {
  float r = facadeHash(floor(vFacadeUv) + floor(vTileInfo.z + 0.5)); // graine arrondie : l'interpolation la bruite
  float lit = step(rowSel > 1.5 ? 0.2 : 0.64, r);            // vitrines presque toutes eclairees
  vec3 warm = mix(vec3(1.0, 0.76, 0.45), vec3(0.82, 0.88, 1.0), step(0.86, fract(r * 7.13)));
  totalEmissiveRadiance += warm * lit * nightLevel * winMask;
}`);
  };
  mat.customProgramCacheKey = () => 'facade-v1';
  return { material: mat, setNight: (n) => { night.value = n; } };
}

// --- Geometrie -----------------------------------------------------------------------------------------
export class FacadeBuilder {
  constructor() { this.pos = []; this.nor = []; this.col = []; this.fuv = []; this.tile = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vert(x, y, z, n, u, v, c, t) {
    this.pos.push(x, y, z); this.nor.push(n[0], n[1], n[2]); this.col.push(c.r, c.g, c.b);
    this.fuv.push(u, v); this.tile.push(t[0], t[1], t[2]);
    return this.count - 1;
  }
  // Face plane a normale calculee (toits, pignons). Orientee vers le ciel, ou, si elle est verticale,
  // a l'oppose du centre du batiment (cx, cz).
  face(pts, c, cx = 0, cz = 0) {
    const [a, b, d] = pts;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const L = Math.hypot(nx, ny, nz) || 1;
    nx /= L; ny /= L; nz /= L;
    const flip = Math.abs(ny) > 0.02 ? ny < 0 : nx * (a[0] - cx) + nz * (a[2] - cz) < 0;
    if (flip) { nx = -nx; ny = -ny; nz = -nz; pts = pts.slice().reverse(); }
    const n = [nx, ny, nz], noTile = [0, 0, -1];
    const base = this.count;
    for (const p of pts) this.vert(p[0], p[1], p[2], n, 0, 0, c, noTile);
    for (let k = 1; k < pts.length - 1; k++) this.idx.push(base, base + k, base + k + 1);
  }
  capPolygon(ring, y, c) {
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    let tris;
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch (e) { return; }
    const base = this.count, n = [0, 1, 0], noTile = [0, 0, -1];
    for (const [x, z] of ring) this.vert(x, y, z, n, 0, 0, c, noTile);
    const p = this.pos;
    for (const [a, b, d] of tris) {
      const ia = base + a, ib = base + b, id = base + d;
      const ny = (p[3 * ib + 2] - p[3 * ia + 2]) * (p[3 * id] - p[3 * ia]) - (p[3 * ib] - p[3 * ia]) * (p[3 * id + 2] - p[3 * ia + 2]);
      if (ny >= 0) this.idx.push(ia, ib, id); else this.idx.push(ia, id, ib);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('facadeUv', new THREE.Float32BufferAttribute(this.fuv, 2));
    g.setAttribute('tileInfo', new THREE.Float32BufferAttribute(this.tile, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const tmpC = new THREE.Color();
function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// Couronne interieure d'un polygone (decalage de d vers l'interieur), ou null si elle se replie.
export function insetRing(ring, d) {
  const n = ring.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = ring[(i - 1 + n) % n], c = ring[i], q = ring[(i + 1) % n];
    let e1x = c[0] - p[0], e1z = c[1] - p[1], e2x = q[0] - c[0], e2z = q[1] - c[1];
    const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
    e1x /= l1; e1z /= l1; e2x /= l2; e2z /= l2;
    const n1x = -e1z, n1z = e1x, n2x = -e2z, n2z = e2x; // normales interieures (polygone d'aire positive)
    const k = 1 + n1x * n2x + n1z * n2z;
    if (k < 0.12) return null;                            // angle trop aigu
    out.push([c[0] + ((n1x + n2x) / k) * d, c[1] + ((n1z + n2z) / k) * d]);
  }
  // chaque arete doit garder son sens, sans croisement
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], a2 = out[i], b2 = out[(i + 1) % n];
    if ((b[0] - a[0]) * (b2[0] - a2[0]) + (b[1] - a[1]) * (b2[1] - a2[1]) <= 0) return null;
  }
  for (let i = 0; i < n; i++) {
    const a = out[i], b = out[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if ((j + 1) % n === i) continue;
      const c = out[j], e = out[(j + 1) % n];
      const d1 = (e[0] - c[0]) * (a[1] - c[1]) - (e[1] - c[1]) * (a[0] - c[0]);
      const d2 = (e[0] - c[0]) * (b[1] - c[1]) - (e[1] - c[1]) * (b[0] - c[0]);
      const d3 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const d4 = (b[0] - a[0]) * (e[1] - a[1]) - (b[1] - a[1]) * (e[0] - a[0]);
      if (d1 * d2 < 0 && d3 * d4 < 0) return null;
    }
  }
  return out;
}

function ringArea(r) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

// Rectangle (4 sommets a angles droits) : renvoie centre, axes et demi-dimensions, sinon null.
function asRect(ring) {
  if (ring.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i + 1) % 4], c = ring[(i + 2) % 4];
    const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
    if (Math.abs(ux * vx + uz * vz) / ((Math.hypot(ux, uz) * Math.hypot(vx, vz)) || 1) > 0.12) return null;
  }
  const e0 = Math.hypot(ring[1][0] - ring[0][0], ring[1][1] - ring[0][1]);
  const e1 = Math.hypot(ring[2][0] - ring[1][0], ring[2][1] - ring[1][1]);
  const longFirst = e0 >= e1;
  return { longFirst, L: Math.max(e0, e1), W: Math.min(e0, e1) };
}

// Batiment complet : murs (cases d'atlas), puis toit.
// rec = { ring: [[x,z]...] (aire positive), h, hr, levels, style, shop, tint, roof, seed }
export function addBuilding(b, rec) {
  const { ring, h, style, seed } = rec;
  const levels = style === CHURCH ? Math.max(1, Math.round(h / 9)) : Math.max(1, rec.levels);
  const floorH = h / levels;
  const groundRow = rec.shop ? 2 : 1;
  const wall = rec.tint;
  const n = ring.length;
  const rect = rec.hr >= 1.2 ? asRect(ring) : null;
  const gable = rect && rect.L / rect.W > 1.15 && (style === BRICK || style === RENDER || style === ANNEXE) && levels <= 3;
  for (let i = 0; i < n; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    const nrm = [(bz - az) / len, 0, -(bx - ax) / len];
    const bays = Math.max(1, Math.round(len / BAY[style]));
    const blank = len < 1.6;
    const t = blank ? [0, 0, -1] : [style, groundRow, seed + i * 7];
    const a0 = b.vert(ax, 0, az, nrm, 0, 0, wall, t), b0 = b.vert(bx, 0, bz, nrm, bays, 0, wall, t);
    const b1 = b.vert(bx, h, bz, nrm, bays, levels, wall, t), a1 = b.vert(ax, h, az, nrm, 0, levels, wall, t);
    b.idx.push(a0, a1, b1, a0, b1, b0);
  }
  roof(b, rec, rect, gable);
}

function roof(b, rec, rect, gable) {
  const { ring, h, hr } = rec;
  const c = rec.roof;
  if (hr < 1.2) { // terrasse : dalle et petit acrotere
    b.capPolygon(ring, h, c);
    return;
  }
  const y0 = h;
  if (rect) {
    // axes du rectangle : (ux,uz) le long du faitage
    const [p0, p1, p2, p3] = ring;
    const A = rect.longFirst ? [p0, p1, p2, p3] : [p1, p2, p3, p0]; // A0->A1 grand cote
    const ux = (A[1][0] - A[0][0]) / rect.L, uz = (A[1][1] - A[0][1]) / rect.L;
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const m0 = mid(A[0], A[3]), m1 = mid(A[1], A[2]);                // milieux des petits cotes
    const rise = Math.min(hr, rect.W * 0.75);
    const yt = y0 + rise;
    let r0 = m0, r1 = m1;
    if (!gable) { // croupe : faitage raccourci (pyramide si presque carre)
      const k = Math.min(rect.W / 2, rect.L / 2 - 0.01);
      r0 = [m0[0] + ux * k, m0[1] + uz * k]; r1 = [m1[0] - ux * k, m1[1] - uz * k];
    }
    const P = (p, y) => [p[0], y, p[1]];
    b.face([P(A[0], y0), P(A[1], y0), P(r1, yt), P(r0, yt)], c);   // long pan
    b.face([P(A[2], y0), P(A[3], y0), P(r0, yt), P(r1, yt)], c);   // long pan oppose
    if (gable) { // pignons maconnes, couleur du mur
      const cx = (m0[0] + m1[0]) / 2, cz = (m0[1] + m1[1]) / 2;
      b.face([P(A[3], y0), P(A[0], y0), P(r0, yt)], rec.tint, cx, cz);
      b.face([P(A[1], y0), P(A[2], y0), P(r1, yt)], rec.tint, cx, cz);
    } else {
      b.face([P(A[3], y0), P(A[0], y0), P(r0, yt)], c);
      b.face([P(A[1], y0), P(A[2], y0), P(r1, yt)], c);
    }
    return;
  }
  // Polygone quelconque : toit a pans + terrasson (mansarde) par decalage interieur
  const area = ringArea(ring);
  let perim = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i], q = ring[(i + 1) % ring.length]; perim += Math.hypot(q[0] - a[0], q[1] - a[1]); }
  let d = Math.min(hr / Math.tan(0.66), 0.95 * (2 * area) / perim);
  let inner = null;
  if (ring.length <= 60) {
    for (let k = 0; k < 3 && !inner; k++, d *= 0.5) {
      const r = insetRing(ring, d);
      if (r && ringArea(r) > 0.04 * area) inner = r;
    }
  }
  if (!inner) { b.capPolygon(ring, h, c); return; }
  d *= 2; // annule le dernier *0.5 de la boucle
  const rise = Math.min(hr, d * Math.tan(0.96));
  const yt = y0 + rise;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    b.face([[ring[i][0], y0, ring[i][1]], [ring[j][0], y0, ring[j][1]], [inner[j][0], yt, inner[j][1]], [inner[i][0], yt, inner[i][1]]], c);
  }
  b.capPolygon(inner, yt, c);
}

// Teinte du mur et couleur du toit a partir de l'enregistrement de city.json
export function prepare(raw, ring, idx) {
  const style = raw[4] & 15;
  const s = hash(idx);
  const pal = TINTS[style] || TINTS[RENDER];
  const tint = tmpC.set(pal[Math.floor(s * pal.length)]).clone().multiplyScalar(0.93 + hash(idx + 0.5) * 0.1);
  const roof = raw[5] >= 0 ? new THREE.Color(raw[5]) : new THREE.Color(ROOF_DEFAULT[style]);
  roof.multiplyScalar(0.92 + hash(idx + 0.7) * 0.14);
  return { ring, h: raw[1] / 10, hr: raw[2] / 10, levels: raw[3], style, shop: (raw[4] & 16) !== 0, tint, roof, seed: Math.floor(s * 997) };
}
