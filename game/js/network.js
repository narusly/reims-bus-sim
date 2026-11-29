// Reseau : ligne O1, tram (voies, stations, circulation reelle selon le GTFS).
import * as THREE from '../vendor/three.module.js';
import { Path, Grid, rng, offsetPts, cleanPts, chaikin, clamp } from './geo.js';
import { GeoBuilder, ChunkedBuilder } from './builder.js';
import { makeTram, placeTram, textTexture, TRAM } from './models.js';
import { heightAt, attachProfile } from './terrain.js';

// Noms d'arrets : le GTFS est en majuscules sans accents.
const NAMES = {
  'OPERA-CATHEDRALE': 'Opéra-Cathédrale', 'ETAPE': 'Étape', 'I.U.T.': 'IUT', 'MOULIN HOUSSE': 'Moulin de la Housse',
  'CRAYERES': 'Crayères', 'ST TIMOTHEE': 'Saint-Timothée', 'ST MAURICE': 'Saint-Maurice', 'LOGES COQUAULT': 'Loges-Coquault',
  'COMEDIE': 'Comédie', 'GARE CHAMP. TGV': 'Gare Champagne TGV', 'HOPITAL DEBRE': 'Hôpital Debré',
  'MEDIATHEQUE': 'Médiathèque', 'LEON BLUM': 'Léon Blum', 'CAMPUS CRX ROUGE': 'Campus Croix-Rouge',
  'FRANCHET ESPEREY': "Franchet d'Espèrey", 'SAINT JOHN PERSE': 'Saint-John Perse', 'JEAN MACE': 'Jean Macé',
  'GEORGES HEBERT': 'Georges Hébert', 'NEUFCHATEL': 'Neufchâtel', 'ST THOMAS': 'Saint-Thomas',
  'DANTON-RAUSEO': 'Danton-Rauseo', 'DE FERMAT': 'De Fermat',
};
export function prettyName(raw) {
  if (NAMES[raw]) return NAMES[raw];
  return raw.toLowerCase().replace(/\bst\b/g, 'saint').replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());
}

// Projection arret par arret en avancant sur le trace (un trace peut repasser au meme endroit).
function projectSeq(path, list) {
  let hint = -1;
  return list.map((st) => {
    let pr = path.project(st.x, st.z, hint, hint < 0 ? 1e9 : 80);
    if (pr.dist > 25 && hint >= 0) { const q = path.project(st.x, st.z); if (q.s > path.cum[hint]) pr = q; }
    hint = pr.i;
    return pr;
  });
}

// Index des rues carrossables (segments) pour recaler les traces GTFS sur les rues OSM.
function buildRoadIndex(city) {
  const grid = new Grid(25);
  for (const r of city.roads) {
    if (r[0] === 1) continue;
    const w = r[1] / 10, oneway = r[0] === 2;
    for (let i = 2; i + 3 < r.length; i += 2) {
      const ax = r[i] / 10, az = r[i + 1] / 10, bx = r[i + 2] / 10, bz = r[i + 3] / 10;
      grid.insertBox(Math.min(ax, bx) - 12, Math.min(az, bz) - 12, Math.max(ax, bx) + 12, Math.max(az, bz) + 12, { ax, az, bx, bz, w, oneway });
    }
  }
  return grid;
}

