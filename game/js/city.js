// Construction de la ville 3D a partir de data/city.json (batiments IGN BD TOPO, rues et parcs OpenStreetMap).
import * as THREE from '../vendor/three.module.js';
import { GeoBuilder, ChunkedBuilder } from './builder.js';
import { Grid, rng, signedArea, pointInPoly, offsetPts } from './geo.js';
import { waterTower } from './landmarks.js';
import { facadeMaterial, FacadeBuilder, addBuilding, prepare, insetRing } from './buildings.js';

const C = (h) => new THREE.Color(h);

const AREA_STYLE = {
  0: ['#6fa3c4', 0.03], 1: ['#8fb573', 0.05], 2: ['#a5bd7e', 0.04], 3: ['#9aae88', 0.055],
  4: ['#6f9a5a', 0.045], 5: ['#79ad67', 0.06], 6: ['#b1a898', 0.035],
};

function cathedral(b, flat, wall, roof) {
  // Notre-Dame de Reims : nef a 38 m, deux tours de facade a 81 m (sans fleches).
  const n = flat.length / 2;
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += flat[2 * i]; cz += flat[2 * i + 1]; }
  cx /= n; cz /= n;
  let sxx = 0, szz = 0, sxz = 0;
  for (let i = 0; i < n; i++) {
    const dx = flat[2 * i] - cx, dz = flat[2 * i + 1] - cz;
    sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
  }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  let ax = Math.cos(ang), az = Math.sin(ang);
  if (ax > 0) { ax = -ax; az = -az; } // l'axe pointe vers l'ouest (facade)
  let maxL = -Infinity;
  for (let i = 0; i < n; i++) maxL = Math.max(maxL, (flat[2 * i] - cx) * ax + (flat[2 * i + 1] - cz) * az);
  b.prism(flat, 0, 33, wall, false, roof);
  // toiture a deux pans approximee par un prisme plus etroit
  const rx = -az, rz = ax;
  b.box(cx, 33, cz, maxL * 1.7, 9, 7, ax, az, roof);
  for (const side of [-1, 1]) {
    const tx = cx + ax * (maxL - 7) + rx * side * 13, tz = cz + az * (maxL - 7) + rz * side * 13;
    b.box(tx, 0, tz, 13, 13, 70, ax, az, wall);
    b.box(tx, 70, tz, 9, 9, 11, ax, az, wall);
  }
  // facade et rosace
  b.box(cx + ax * (maxL - 2), 0, cz + az * (maxL - 2), 4, 26, 40, ax, az, wall);
}

