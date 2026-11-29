// Reperes modelises a la main : le moulin de la Housse (restitution) et les chateaux d'eau.
import * as THREE from '../vendor/three.module.js';
import { mergeBoxes } from './models.js';
import { heightAt } from './terrain.js';

// --- Outils ------------------------------------------------------------------------------------------

// Boite dont les coordonnees de texture sont en metres (texture repetee a l'echelle reelle).
function tbox(w, h, d, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]; // faces +x -x +y -y +z -z
  for (let f = 0; f < 6; f++) {
    for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0], uv.getY(i) * dims[f][1]); }
  }
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

// Fusionne des geometries (position, normale, uv) en une seule.
function merge(geos) {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const p of parts) n += p.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o * 3);
    nor.set(p.attributes.normal.array, o * 3);
    if (p.attributes.uv) uv.set(p.attributes.uv.array, o * 2);
    o += p.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeBoundingSphere();
  return g;
}

// Pignon triangulaire (faitage selon z), coordonnees de texture en metres.
function gablePrism(halfW, eaveY, rise, len) {
  const s = new THREE.Shape([new THREE.Vector2(-halfW, 0), new THREE.Vector2(halfW, 0), new THREE.Vector2(0, rise)]);
  return new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }).translate(0, eaveY, -len / 2);
}

// Deux pans de toiture (faitage selon z) avec debord a l'egout.
function gableRoof(halfW, eaveY, rise, len, over = 0.35, thick = 0.16) {
  const a = Math.atan2(rise, halfW), L = Math.hypot(halfW, rise);
  const ux = Math.cos(a), uy = Math.sin(a);
  const sx = -halfW - over * ux, sy = eaveY - over * uy;     // egout prolonge
  const ex = 0.05 * ux, ey = eaveY + rise + 0.05 * uy;       // faitage
  const cx = (sx + ex) / 2 - (uy * thick) / 2, cy = (sy + ey) / 2 + (ux * thick) / 2;
  return [
    tbox(L + over + 0.05, thick, len, { x: cx, y: cy, rz: a }),
    tbox(L + over + 0.05, thick, len, { x: -cx, y: cy, rz: -a }),
  ];
}

function canvasTexture(size, draw, metres) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / metres, 1 / metres);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function prng(seed) {
  let s = seed >>> 0;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

// Planches verticales de chene grise (caisse du moulin) : 8 planches de 25 cm sur 2 m.
function plankTexture() {
  return canvasTexture(256, (g, S) => {
    const r = prng(3);
    const cols = ['#8d7b63', '#857259', '#93826a', '#7d6b55', '#8a7860', '#80705c'];
    for (let i = 0; i < 8; i++) {
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      g.fillRect(i * 32, 0, 32, S);
      g.strokeStyle = 'rgba(50,38,28,0.25)';
      for (let k = 0; k < 5; k++) {
        const x = i * 32 + 4 + r() * 24;
        g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 3, S / 3, x - 3, (2 * S) / 3, x + r() * 2, S); g.stroke();
      }
      g.fillStyle = '#3c3127'; g.fillRect(i * 32, 0, 2, S);
    }
    g.fillStyle = 'rgba(60,50,40,0.35)'; g.fillRect(0, S - 6, S, 6); // couvre-joint
  }, 2);
}

// Rangs d'essentes ou de tuiles plates. Les rangs suivent v (paralleles au faitage dans gableRoof).
function shingleTexture(cols, rowPx, seed) {
  return canvasTexture(256, (g, S) => {
    const r = prng(seed);
    for (let x = 0; x < S; x += rowPx) {
      let y = -r() * 30;
      while (y < S) {
        const h = 18 + r() * 22;
        g.fillStyle = cols[Math.floor(r() * cols.length)];
        g.fillRect(x, y, rowPx, h);
        g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x, y, rowPx, 2);
        y += h;
      }
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x, 0, 3, S); // ombre du rang superieur
    }
  }, 2);
}