// Le trace GTFS est souvent decale de 1-3 m par rapport aux rues OSM affichees : on le recale sur l'axe
// de la rue la plus proche (et parallele), puis on le decale sur la voie de droite si la rue est a double sens.
function snapToLane(path, index) {
  const raw = [];
  const STEP = 3;
  for (let s = 0; s <= path.length; s += STEP) {
    const p = path.at(s);
    let best = null, bd = 10;
    for (const g of index.query(p.x, p.z)) {
      const dx = g.bx - g.ax, dz = g.bz - g.az, L = Math.hypot(dx, dz);
      if (L < 0.3 || Math.abs((dx * p.tx + dz * p.tz) / L) < 0.85) continue;
      const t = clamp(((p.x - g.ax) * dx + (p.z - g.az) * dz) / (L * L), 0, 1);
      const qx = g.ax + dx * t, qz = g.az + dz * t, d = Math.hypot(qx - p.x, qz - p.z);
      if (d < bd) { bd = d; best = { x: qx, z: qz, g }; }
    }
    if (best) {
      const lane = best.g.oneway ? 0 : Math.min(best.g.w / 4, 1.8);
      raw.push({ x: best.x, z: best.z, lane, edge: best.g.w / 2 - lane });
    } else raw.push({ x: p.x, z: p.z, lane: 1.5, edge: 2.5 });
  }
  const n = raw.length, K = 3;
  const sm = raw.map((_, i) => {
    let x = 0, z = 0, l = 0, e = 0;
    for (let k = -K; k <= K; k++) { const q = raw[clamp(i + k, 0, n - 1)]; x += q.x; z += q.z; l += q.lane; e += q.edge; }
    const c = 2 * K + 1;
    return { x: x / c, z: z / c, lane: l / c, edge: e / c };
  });
  const lanePts = sm.map((q, i) => {
    const a = sm[Math.max(0, i - 1)], b = sm[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z;
    const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    return [q.x - tz * q.lane, q.z + tx * q.lane];
  });
  const out = new Path(chaikin(cleanPts(lanePts, 0.5), 1));
  out.edgeAt = (s) => sm[clamp(Math.round(s / STEP), 0, n - 1)].edge; // distance voie -> bord droit
  return out;
}

export function buildNetwork(net, scene, quality, city) {
  const roadIndex = buildRoadIndex(city);
  const r = rng(99);
  const o1Color = new THREE.Color(net.o1.color);
  const tramColor = new THREE.Color(net.tram.color);

  // --- Ligne O1 ------------------------------------------------------------------------
  const busRoutes = net.o1.dirs.map((d) => {
    const full = Path.smooth(net.shapes[d.shape], 20, 2);
    const pr0 = projectSeq(full, d.stops);
    // On coupe la boucle d'approche avant le 1er arret et le haut-le-pied apres le dernier.
    const sA = pr0[0].s - 90, sB = pr0[pr0.length - 1].s + 70;
    const path = attachProfile(snapToLane(full.slice(sA, sB), roadIndex));
    const stops = projectSeq(path, d.stops).map((pr, i) => {
      const st = d.stops[i];
      return { id: st.id, raw: st.name, name: prettyName(st.name), x: st.x, z: st.z, s: pr.s, lat: pr.lat, dist: pr.dist, i };
    });
    // Deux quais du meme nom a quelques metres (regulation au terminus) : on fusionne en un arret
    // (arrivee du premier, depart du second).
    const merged = [], keep = [];
    stops.forEach((st, i) => {
      const prev = merged[merged.length - 1];
      if (prev && prev.raw === st.raw && Math.abs(st.s - prev.s) < 40) { keep[keep.length - 1].push(i); return; }
      merged.push(st); keep.push([i]);
    });
    const trips = d.trips.map((tr) => ({ id: tr.id, t: keep.map((ix) => [tr.t[ix[0]][0], tr.t[ix[ix.length - 1]][1]]) }));
    for (let i = 1; i < merged.length; i++) if (merged[i].s < merged[i - 1].s) merged[i].s = merged[i - 1].s + 1;
    merged.forEach((st, i) => { st.i = i; });
    return {
      mode: 'bus', line: 'O1', color: net.o1.color, dir: d.dir, headsign: prettyName(d.headsign),
      path, stops: merged, trips,
    };
  });

  const furniture = new ChunkedBuilder(500);
  const labels = [];
  const done = new Set();
  for (const route of busRoutes) {
    for (const st of route.stops) {
      // Abribus a l'emplacement GTFS (ou a 5,5 m du trace s'il est trop loin), aligne sur la rue
      // Toujours a droite (portes a droite) : on garde la position GTFS si elle est plausible.
      const a = route.path.at(st.s);
      const side = 1;
      const rx = -a.tz, rz = a.tx;
      const edge = route.path.edgeAt(st.s);
      let px = st.x, pz = st.z;
      if (st.lat < edge + 1.0 || st.lat > edge + 8 || st.dist > 14) { px = a.x + rx * (edge + 2.6); pz = a.z + rz * (edge + 2.6); }
      st.side = side;
      st.shelter = { x: px, z: pz };
      // Emplacement d'arret (marquage jaune) sur la voie : la porte avant au niveau du poteau
      st.bay = { x: a.x, z: a.z };
      const key = `${Math.round(px)},${Math.round(pz)}`;
      if (done.has(key)) continue;
      done.add(key);
      const b = furniture.at(px, pz);
      shelter(b, px, pz, a.tx, a.tz, rx, rz, o1Color);
      bayMarking(b, route.path, st.s, side);
      labels.push(label(st.name, px, pz, 3.6, 'O1', net.o1.color));
    }
  }

  // --- Lampadaires le long de la O1 (trottoir de droite de chaque sens, hors arrets) ------
  const lamps = [], lampKeys = new Set();
  for (const route of busRoutes) {
    const stopS = route.stops.map((st) => st.s);
    for (let s = 20; s < route.path.length - 10; s += 31) {
      if (stopS.some((t) => Math.abs(t - s) < 16)) continue;
      const a = route.path.at(s), o = route.path.edgeAt(s) + 0.9;
      const rx = -a.tz, rz = a.tx;
      const x = a.x + rx * o, z = a.z + rz * o;
      const key = `${Math.round(x / 9)},${Math.round(z / 9)}`;
      if (lampKeys.has(key)) continue;
      lampKeys.add(key);
      lamps.push([x, z, Math.atan2(-rx, -rz)]); // crosse tournee vers la chaussee
    }
  }
  const lampHeadMat = new THREE.MeshLambertMaterial({ color: '#d9d9d2', emissive: '#ffcf8a', emissiveIntensity: 0 });
  if (lamps.length) {
    const parts = [
      [new THREE.CylinderGeometry(0.07, 0.11, 7.6, 6).translate(0, 3.8, 0), new THREE.MeshLambertMaterial({ color: '#5b6066' })],
      [new THREE.BoxGeometry(0.08, 0.08, 1.5).translate(0, 7.52, 0.7), new THREE.MeshLambertMaterial({ color: '#5b6066' })],
      [new THREE.BoxGeometry(0.3, 0.13, 0.6).translate(0, 7.44, 1.4), lampHeadMat],
    ];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    for (const [geo, mat] of parts) {
      const im = new THREE.InstancedMesh(geo, mat, lamps.length);
      lamps.forEach(([x, z, yaw], k) => im.setMatrixAt(k, m4.compose(new THREE.Vector3(x, heightAt(x, z) - 0.05, z), q.setFromAxisAngle(up, yaw), one)));
      im.castShadow = quality === 'haute';
      scene.add(im);
    }
  }

  // --- Tram : traces, voies, stations ---------------------------------------------------
  const tramPatterns = net.tram.patterns.map((p) => {
    // voie prolongee de 40 m aux deux bouts : la rame (32 m) doit tenir le long du quai terminus
    const raw = net.shapes[p.shape];
    const ext = (a, b) => { const L = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + (a[0] - b[0]) / L * 40, a[1] + (a[1] - b[1]) / L * 40]; };
    const path = attachProfile(Path.smooth([ext(raw[0], raw[1]), ...raw, ext(raw[raw.length - 1], raw[raw.length - 2])], 15, 3));
    const stops = projectSeq(path, p.stops).map((pr, i) => {
      const st = p.stops[i];
      return { id: st.id, raw: st.name, name: prettyName(st.name), x: st.x, z: st.z, s: pr.s, lat: pr.lat, dist: pr.dist };
    });
    for (let i = 1; i < stops.length; i++) if (stops[i].s < stops[i - 1].s) stops[i].s = stops[i - 1].s + 1;
    return { mode: 'tram', line: 'TRAM', color: net.tram.color, dir: p.dir, headsign: prettyName(p.headsign), path, stops, trips: [] };
  });
  net.tram.trips.forEach((t) => tramPatterns[t.p].trips.push({ t: t.t }));

  // Voies : on dessine le trace le plus long de chaque sens, puis seulement les morceaux nouveaux des autres.
  const tracks = new ChunkedBuilder(500);
  // une grille par sens : les deux voies ne sont qu'a ~3 m l'une de l'autre
  const drawnByDir = [new Grid(20), new Grid(20)];
  const labelDone = new Set();
  const order = [...tramPatterns].sort((a, b) => b.path.length - a.path.length);
  const polesAt = [];
  const stationsDone = new Set();
  for (const pat of order) {
    const drawn = drawnByDir[pat.dir] || drawnByDir[0];
    const isNear = (x, z) => drawn.query(x, z).some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < 4);
    const runs = [];
    let run = [];
    for (let s = 0; s <= pat.path.length; s += 4) {
      const p = pat.path.at(s);
      if (isNear(p.x, p.z)) { if (run.length > 1) runs.push(run); run = []; } else run.push([p.x, p.z]);
    }
    if (run.length > 1) runs.push(run);
    for (const rn of runs) {
      for (const [x, z] of rn) drawn.insertBox(x - 2, z - 2, x + 2, z + 2, [x, z]);
      for (let k = 0; k < rn.length - 1; k += 60) {
        const piece = rn.slice(k, k + 61);
        const mid = piece[piece.length >> 1];
        const center = Math.hypot(mid[0], mid[1]) < 1100; // centre historique : voie pavee, sans catenaire (APS)
        const b = tracks.at(mid[0], mid[1]);
        b.ribbon(piece, 3.1, 0.175, center ? '#b9b1a3' : '#86a26c');
        b.ribbon(offsetPts(piece, -0.72), 0.1, 0.2, '#7a7d82');
        b.ribbon(offsetPts(piece, 0.72), 0.1, 0.2, '#7a7d82');
      }
      for (let k = 0; k < rn.length; k += 9) {
        const [x, z] = rn[k];
        if (Math.hypot(x, z) > 1100) {
          const n = rn[Math.min(rn.length - 1, k + 1)], p0 = rn[Math.max(0, k - 1)];
          polesAt.push([x, z, Math.atan2(n[0] - p0[0], n[1] - p0[1])]);
        }
      }
    }
    for (const st of pat.stops) {
      const key = `${pat.dir}:${st.raw}`;
      if (stationsDone.has(key)) continue;
      stationsDone.add(key);
      const a = pat.path.at(st.s);
      const rx = -a.tz, rz = a.tx;
      const b = tracks.at(a.x, a.z);
      const px = a.x + rx * 3.0, pz = a.z + rz * 3.0;
      // quai de 36 m qui suit la pente de la rue, bande d'eveil jaune cote voie
      const along = [];
      for (let k = -18; k <= 18.01; k += 3) { const q = pat.path.at(st.s + k); along.push([q.x, q.z]); }
      b.slab(offsetPts(along, 3.0), 2.6, 0.32, '#cfcbc3');
      b.ribbon(offsetPts(along, 2.05), 0.25, 0.335, '#e9d200');
      shelter(b, px + rx * 0.6 - a.tx * 5, pz + rz * 0.6 - a.tz * 5, a.tx, a.tz, rx, rz, tramColor, 0.32);
      if (!labelDone.has(st.raw)) { labelDone.add(st.raw); labels.push(label(st.name, px, pz, 3.9, 'T', net.tram.color)); }
    }
  }
  // Poteaux de catenaire (instancies) + fil
  if (polesAt.length) {
    const poleG = new THREE.CylinderGeometry(0.09, 0.12, 6.6, 6).translate(0, 3.3, 0);
    const armG = new THREE.BoxGeometry(3.6, 0.07, 0.07).translate(-1.6, 6.3, 0);
    const pm = new THREE.MeshLambertMaterial({ color: '#8b9096' });
    const poles = new THREE.InstancedMesh(poleG, pm, polesAt.length);
    const arms = new THREE.InstancedMesh(armG, pm, polesAt.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const wire = [];
    polesAt.forEach(([x, z, yaw], i) => {
      const rx = -Math.cos(yaw), rz = Math.sin(yaw);
      const px = x + rx * 2.4, pz = z + rz * 2.4;
      q.setFromAxisAngle(up, yaw + Math.PI); // bras du poteau tourne vers la voie
      m.compose(new THREE.Vector3(px, heightAt(px, pz) - 0.1, pz), q, one);
      poles.setMatrixAt(i, m);
      arms.setMatrixAt(i, m);
    });
    for (const pat of order.slice(0, 4)) {
      const pts = [];
      for (let s = 0; s <= pat.path.length; s += 25) {
        const p = pat.path.at(s);
        if (Math.hypot(p.x, p.z) > 1100) pts.push(new THREE.Vector3(p.x, pat.path.yAt(s) + 6.0, p.z));
        else if (pts.length) { if (pts.length > 1) wire.push(pts.splice(0)); else pts.length = 0; }
      }
      if (pts.length > 1) wire.push(pts);
    }
    scene.add(poles, arms);
    const wm = new THREE.LineBasicMaterial({ color: '#30343a' });
    for (const w of wire) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(w), wm));
  }

  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const shadows = quality === 'haute';
  for (const m of tracks.meshes(mat, { receiveShadow: shadows, castShadow: false })) scene.add(m);
  for (const m of furniture.meshes(mat, { receiveShadow: shadows, castShadow: shadows })) scene.add(m);
  for (const l of labels) scene.add(l);

  return {
    busRoutes, tramPatterns, labels, traffic: new TramTraffic(scene, tramPatterns, net.tram.color),
    setNight(n) { lampHeadMat.emissiveIntensity = n > 0.3 ? 2.2 * n : 0; },
  };
}