export function buildCity(data, scene, quality, clearings = [], opts = {}) {
  const r = rng(12345);
  const facade = facadeMaterial();
  const plainMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const flatMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const roadMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });

  const special = new ChunkedBuilder(400); // cathedrale, auvents
  const facades = new Map();               // un FacadeBuilder par case de 400 m
  const facadeAt = (x, z) => {
    const k = `${Math.floor(x / 400)},${Math.floor(z / 400)}`;
    let b = facades.get(k);
    if (!b) facades.set(k, (b = new FacadeBuilder()));
    return b;
  };
  const ground = new ChunkedBuilder(500);
  const roads = new ChunkedBuilder(500);
  const collide = new Grid(40);
  const bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };

  // --- Batiments --------------------------------------------------------------------------
  // v2 : [kind, h*10, toit*10, niveaux, style(+16 vitrines), couleur toit, x0, z0, ...]
  const off = (data.version || 1) >= 2 ? 6 : 2;
  data.buildings.forEach((raw, idx) => {
    const kind = raw[0];
    const h = raw[1] / 10;
    let flat = new Float32Array(raw.length - off);
    for (let i = off; i < raw.length; i++) flat[i - off] = raw[i] / 10;
    if (signedArea(flat) < 0) {
      const rev = new Float32Array(flat.length);
      const n = flat.length / 2;
      for (let i = 0; i < n; i++) { rev[2 * i] = flat[2 * (n - 1 - i)]; rev[2 * i + 1] = flat[2 * (n - 1 - i) + 1]; }
      flat = rev;
    }
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      minX = Math.min(minX, flat[i]); maxX = Math.max(maxX, flat[i]);
      minZ = Math.min(minZ, flat[i + 1]); maxZ = Math.max(maxZ, flat[i + 1]);
    }
    bounds.minX = Math.min(bounds.minX, minX); bounds.maxX = Math.max(bounds.maxX, maxX);
    bounds.minZ = Math.min(bounds.minZ, minZ); bounds.maxZ = Math.max(bounds.maxZ, maxZ);
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    if (kind === 6) {
      cathedral(special.at(cx, cz), flat, C('#d8ceb6'), C('#4f5a63'));
    } else if (kind === 9) {
      scene.add(waterTower(flat, h, quality === 'haute'));
    } else if (kind === 8) {
      special.at(cx, cz).prism(flat, h - 0.4, h, C('#8a9096'), false, C('#8a9096')); // auvent, pas de collision
      return;
    } else {
      const ring = [];
      for (let i = 0; i < flat.length; i += 2) ring.push([flat[i], flat[i + 1]]);
      const v2 = off === 6 ? raw : [kind, raw[1], 0, Math.max(1, Math.round(h / 3.1)), 2, -1];
      addBuilding(facadeAt(cx, cz), prepare(v2, ring, idx));
      // Collision 60 cm en retrait : rues (OSM) et emprises (cadastre IGN) ne viennent pas de la meme source
      const inner = ring.length <= 60 ? insetRing(ring, 0.6) : null;
      if (inner) flat = new Float32Array(inner.flat());
    }
    collide.insertBox(minX, minZ, maxX, maxZ, { poly: flat, minX, minZ, maxX, maxZ, h });
  });

  // --- Sol : zones vertes, eau, places pietonnes -----------------------------------------
  for (const a of data.areas) {
    const [col, y] = AREA_STYLE[a[0]] || AREA_STYLE[1];
    const flat = a.slice(1).map((v) => v / 10);
    if (flat.length < 6) continue;
    try { ground.at(flat[0], flat[1]).polygon(flat, y, C(col)); } catch (e) { /* polygone degenere */ }
  }
  for (const p of data.plazas) {
    const flat = p.map((v) => v / 10);
    if (flat.length < 6) continue;
    try { ground.at(flat[0], flat[1]).polygon(flat, 0.11, C('#d9d2c3')); } catch (e) { /* */ }
  }
  for (const w of data.water_lines) {
    const pts = toPts(w, 1);
    ground.at(pts[0][0], pts[0][1]).ribbon(pts, w[0] / 10, 0.03, C('#6fa3c4'));
  }

  // --- Rues, trottoirs, marquages ---------------------------------------------------------
  const asphalt = C('#5b5e64'), sidewalk = C('#c7c2b6'), foot = C('#d3ccbc'), mark = C('#eeeeee');
  for (const rd of data.roads) {
    const cls = rd[0], w = rd[1] / 10;
    const pts = toPts(rd, 2);
    if (pts.length < 2) continue;
    const mid = pts[pts.length >> 1];
    const b = roads.at(mid[0], mid[1]);
    if (cls === 1) {
      b.ribbon(pts, w, 0.12, foot);
    } else {
      b.ribbon(pts, w + 3.6, 0.09, sidewalk);
      b.ribbon(pts, w, 0.16, asphalt);
      b.disc(pts[0][0], pts[0][1], w / 2, 0.155, asphalt);
      b.disc(pts[pts.length - 1][0], pts[pts.length - 1][1], w / 2, 0.155, asphalt);
      if (w >= 8.5) dashes(b, pts, 0.18, mark);
    }
  }

  // --- Voies ferrees SNCF ------------------------------------------------------------------
  const ballast = C('#8b8276'), steel = C('#55575b');
  for (const rl of data.rails) {
    const pts = toPts(rl, 0);
    const b = roads.at(pts[0][0], pts[0][1]);
    b.ribbon(pts, 3.4, 0.08, ballast);
    trackRails(b, pts, 0.2, steel);
  }

  // Sol general : 3 km decoupes en carreaux de 100 m, deplace avec la camera. (Un seul immense
  // quadrilatere donne une profondeur imprecise qui fait « traverser » le sol par-dessus les rues.)
  const gnd = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000, 30, 30),
    new THREE.MeshLambertMaterial({ color: '#a7ad97', polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 }));
  gnd.rotation.x = -Math.PI / 2;
  gnd.position.y = -0.03;
  gnd.receiveShadow = true;
  scene.add(gnd);

  const shadows = quality === 'haute';
  for (const fb of facades.values()) {
    if (!fb.count) continue;
    const m = new THREE.Mesh(fb.build(), facade.material);
    m.matrixAutoUpdate = false;
    m.castShadow = m.receiveShadow = shadows;
    scene.add(m);
  }
  for (const m of special.meshes(plainMat, { castShadow: shadows, receiveShadow: shadows })) scene.add(m);
  for (const m of ground.meshes(flatMat, { receiveShadow: shadows })) scene.add(m);
  for (const m of roads.meshes(roadMat, { receiveShadow: shadows })) scene.add(m);

  // --- Arbres (instancies : 2 appels de dessin pour des milliers d'arbres) ----------------
  const trees = [];
  for (let i = 0; i < data.trees.length; i += 2) trees.push([data.trees[i] / 10, data.trees[i + 1] / 10]);
  for (const a of data.areas) {
    if (a[0] !== 1 && a[0] !== 4) continue;
    const flat = a.slice(1).map((v) => v / 10);
    const area = Math.abs(signedArea(flat));
    if (area < 300) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < flat.length; i += 2) {
      minX = Math.min(minX, flat[i]); maxX = Math.max(maxX, flat[i]);
      minZ = Math.min(minZ, flat[i + 1]); maxZ = Math.max(maxZ, flat[i + 1]);
    }
    const want = Math.min(400, Math.floor(area / (a[0] === 4 ? 70 : 350)));
    for (let k = 0, tries = 0; k < want && tries < want * 4; tries++) {
      const x = minX + r() * (maxX - minX), z = minZ + r() * (maxZ - minZ);
      if (pointInPoly(x, z, flat)) { trees.push([x, z]); k++; }
    }
  }
  const maxTrees = quality === 'basse' ? 6000 : 25000;
  if (trees.length > maxTrees) trees.length = maxTrees;
  const cleared = (x, z) => clearings.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r);
  let kept = trees.filter(([x, z]) => !cleared(x, z));
  if (opts.corridor) {
    // Le long de la O1, les arbres viennent de la photo aerienne (position et taille reelles)
    kept = kept.filter(([x, z]) => opts.corridor.dist(x, z, 41) > 40);
    const ex = opts.extraTrees || [];
    for (let i = 0; i < ex.length; i += 3) {
      if (opts.corridor.dist(ex[i], ex[i + 1], 45) < 44 && !cleared(ex[i], ex[i + 1])) kept.push([ex[i], ex[i + 1], ex[i + 2]]);
    }
  }
  addTrees(scene, kept, r, shadows);

  return { collide, bounds, setNight: facade.setNight, treeCount: kept.length, ground: gnd };
}