// Moellons de calcaire (maison du meunier) : assises de 40 cm sur 3,2 m.
function stoneTexture() {
  return canvasTexture(256, (g, S) => {
    const r = prng(11);
    const cols = ['#e4dccb', '#ddd4c0', '#e9e2d3', '#d6ccb8', '#e0d5bf'];
    g.fillStyle = '#c9c0ad'; g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 32) {
      let x = -r() * 40;
      while (x < S) {
        const w = 30 + r() * 40;
        g.fillStyle = cols[Math.floor(r() * cols.length)];
        g.fillRect(x + 2, y + 2, w - 3, 29);
        x += w;
      }
    }
  }, 3.2);
}

// --- Chateau d'eau (fut evase en beton : piliers inclines, cuve tronconique) ---------------------------
export function waterTower(flat, h, shadows) {
  const n = flat.length / 2;
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += flat[2 * i]; cz += flat[2 * i + 1]; }
  cx /= n; cz /= n;
  let R = 0;
  for (let i = 0; i < n; i++) R += Math.hypot(flat[2 * i] - cx, flat[2 * i + 1] - cz);
  R /= n;
  const H = Math.min(h, 40), yb = 0.54 * H; // haut de cuve, sous-face de la cuve
  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  const concrete = new THREE.MeshLambertMaterial({ color: '#b3afa5' });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(R, 0.84 * R, H - yb, 40), concrete);
  wall.position.y = (H + yb) / 2;
  const lip = new THREE.Mesh(new THREE.CylinderGeometry(0.84 * R, 0.76 * R, 0.8, 40), concrete);
  lip.position.y = yb - 0.4;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.17 * R, 0.17 * R, yb, 16), concrete);
  core.position.y = yb / 2;
  g.add(wall, lip, core);
  const boxes = [];
  const N = 10, col = '#aca89e';
  const r0 = 0.4 * R, r1 = 0.86 * R, r2 = R + 0.05;
  const tp = Math.atan2(r1 - r0, yb), Lp = Math.hypot(r1 - r0, yb);
  const tr = Math.atan2(r2 - r1, H - yb), Lr = Math.hypot(r2 - r1, H - yb);
  for (let i = 0; i < N; i++) {
    const f = (i / N) * Math.PI * 2, sx = Math.sin(f), sz = Math.cos(f);
    const rp = (r0 + r1) / 2, rr = (r1 + r2) / 2 + 0.15;
    boxes.push({ w: 1.5, h: Lp, d: 1.1, rx: tp, ry: f, x: sx * rp, y: yb / 2, z: sz * rp, c: col });
    boxes.push({ w: 1.2, h: Lr, d: 0.5, rx: tr, ry: f, x: sx * rr, y: (yb + H) / 2, z: sz * rr, c: col });
  }
  if (h > H + 4) { // antennes en terrasse
    for (let i = 0; i < 6; i++) {
      const f = (i / 6) * Math.PI * 2 + 0.3;
      boxes.push({ w: 0.35, h: 2.4, d: 0.18, ry: f, x: Math.sin(f) * (R - 0.4), y: H + 1.5, z: Math.cos(f) * (R - 0.4), c: '#d8d8d6' });
    }
  }
  g.add(new THREE.Mesh(mergeBoxes(boxes), new THREE.MeshLambertMaterial({ vertexColors: true })));
  if (h > H + 4) { // pylone de telecommunications
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.55, h - H, 4), new THREE.MeshLambertMaterial({ color: '#7a7c80' }));
    mast.position.y = H + (h - H) / 2;
    g.add(mast);
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
  return g;
}

// --- Moulin de la Housse -------------------------------------------------------------------------------
// Par defaut : la sculpture « Moulin de la Housse » de Jacques-Victor Andre (1997, acier inoxydable), a sa
// place reelle sur le campus (OSM way 557011995), a 74 m du terminus de la O1. Fleche octogonale evasee
// d'environ 18 m, moyeu ovale et longue barre rayee en helice, immobile (elle n'aurait tourne que le jour
// de l'inauguration). Proportions estimees d'apres une video et l'emprise OSM du socle (5 m).
const SCULPTURE = {
  site: { lat: 49.24246, lon: 4.061213 },
  height: 18, baseWidth: 4.8,
  // barre un peu plus epaisse que la vraie (~11 cm) pour rester lisible a l'ecran depuis le terminus
  bar: { length: 14, radius: 0.085, tilt: 0.42, dir: [0.2, -0.98] }, // extremite haute vers le nord
  signOffset: [-10.7, 16.4], signFacing: [-0.891, 0.453],           // panneau au bord de l'avenue
};