function shelter(b, x, z, tx, tz, rx, rz, color, y0 = 0.1) {
  // Abribus : toit, paroi du fond, 2 poteaux, banc, poteau d'arret avec drapeau couleur ligne.
  y0 += heightAt(x, z);
  const bx = x + rx * 0.7, bz = z + rz * 0.7; // paroi cote batiments
  b.box(x, y0 + 2.45, z, 4.2, 1.7, 0.12, tx, tz, '#e8e8e6');
  b.box(bx, y0, bz, 4.0, 0.06, 2.4, tx, tz, '#9fb3bf');
  b.box(x + tx * 2.0, y0, z + tz * 2.0, 0.08, 1.6, 2.45, tx, tz, '#4a4f55');
  b.box(x - tx * 2.0, y0, z - tz * 2.0, 0.08, 1.6, 2.45, tx, tz, '#4a4f55');
  b.box(bx - rx * 0.35, y0 + 0.45, bz - rz * 0.35, 2.2, 0.4, 0.06, tx, tz, '#6b4f3a');
  const sx = x - rx * 0.6 + tx * 3.0, sz = z - rz * 0.6 + tz * 3.0;
  b.box(sx, y0, sz, 0.08, 0.08, 2.8, tx, tz, '#5a5f66');
  b.box(sx, y0 + 2.3, sz, 0.06, 0.55, 0.55, tx, tz, color);
}