function toPts(arr, start) {
  const pts = [];
  for (let i = start; i + 1 < arr.length; i += 2) pts.push([arr[i] / 10, arr[i + 1] / 10]);
  return pts;
}

function dashes(b, pts, y, color) {
  // Pointilles axiaux : 3 m de trait, 7 m de vide.
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], c = pts[i];
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (L < 0.01) continue;
    const dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L;
    let s = (10 - (acc % 10)) % 10;
    while (s < L) {
      const e = Math.min(L, s + 3);
      if (e - s > 0.5) b.ribbon([[a[0] + dx * s, a[1] + dz * s], [a[0] + dx * e, a[1] + dz * e]], 0.15, y, color);
      s += 10;
    }
    acc += L;
  }
}

export function trackRails(b, pts, y, color, gauge = 1.435) {
  b.ribbon(offsetPts(pts, -gauge / 2), 0.09, y, color);
  b.ribbon(offsetPts(pts, gauge / 2), 0.09, y, color);
}

// Arbres instancies, regroupes par cases de 400 m : le moteur ne dessine que les cases dans le champ.
function addTrees(scene, trees, r, shadows) {
  if (!trees.length) return;
  const trunkG = new THREE.CylinderGeometry(0.16, 0.24, 1, 5, 1, true).translate(0, 0.5, 0);
  const crownG = new THREE.IcosahedronGeometry(1, 1);
  const trunkM = new THREE.MeshLambertMaterial({ color: '#6b5443' });
  const crownM = new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true });
  const cells = new Map();
  for (const t of trees) {
    const k = `${Math.floor(t[0] / 400)},${Math.floor(t[1] / 400)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(t);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const greens = ['#5f8a45', '#6c9a4c', '#55803f', '#7aa257', '#4f7a3c', '#8a9f52'].map((h) => new THREE.Color(h));
  for (const list of cells.values()) {
    const n = list.length;
    const trunk = new THREE.InstancedMesh(trunkG, trunkM, n);
    const crown = new THREE.InstancedMesh(crownG, crownM, n);
    for (let i = 0; i < n; i++) {
      const [x, z, rr] = list[i];
      let th = 2.2 + r() * 1.8, cr = 2.2 + r() * 2.2;
      if (rr) { cr = Math.min(6.5, Math.max(1.8, rr)); th = 2 + cr * 0.55; } // houppier mesure sur la photo
      m.compose(p.set(x, 0, z), q.identity(), s.set(1, th, 1));
      trunk.setMatrixAt(i, m);
      q.setFromAxisAngle(up, r() * 6.28);
      m.compose(p.set(x, th + cr * 0.75, z), q, s.set(cr, cr * (0.85 + r() * 0.35), cr));
      crown.setMatrixAt(i, m);
      crown.setColorAt(i, greens[Math.floor(r() * greens.length)]);
    }
    trunk.computeBoundingSphere(); crown.computeBoundingSphere();
    trunk.castShadow = crown.castShadow = shadows;
    scene.add(trunk, crown);
  }
}