// Variante « 1618 » (parametre d'adresse ?moulin=1618) : moulin a vent sur pivot restitue d'apres le plan
// de Reims grave par Hugues Picart (1618), avec la maison du meunier. Il se dressait a l'emplacement du
// chateau d'eau actuel ; on le pose dans le pre voisin, au bord de l'avenue, a 35 m du terminus.
const SITE = { lat: 49.242824, lon: 4.059918 };
const FACING = [-0.92, 0.38];        // ailes face au vent dominant (ouest-sud-ouest)
const HOUSE_OFFSET = [20.0, 4.7];    // maison du meunier, en metres depuis le moulin (x est, z sud)
const HOUSE_FRONT = [-0.46, 0.888];  // facade tournee vers l'avenue
const SIGN_OFFSET = [-5.3, 10.1];    // panneau au bord du trottoir
const SIGN_FACING = [-0.842, 0.539]; // vers les bus qui arrivent du centre
const SAIL_SPEED = 1.05;             // rad/s, environ 10 tours par minute

const yawOf = ([fx, fz]) => Math.atan2(fx, fz); // repere local : +z = face avant

function millBody(shadows) {
  const g = new THREE.Group();
  const vc = new THREE.MeshLambertMaterial({ vertexColors: true });
  const oak = '#5d4a39', oakLight = '#6b5845', stone = '#cbc2ad', dark = '#2c241d';

  // Butte de terre et aire tassee au pied du pietement
  const mound = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 8.5, 1.2, 28), new THREE.MeshLambertMaterial({ color: '#7f9b5a' }));
  mound.position.y = 0.6;
  const earth = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.3, 0.04, 28), new THREE.MeshLambertMaterial({ color: '#8d7c5d' }));
  earth.position.y = 1.22;
  g.add(mound, earth);

  const B = []; // boites colorees : pietement, charpente apparente, echelle, queue
  // Pietement : 4 des de pierre, 2 soles croisees, pivot, 4 liens, sommier
  for (let k = 0; k < 4; k++) {
    const f = Math.PI / 4 + (k * Math.PI) / 2;
    B.push({ w: 0.9, h: 0.7, d: 0.9, x: Math.sin(f) * 2.9, y: 1.55, z: Math.cos(f) * 2.9, ry: f, c: stone });
  }
  B.push({ w: 6.6, h: 0.38, d: 0.38, y: 2.09, ry: Math.PI / 4, c: oak });
  B.push({ w: 6.6, h: 0.38, d: 0.38, y: 2.09, ry: -Math.PI / 4, c: oak });
  B.push({ w: 0.64, h: 3.7, d: 0.64, y: 3.85, c: oak });
  {
    const rb = 2.85, rt = 0.34, yb = 2.28, yt = 4.7;
    const th = Math.atan2(rb - rt, yt - yb), L = Math.hypot(rb - rt, yt - yb);
    for (let k = 0; k < 4; k++) {
      const f = Math.PI / 4 + (k * Math.PI) / 2, rm = (rb + rt) / 2;
      B.push({ w: 0.26, h: L, d: 0.26, rx: -th, ry: f, x: Math.sin(f) * rm, y: (yb + yt) / 2, z: Math.cos(f) * rm, c: oak });
    }
  }
  B.push({ w: 4.9, h: 0.5, d: 0.55, y: 5.85, c: oak });

  // Caisse : 4,2 m x 5,6 m, de 6,1 a 11,5 m, faitage a 13,7 m
  const y0 = 6.1, y1 = 11.5, hw = 2.1, hl = 2.8;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.push({ w: 0.24, h: y1 - y0, d: 0.24, x: sx * (hw - 0.02), y: (y0 + y1) / 2, z: sz * (hl - 0.02), c: oak });
  for (const yy of [y0 + 0.08, 8.9]) {
    for (const sz of [-1, 1]) B.push({ w: 2 * hw + 0.1, h: 0.2, d: 0.16, y: yy, z: sz * (hl + 0.03), c: oak });
    for (const sx of [-1, 1]) B.push({ w: 0.16, h: 0.2, d: 2 * hl + 0.1, x: sx * (hw + 0.03), y: yy, c: oak });
  }
  B.push({ w: 0.6, h: 0.6, d: 0.05, y: 8.0, z: hl + 0.03, c: dark });                // fenetre avant
  for (const sx of [-1, 1]) {
    B.push({ w: 0.05, h: 0.5, d: 0.5, x: sx * (hw + 0.03), y: 10.2, z: 0.8, c: dark });
    B.push({ w: 0.05, h: 0.5, d: 0.5, x: sx * (hw + 0.03), y: 7.6, z: -1.2, c: dark });
  }
  B.push({ w: 0.95, h: 1.9, d: 0.05, y: y0 + 1.0, z: -hl - 0.03, c: '#4a3a2c' });   // porte arriere
  B.push({ w: 1.5, h: 0.08, d: 0.8, y: y0 + 2.15, z: -hl - 0.4, rx: 0.25, c: oak }); // auvent
  B.push({ w: 1.9, h: 0.12, d: 0.95, y: y0 - 0.1, z: -hl - 0.48, c: oakLight });     // palier
  for (const sx of [-1, 1]) {
    B.push({ w: 0.08, h: 1.0, d: 0.08, x: sx * 0.9, y: y0 + 0.4, z: -hl - 0.92, c: oak });
    B.push({ w: 0.08, h: 0.08, d: 0.95, x: sx * 0.9, y: y0 + 0.9, z: -hl - 0.48, c: oak });
  }
  B.push({ w: 0.22, h: 0.22, d: 6.4, y: 13.78, c: '#4a3f35' });                       // faitiere

  // Queue (pour orienter le moulin au vent) terminee par une roue, et echelle du meunier
  {
    const a = [0, 5.5, -hl], b = [0, 0.75, -10.2];
    const dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dy, dz);
    B.push({ w: 0.3, h: L, d: 0.3, rx: Math.atan2(dz, dy), y: (a[1] + b[1]) / 2, z: (a[2] + b[2]) / 2, c: oak });
    // roue qui roule autour du moulin : son plan est perpendiculaire a la queue
    B.push({ w: 1.25, h: 1.25, d: 0.12, y: 0.7, z: -10.3, rz: Math.PI / 4, c: oakLight });
    B.push({ w: 1.25, h: 1.25, d: 0.12, y: 0.7, z: -10.3, c: oakLight });
  }
  {
    const top = [y0 - 0.1, -hl - 0.95], foot = [0.15, -8.6];
    const dy = foot[0] - top[0], dz = foot[1] - top[1], L = Math.hypot(dy, dz);
    const rx = Math.atan2(dz, dy);
    for (const sx of [-1, 1]) B.push({ w: 0.1, h: L, d: 0.26, rx, x: sx * 0.55, y: (top[0] + foot[0]) / 2, z: (top[1] + foot[1]) / 2, c: oakLight });
    const steps = Math.floor((top[0] - foot[0]) / 0.3);
    for (let i = 1; i < steps; i++) {
      const t = i / steps, y = top[0] + dy * t, z = top[1] + dz * t;
      const tail = 5.5 + ((z + hl) / (-10.2 + hl)) * (0.75 - 5.5); // hauteur de la queue sous la marche
      if (Math.abs(y - tail) < 0.35) continue;
      B.push({ w: 1.0, h: 0.05, d: 0.24, x: 0, y, z, c: oakLight });
    }
  }
  const frame = new THREE.Mesh(mergeBoxes(B), vc);

  const planks = new THREE.MeshLambertMaterial({ map: plankTexture() });
  const body = new THREE.Mesh(merge([tbox(2 * hw, y1 - y0, 2 * hl, { y: (y0 + y1) / 2 }), gablePrism(hw, y1, 2.2, 2 * hl)]), planks);
  const shingles = new THREE.MeshLambertMaterial({ map: shingleTexture(['#5a5148', '#625849', '#544b42', '#6a5f52', '#4f473f'], 32, 5) });
  const roof = new THREE.Mesh(merge(gableRoof(hw, y1, 2.2, 2 * hl + 0.7)), shingles);
  g.add(frame, body, roof);

  // Ailes : arbre incline de 8 degres, 4 ailes de 9,5 m (lattes et toile), sens antihoraire vues de face
  const hub = new THREE.Group();
  hub.position.set(0, 11.45, hl + 0.85);
  hub.rotation.x = -0.14;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 4.2, 10).rotateX(Math.PI / 2).translate(0, 0, -1.9), new THREE.MeshLambertMaterial({ color: '#4a3c30' }));
  hub.add(shaft);
  const S = [{ w: 0.75, h: 0.75, d: 1.0, c: '#4a3c30' }];
  const r0 = 1.7, r1 = 9.5, lat = '#6b5845', cloth = '#e6dcc4';
  for (let k = 0; k < 4; k++) {
    const p = (k * Math.PI) / 2, cp = Math.cos(p), sp = Math.sin(p);
    const add = (w, h, d, x, y, z, c) => S.push({ w, h, d, rz: p, x: x * cp - y * sp, y: x * sp + y * cp, z, c });
    add(0.26, r1 + 0.2, 0.26, 0, (r1 + 0.2) / 2, 0, '#5c4a39');                 // vergue
    add(0.08, r1 - r0, 0.1, -0.45, (r0 + r1) / 2, 0.2, lat);                    // cotret avant
    add(0.08, r1 - r0, 0.1, 1.7, (r0 + r1) / 2, 0.2, lat);                      // cotret arriere
    for (let r = r0; r <= r1 + 1e-6; r += 0.52) add(2.23, 0.07, 0.07, 0.625, r, 0.2, lat); // barreaux
    add(1.55, r1 - r0 - 0.3, 0.025, 0.85, (r0 + r1) / 2, 0.12, cloth);          // toile
  }
  const rotor = new THREE.Mesh(mergeBoxes(S), vc);
  hub.add(rotor);
  g.add(hub);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
  return { group: g, rotor };
}