function bayMarking(b, path, s, side) {
  // Cadre jaune sur la chaussee : de 12 m avant le poteau a 2 m apres.
  const pts = [];
  for (let k = s - 12; k <= s + 2.01; k += 2) {
    const a = path.at(k);
    pts.push([a.x, a.z]);
  }
  for (const off of [-1.35, 1.35]) b.ribbon(offsetPts(pts, off), 0.18, 0.215, '#f2c200'); // au-dessus de la photo aerienne
  for (const k of [0, pts.length - 1]) {
    const a = path.at(k === 0 ? s - 12 : s + 2);
    const c = pts[k];
    b.ribbon([[c[0] + a.tz * 1.35, c[1] - a.tx * 1.35], [c[0] - a.tz * 1.35, c[1] + a.tx * 1.35]], 0.18, 0.215, '#f2c200');
  }
}

function label(text, x, z, y, badge, color) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(20,24,30,0.85)';
  g.fillRect(0, 8, 512, 80);
  g.fillStyle = color; g.fillRect(0, 8, 90, 80);
  g.fillStyle = '#fff'; g.font = 'bold 44px "Segoe UI", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(badge, 45, 50);
  g.textAlign = 'left'; g.font = '600 40px "Segoe UI", Arial';
  g.fillText(text.length > 20 ? text.slice(0, 19) + '…' : text, 108, 50);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false, fog: true }));
  sp.position.set(x, heightAt(x, z) + y, z);
  sp.scale.set(5.3, 1.0, 1);
  sp.userData.base = sp.scale.clone();
  return sp;
}

