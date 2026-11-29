// Modeles low-poly construits en code : bus standard 12 m, tram articule, voyageurs.
import * as THREE from '../vendor/three.module.js';

// Fusionne des boites colorees en une seule geometrie (1 appel de dessin).
export function mergeBoxes(boxes) {
  const pos = [], nor = [], col = [], idx = [];
  const c = new THREE.Color();
  for (const b of boxes) {
    const g = new THREE.BoxGeometry(b.w, b.h, b.d);
    if (b.rx) g.rotateX(b.rx);
    if (b.ry) g.rotateY(b.ry);
    if (b.rz) g.rotateZ(b.rz);
    g.translate(b.x || 0, b.y || 0, b.z || 0);
    const base = pos.length / 3;
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    c.set(b.c);
    for (let i = 0; i < p.length; i += 3) {
      pos.push(p[i], p[i + 1], p[i + 2]); nor.push(n[i], n[i + 1], n[i + 2]); col.push(c.r, c.g, c.b);
    }
    for (const i of g.index.array) idx.push(base + i);
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

export function textTexture(text, { w = 512, h = 64, bg = '#111', fg = '#ffb000', font = 'bold 40px "Segoe UI", Arial', align = 'center' } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.fillStyle = fg; g.font = font; g.textAlign = align; g.textBaseline = 'middle';
  g.fillText(text, align === 'center' ? w / 2 : 12, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const vcMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const glassMat = new THREE.MeshLambertMaterial({ color: '#22303a' });

// Repere du bus : avant vers +z, cote gauche (conducteur) vers +x, origine = essieu arriere au sol.
export const BUS = { length: 12, width: 2.55, front: 8.6, rear: -3.4, wheelbase: 5.9, doorZ: [7.45, 2.6, -1.5] };

export function makeBus(lineColor, destination) {
  const g = new THREE.Group();
  const W = BUS.width, zc = (BUS.front + BUS.rear) / 2, L = BUS.length;
  const white = '#f3f3f0', dark = '#22303a', grey = '#3a3d42';
  const body = mergeBoxes([
    { w: W, h: 2.72, d: L, x: 0, y: 0.32 + 1.36, z: zc, c: white },
    { w: W + 0.03, h: 0.36, d: L - 0.2, x: 0, y: 0.62, z: zc, c: lineColor },          // bandeau couleur ligne
    { w: W + 0.04, h: 0.22, d: L, x: 0, y: 0.36, z: zc, c: grey },                     // bas de caisse
    { w: 1.9, h: 0.32, d: 3.2, x: 0, y: 3.2, z: 1.2, c: '#d9dad8' },                   // clim / batteries
    { w: 1.6, h: 0.25, d: 1.6, x: 0, y: 3.17, z: 5.6, c: '#d9dad8' },
    { w: 0.06, h: 0.06, d: 0.7, x: 1.45, y: 2.55, z: BUS.front + 0.2, c: grey },       // retroviseurs
    { w: 0.06, h: 0.06, d: 0.7, x: -1.45, y: 2.55, z: BUS.front + 0.2, c: grey },
    { w: 0.12, h: 0.45, d: 0.18, x: 1.5, y: 2.3, z: BUS.front + 0.5, c: '#111' },
    { w: 0.12, h: 0.45, d: 0.18, x: -1.5, y: 2.3, z: BUS.front + 0.5, c: '#111' },
    // poste de conduite (visible en vue cabine)
    { w: 1.3, h: 0.35, d: 0.6, x: 0.6, y: 1.1, z: BUS.front - 0.55, c: '#2b2e33' },
    { w: 1.0, h: 0.5, d: 0.5, x: -0.6, y: 0.85, z: BUS.front - 0.6, c: '#55585e' },
    { w: 0.06, h: 1.8, d: 0.08, x: 1.22, y: 1.95, z: BUS.front - 0.06, c: '#3a3f45' }, // montants
    { w: 0.06, h: 1.8, d: 0.08, x: -1.22, y: 1.95, z: BUS.front - 0.06, c: '#3a3f45' },
  ]);
  g.add(new THREE.Mesh(body, vcMat));
  // Vitrages a part : masques en vue cabine (vus de l'interieur, ces boites cacheraient la route)
  const glass = new THREE.Mesh(mergeBoxes([
    { w: W + 0.02, h: 1.45, d: L - 0.9, x: 0, y: 1.92, z: zc - 0.2, c: dark },
    { w: W - 0.2, h: 1.75, d: 0.04, x: 0, y: 1.95, z: BUS.front + 0.01, c: dark },
    { w: W - 0.4, h: 0.9, d: 0.04, x: 0, y: 2.2, z: BUS.rear - 0.01, c: dark },
  ]), vcMat);
  g.add(glass);

  // Girouette avant
  const dest = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.3), new THREE.MeshBasicMaterial({ map: textTexture(destination) }));
  dest.position.set(0, 2.72, BUS.front + 0.03);
  g.add(dest);

  // Roues
  const wheelG = new THREE.CylinderGeometry(0.5, 0.5, 0.34, 14).rotateZ(Math.PI / 2);
  const wheelM = new THREE.MeshLambertMaterial({ color: '#1b1b1d' });
  const wheels = [];
  for (const [x, z] of [[1.1, BUS.wheelbase], [-1.1, BUS.wheelbase], [1.05, 0], [-1.05, 0]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.5, z);
    const w = new THREE.Mesh(wheelG, wheelM);
    const hub = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.5, 0.12), new THREE.MeshLambertMaterial({ color: '#9a9ca0' }));
    w.add(hub);
    pivot.add(w);
    g.add(pivot);
    wheels.push({ pivot, w, front: z > 1 });
  }

  // Portes (cote droit = -x) : deux vantaux coulissants par porte
  const doors = [];
  const doorMat = new THREE.MeshLambertMaterial({ color: '#2c3742', transparent: true, opacity: 0.6 });
  for (const z of BUS.doorZ) {
    const leaves = [];
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.35, 0.62), doorMat);
      m.position.set(-W / 2 - 0.02, 1.55, z + side * 0.31);
      g.add(m);
      leaves.push({ m, side, z0: z + side * 0.31 });
    }
    doors.push(leaves);
  }

  // Feux
  const lights = {};
  const mk = (color, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  lights.head = [mk('#fffbe6', 0.4, 0.16, 0.9, 0.78, BUS.front + 0.02), mk('#fffbe6', 0.4, 0.16, -0.9, 0.78, BUS.front + 0.02)];
  lights.brake = [mk('#550000', 0.22, 0.4, 1.05, 1.05, BUS.rear - 0.02), mk('#550000', 0.22, 0.4, -1.05, 1.05, BUS.rear - 0.02)];
  lights.blinkL = [mk('#553300', 0.15, 0.12, 1.15, 0.98, BUS.front + 0.02), mk('#553300', 0.15, 0.15, 1.15, 1.5, BUS.rear - 0.02)];
  lights.blinkR = [mk('#553300', 0.15, 0.12, -1.15, 0.98, BUS.front + 0.02), mk('#553300', 0.15, 0.15, -1.15, 1.5, BUS.rear - 0.02)];
  lights.reverse = [mk('#333333', 0.18, 0.12, 0.75, 0.7, BUS.rear - 0.02), mk('#333333', 0.18, 0.12, -0.75, 0.7, BUS.rear - 0.02)];

  // Volant
  const wheelGroup = new THREE.Group();
  wheelGroup.position.set(0.72, 1.42, BUS.front - 1.15);
  wheelGroup.rotation.x = -0.95;
  const steer = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 6, 18), new THREE.MeshLambertMaterial({ color: '#151515' }));
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.03), new THREE.MeshLambertMaterial({ color: '#151515' }));
  steer.add(spoke);
  wheelGroup.add(steer);
  g.add(wheelGroup);

  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  return { group: g, wheels, doors, lights, steer, dest, glass };
}