function millerHouse(shadows, winMat) {
  // Maison basse en moellons de craie, toit pentu de tuiles plates, cheminee en pignon.
  // Repere : faitage selon z, facade principale vers +x.
  const g = new THREE.Group();
  const hw = 2.8, wallH = 3.4, rise = 3.35, len = 9;
  const stone = new THREE.MeshLambertMaterial({ map: stoneTexture() });
  const tiles = new THREE.MeshLambertMaterial({ map: shingleTexture(['#9b5a3e', '#a3644a', '#8e5038', '#a86b4f', '#94573f'], 20, 9) });
  g.add(new THREE.Mesh(merge([tbox(2 * hw, wallH, len, { y: wallH / 2 }), gablePrism(hw, wallH, rise, len)]), stone));
  g.add(new THREE.Mesh(merge(gableRoof(hw, wallH, rise, len + 0.6, 0.4, 0.18)), tiles));
  const wood = '#5b4330', shutter = '#6a5038';
  const B = [
    { w: 0.8, h: 2.3, d: 0.65, x: -0.7, y: 6.6, z: 3.6, c: '#bdb3a0' },          // cheminee
    { w: 0.95, h: 0.12, d: 0.8, x: -0.7, y: 7.78, z: 3.6, c: '#8c8478' },
    { w: 0.06, h: 2.0, d: 1.0, x: hw + 0.03, y: 1.0, z: -2.2, c: wood },          // porte
    { w: 0.06, h: 0.12, d: 1.3, x: hw + 0.04, y: 2.08, z: -2.2, c: '#b9ae98' },   // linteau
  ];
  const wins = [];
  for (const z of [0.6, 2.9]) {
    for (const s of [-1, 1]) B.push({ w: 0.05, h: 0.95, d: 0.42, x: hw + 0.05, y: 1.95, z: z + s * 0.68, c: shutter });
    B.push({ w: 0.06, h: 0.12, d: 1.05, x: hw + 0.04, y: 2.5, z, c: '#b9ae98' });
    wins.push(tbox(0.05, 0.9, 0.8, { x: hw + 0.03, y: 1.95, z }));
  }
  wins.push(tbox(0.6, 0.6, 0.05, { y: wallH + 1.1, z: len / 2 + 0.03 }));        // lucarne du pignon
  g.add(new THREE.Mesh(mergeBoxes(B), new THREE.MeshLambertMaterial({ vertexColors: true })));
  g.add(new THREE.Mesh(merge(wins), winMat));
  g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
  return g;
}