// Position d'un tram a l'instant T (secondes depuis minuit) d'apres ses horaires.
export function tramPosition(pat, times, T, dwell = 18) {
  const n = times.length;
  if (T < times[0][1] - 90 || T > times[n - 1][0] + 40) return null;
  if (T <= times[0][1]) return { s: pat.stops[0].s, v: 0, k: 0 };
  if (T >= times[n - 1][0]) return { s: pat.stops[n - 1].s, v: 0, k: n - 1 };
  let k = 0;
  while (k < n - 2 && T >= times[k + 1][0]) k++;
  const t0 = times[k][1], t1 = times[k + 1][0];
  const D = Math.max(1, t1 - t0);
  const dw = Math.min(dwell, D * 0.3);
  const s0 = pat.stops[k].s, s1 = pat.stops[k + 1].s;
  if (T < t0 + dw) return { s: s0, v: 0, k };
  const u = (T - t0 - dw) / (D - dw);
  const f = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI);
  const v = ((s1 - s0) / (D - dw)) * (1 - Math.cos(2 * Math.PI * u));
  return { s: s0 + (s1 - s0) * f, v, k };
}

class TramTraffic {
  constructor(scene, patterns, color) {
    this.scene = scene; this.patterns = patterns; this.color = color;
    this.pool = []; this.active = [];
    this.exclude = null; // trajet conduit par le joueur
  }
  update(T, camX, camZ) {
    let used = 0;
    this.active.length = 0;
    for (const pat of this.patterns) {
      for (const trip of pat.trips) {
        if (trip === this.exclude) continue;
        const pos = tramPosition(pat, trip.t, T);
        if (!pos) continue;
        const a = pat.path.at(pos.s);
        if (Math.abs(a.x - camX) > 1600 || Math.abs(a.z - camZ) > 1600) continue;
        if (used >= this.pool.length) {
          const t = makeTram(this.color);
          this.scene.add(t.group);
          this.pool.push(t);
        }
        const tram = this.pool[used++];
        tram.group.visible = true;
        placeTram(tram, pat.path, pos.s);
        this.active.push({ tram, pat, s: pos.s, v: pos.v, x: a.x, z: a.z, tx: a.tx, tz: a.tz });
      }
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].group.visible = false;
  }
}

export { TRAM };