// Tram : 5 modules (env. 32 m). Chaque module suit la courbe independamment.
export const TRAM = { modLen: 6.1, gap: 0.35, modules: 5, width: 2.4 };
TRAM.length = TRAM.modules * TRAM.modLen + (TRAM.modules - 1) * TRAM.gap;

let tramGeoms = null;
function tramGeometries(color) {
  const L = TRAM.modLen, W = TRAM.width, white = '#f1f1ef', dark = '#1f2a33';
  const common = [
    { w: W, h: 2.95, d: L, y: 0.35 + 1.47, c: white },
    { w: W + 0.02, h: 1.35, d: L - 0.5, y: 1.95, c: dark },
    { w: W + 0.03, h: 0.45, d: L, y: 0.55, c: color },
    { w: W - 0.3, h: 0.2, d: L - 0.6, y: 3.4, c: '#cfd1d0' },
  ];
  const nose = (dir) => [
    ...common,
    { w: W - 0.25, h: 1.6, d: 0.05, y: 2.0, z: dir * (L / 2 + 0.01), c: dark },
    { w: W - 0.1, h: 0.5, d: 0.7, y: 0.65, z: dir * (L / 2 + 0.2), c: color },
    { w: W - 0.6, h: 0.28, d: 0.05, y: 3.05, z: dir * (L / 2 + 0.02), c: '#111' },
  ];
  const panto = [
    ...common,
    { w: 0.06, h: 0.06, d: 1.6, y: 4.0, z: 0, rx: 0.5, c: '#333' },
    { w: 1.6, h: 0.05, d: 0.1, y: 4.35, z: 0.4, c: '#333' },
  ];
  return { head: mergeBoxes(nose(1)), tail: mergeBoxes(nose(-1)), mid: mergeBoxes(common), panto: mergeBoxes(panto) };
}