// Pictogrammes du panneau (dessines en creme sur fond brun, centres en (130, 300))
function iconMill1618(g) {
  g.fillRect(-28, -40, 56, 80);
  g.beginPath(); g.moveTo(-34, -40); g.lineTo(0, -78); g.lineTo(34, -40); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(0, 40); g.lineTo(0, 110); g.moveTo(-50, 130); g.lineTo(0, 70); g.lineTo(50, 130); g.stroke();
  g.translate(0, -30);
  for (let k = 0; k < 4; k++) {
    g.save(); g.rotate(Math.PI / 4 + (k * Math.PI) / 2);
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -120); g.stroke();
    g.strokeRect(2, -118, 22, 88);
    g.restore();
  }
}
function iconSculpture(g) {
  g.beginPath(); g.moveTo(-24, 140); g.quadraticCurveTo(-4, 20, -3, -120); g.lineTo(3, -120); g.quadraticCurveTo(4, 20, 24, 140); g.closePath(); g.fill();
  g.save(); g.translate(0, -128); g.rotate(0.42);
  g.beginPath(); g.ellipse(0, 0, 16, 8, 0, 0, Math.PI * 2); g.fill();
  for (let k = -11; k < 11; k++) if (k % 2 === 0) g.fillRect(k * 10, -3, 10, 6);
  g.strokeRect(-110, -3, 220, 6);
  g.restore();
}

function signTexture({ subtitle, lines, icon }) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 585;
  const g = c.getContext('2d');
  g.fillStyle = '#5a2b1f'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#e8dcc0'; g.lineWidth = 6; g.strokeRect(16, 16, c.width - 32, c.height - 32);
  g.save(); g.translate(130, 300); g.strokeStyle = '#f3e9d2'; g.fillStyle = '#f3e9d2'; g.lineWidth = 6;
  icon(g);
  g.restore();
  g.fillStyle = '#f3e9d2'; g.textBaseline = 'alphabetic';
  g.font = 'bold 62px "Segoe UI", Arial'; g.fillText('MOULIN DE LA HOUSSE', 262, 110);
  g.fillStyle = '#e2c79a'; g.font = 'italic 36px "Segoe UI", Arial'; g.fillText(subtitle, 264, 168);
  g.fillStyle = '#f3e9d2'; g.font = '33px "Segoe UI", Arial';
  lines.forEach((l, i) => g.fillText(l, 264, 240 + i * 48));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const SIGN_1618 = {
  subtitle: 'Moulin à vent sur pivot · XVIe siècle',
  lines: [
    'Il se dressait sur le point haut du secteur,',
    "à l'emplacement de l'actuel château d'eau,",
    'et a donné son nom au quartier.',
    '',
    "Restitution d'après le plan de Reims gravé",
    'par Hugues Picart en 1618.',
  ],
  icon: iconMill1618,
};
const SIGN_SCULPTURE = {
  subtitle: 'Jacques-Victor André · 1997 · acier inoxydable',
  lines: [
    "Œuvre offerte par le club d'entreprises Prisme.",
    'Elle rappelle le moulin à vent du XVIe siècle',
    'qui a donné son nom au quartier. Il se dressait',
    "sur le point haut voisin, à l'emplacement",
    "de l'actuel château d'eau.",
  ],
  icon: iconSculpture,
};