export function makeTram(color, destination = '') {
  if (!tramGeoms) tramGeoms = tramGeometries(color);
  const group = new THREE.Group();
  const modules = [];
  for (let i = 0; i < TRAM.modules; i++) {
    const geo = i === 0 ? tramGeoms.head : i === TRAM.modules - 1 ? tramGeoms.tail : i === 2 ? tramGeoms.panto : tramGeoms.mid;
    const m = new THREE.Mesh(geo, vcMat);
    m.castShadow = true;
    group.add(m);
    modules.push(m);
  }
  if (destination) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.26), new THREE.MeshBasicMaterial({ map: textTexture(destination, { fg: '#ffffff' }) }));
    d.position.set(0, 3.05, TRAM.modLen / 2 + 0.05);
    modules[0].add(d);
  }
  // Lumiere avant (blanc) / arriere (rouge)
  const hl = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 0.05), new THREE.MeshBasicMaterial({ color: '#fffbe6' }));
  hl.position.set(0, 0.95, TRAM.modLen / 2 + 0.25);
  modules[0].add(hl);
  return { group, modules };
}

// Place les modules d'un tram sur un trace. sHead = abscisse de l'avant ; sens = +1 (vers la fin du trace).
export function placeTram(tram, path, sHead) {
  let s = sHead;
  for (const m of tram.modules) {
    const a = path.at(s), b = path.at(s - TRAM.modLen);
    const ya = path.yAt ? path.yAt(s) : 0, yb = path.yAt ? path.yAt(s - TRAM.modLen) : 0; // profil en long (terrain.js)
    m.position.set((a.x + b.x) / 2, (ya + yb) / 2 + 0.17, (a.z + b.z) / 2);
    m.rotation.order = 'YXZ';
    m.rotation.set(-Math.atan2(ya - yb, TRAM.modLen), Math.atan2(a.x - b.x, a.z - b.z), 0);
    s -= TRAM.modLen + TRAM.gap;
  }
}

// Voyageur : un cylindre et une tete. Assez pour donner vie aux arrets.
const personGeo = mergeBoxes([{ w: 0.42, h: 0.85, d: 0.28, y: 0.43, c: '#3a3f4a' }]);
const torsoGeo = new THREE.CylinderGeometry(0.2, 0.24, 0.7, 6).translate(0, 1.2, 0);
const headGeo = new THREE.SphereGeometry(0.14, 8, 6).translate(0, 1.7, 0);
const SKIN = ['#f1c9a5', '#d8a27c', '#a86f4c', '#6e452c', '#f5d6bb'];
const CLOTHES = ['#b2382f', '#2f5f9e', '#3f7d4a', '#d9a62e', '#6b4a8a', '#2c2c2c', '#9aa1a8', '#c2586c', '#e07b2a'];
export function makePerson(r) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(personGeo, vcMat));
  g.add(new THREE.Mesh(torsoGeo, new THREE.MeshLambertMaterial({ color: CLOTHES[Math.floor(r() * CLOTHES.length)] })));
  g.add(new THREE.Mesh(headGeo, new THREE.MeshLambertMaterial({ color: SKIN[Math.floor(r() * SKIN.length)] })));
  const s = 0.9 + r() * 0.2;
  g.scale.set(s, s, s);
  return g;
}