function infoSign(shadows, content) {
  const g = new THREE.Group();
  const B = [
    { w: 0.1, h: 2.4, d: 0.1, x: -0.95, y: 1.2, z: -0.06, c: '#3d3a36' },
    { w: 0.1, h: 2.4, d: 0.1, x: 0.95, y: 1.2, z: -0.06, c: '#3d3a36' },
    { w: 2.2, h: 1.3, d: 0.06, y: 1.8, c: '#4a2a20' },
  ];
  g.add(new THREE.Mesh(mergeBoxes(B), new THREE.MeshLambertMaterial({ vertexColors: true })));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.2), new THREE.MeshLambertMaterial({ map: signTexture(content) }));
  face.position.set(0, 1.8, 0.032);
  g.add(face);
  g.traverse((o) => { if (o.isMesh) o.castShadow = shadows; });
  return g;
}

function sitePosition(origin, site) {
  const kx = (Math.PI / 180) * 6371000 * Math.cos((origin.lat * Math.PI) / 180);
  const kz = (Math.PI / 180) * 6371000;
  return [(site.lon - origin.lon) * kx, -(site.lat - origin.lat) * kz];
}

function addPoly(collide, pts, h) {
  const flat = new Float32Array(pts.flat());
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [px, pz] of pts) { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz); }
  collide.insertBox(minX, minZ, maxX, maxZ, { poly: flat, minX, minZ, maxX, maxZ, h });
}
const octagon = (x, z, r) => Array.from({ length: 8 }, (_, i) => [x + r * Math.cos((i * Math.PI) / 4), z + r * Math.sin((i * Math.PI) / 4)]);

// Zones a laisser sans arbres (le pre est un parc OSM ou la ville seme des arbres au hasard).
export function moulinClearings(origin, variant = 'actuel') {
  if (variant === '1618') {
    const [x, z] = sitePosition(origin, SITE);
    return [
      { x, z, r: 16 },
      { x: x + HOUSE_OFFSET[0], z: z + HOUSE_OFFSET[1], r: 10 },
      { x: x + SIGN_OFFSET[0], z: z + SIGN_OFFSET[1], r: 4 },
    ];
  }
  const [x, z] = sitePosition(origin, SCULPTURE.site);
  return [{ x, z, r: 22 }, { x: x + SCULPTURE.signOffset[0], z: z + SCULPTURE.signOffset[1], r: 4 }]; // grande pelouse
}

export function buildMoulin(scene, origin, collide, shadows, variant = 'actuel') {
  return variant === '1618' ? buildMill1618(scene, origin, collide, shadows) : buildSculpture(scene, origin, collide, shadows);
}

// Bandes noires et blanches en helice : decalage d'une periode sur le tour, donc raccord invisible.
function stripeTexture(length) {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f2ee'; g.fillRect(0, 0, 32, 64);
  g.fillStyle = '#1b2130';
  g.setTransform(1, 2, 0, 1, 0, 0);
  for (let y = -128; y < 64; y += 64) g.fillRect(0, y, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, length / 0.62);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildSculpture(scene, origin, collide, shadows) {
  const [x, z] = sitePosition(origin, SCULPTURE.site);
  const { height: H, baseWidth: wb, bar } = SCULPTURE;
  const g = new THREE.Group();
  g.position.set(x, heightAt(x, z) - 0.05, z);
  const rOf = (w) => w / 2 / Math.cos(Math.PI / 8);                            // octogone de largeur w
  const widthAt = (y) => 0.16 + (wb - 0.16) * (1 - (y - 0.2) / (H - 0.2)) ** 1.6; // evasee vers la base
  const prof = [new THREE.Vector2(0.001, 0.2)];
  for (let i = 0; i <= 18; i++) { const y = 0.2 + ((H - 0.2) * i) / 18; prof.push(new THREE.Vector2(rOf(widthAt(y)), y)); }
  prof.push(new THREE.Vector2(0.001, H));
  const steel = new THREE.MeshLambertMaterial({ color: '#d7d9d8', flatShading: true });
  g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 8), steel));
  const joints = []; // joints horizontaux entre les panneaux
  for (let y = 1.8; y < 13; y += 1.8) { const r = rOf(widthAt(y)) + 0.02; joints.push(new THREE.CylinderGeometry(r, r, 0.07, 8).translate(0, y, 0)); }
  g.add(new THREE.Mesh(merge(joints), new THREE.MeshLambertMaterial({ color: '#a9adae', flatShading: true })));
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.95, 3.05, 0.2, 8), new THREE.MeshLambertMaterial({ color: '#c8c3b8', flatShading: true }));
  base.position.y = 0.1;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.4, 8), steel);
  neck.position.y = H + 0.18;
  // tete : moyeu ovale blanc traverse par la barre inclinee (repere local : +x = extremite haute)
  const head = new THREE.Group();
  head.position.y = H + 0.5;
  head.rotation.y = Math.atan2(-bar.dir[1], bar.dir[0]);
  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 12).scale(0.75, 0.38, 0.38).rotateZ(bar.tilt), new THREE.MeshLambertMaterial({ color: '#f1f1ed' }));
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(bar.radius, bar.radius, bar.length, 10).rotateZ(bar.tilt - Math.PI / 2),
    new THREE.MeshLambertMaterial({ map: stripeTexture(bar.length) }));
  head.add(hub, rod);
  g.add(base, neck, head);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });

  const sign = infoSign(shadows, SIGN_SCULPTURE);
  sign.position.set(x + SCULPTURE.signOffset[0], heightAt(x + SCULPTURE.signOffset[0], z + SCULPTURE.signOffset[1]) - 0.05, z + SCULPTURE.signOffset[1]);
  sign.rotation.y = yawOf(SCULPTURE.signFacing);
  scene.add(g, sign);
  addPoly(collide, octagon(x, z, 3.0), H);

  return {
    x, z,
    mark: { x, z },
    toast: 'Moulin de la Housse : sculpture de Jacques-Victor André (1997), souvenir du moulin à vent qui a donné son nom au quartier',
    update() {},   // barre immobile, comme la vraie
    setNight() {},
  };
}

function buildMill1618(scene, origin, collide, shadows) {
  const [x, z] = sitePosition(origin, SITE);

  const mill = millBody(shadows);
  mill.group.position.set(x, heightAt(x, z) - 0.1, z);
  mill.group.rotation.y = yawOf(FACING);

  const winMat = new THREE.MeshLambertMaterial({ color: '#2b3440', emissive: '#ffc874', emissiveIntensity: 0 });
  const house = millerHouse(shadows, winMat);
  house.position.set(x + HOUSE_OFFSET[0], heightAt(x + HOUSE_OFFSET[0], z + HOUSE_OFFSET[1]) - 0.3, z + HOUSE_OFFSET[1]);
  house.rotation.y = Math.atan2(-HOUSE_FRONT[1], HOUSE_FRONT[0]); // +x local vers l'avenue

  const sign = infoSign(shadows, SIGN_1618);
  sign.position.set(x + SIGN_OFFSET[0], heightAt(x + SIGN_OFFSET[0], z + SIGN_OFFSET[1]) - 0.05, z + SIGN_OFFSET[1]);
  sign.rotation.y = yawOf(SIGN_FACING);

  scene.add(mill.group, house, sign);

  // Collisions : butte du moulin (octogone de 8 m) et emprise de la maison
  addPoly(collide, octagon(x, z, 8), 14);
  house.updateMatrixWorld();
  addPoly(collide, [[-3.0, -4.7], [3.0, -4.7], [3.0, 4.7], [-3.0, 4.7]].map(([lx, lz]) => {
    const v = new THREE.Vector3(lx, 0, lz).applyMatrix4(house.matrixWorld);
    return [v.x, v.z];
  }), 7);

  return {
    x, z,
    mark: { x, z },
    toast: 'Moulin de la Housse : restitution du moulin à vent du XVIe siècle qui a donné son nom au quartier',
    update(dt) { mill.rotor.rotation.z += SAIL_SPEED * dt; },
    setNight(night) { winMat.emissiveIntensity = night > 0.3 ? 1.1 * night : 0; },
  };
}
