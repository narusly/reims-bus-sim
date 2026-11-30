// Reims Bus Simulator — point d'entree : chargement, menu, boucle de jeu.
import * as THREE from '../vendor/three.module.js';
import { buildCity } from './city.js';
import { buildNetwork } from './network.js';
import { BusVehicle, TramVehicle, busHitsTram, steerLimit } from './vehicles.js';
import { Mission, hm, delta, fmt } from './mission.js';
import { BUS } from './models.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Hud } from './hud.js';
import { GeoBuilder } from './builder.js';
import { offsetPts, clamp, lerp } from './geo.js';
import { buildMoulin, moulinClearings } from './landmarks.js';
import { buildPresidents, presidentsClearing } from './presidents.js';
import { buildSelfie } from './sosie.js';
import { OrthoGround, makeCorridor } from './ortho.js';
import { loadTerrain, TerrainGround, heightAt, surfaceAt, terrainInfo } from './terrain.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// --- Reglages (memorises dans le navigateur) ----------------------------------------------------
const DEFAULTS = { quality: 'normale', guide: true, volume: 8, music: 7, mode: 0, dir: 0 };
let settings = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem('rbs-settings') || '{}');
  if (saved.sound === false && saved.volume === undefined) saved.volume = 0; // ancien reglage Son Oui/Non
  delete saved.sound;
  Object.assign(settings, saved);
} catch (e) { /* stockage indisponible */ }
const save = () => { try { localStorage.setItem('rbs-settings', JSON.stringify(settings)); } catch (e) { /* */ } };
if (params.get('q')) settings.quality = params.get('q');
const LOADED_QUALITY = settings.quality;
const Q = { basse: { far: 520, ratio: 0.75 }, normale: { far: 850, ratio: 1 }, haute: { far: 1150, ratio: Math.min(devicePixelRatio, 1.5) } }[settings.quality] || { far: 850, ratio: 1 };

// --- Moteur ---------------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: settings.quality === 'haute', powerPreference: 'high-performance' });
renderer.setPixelRatio(Q.ratio); // resolution interne limitee : les puces integrees saturent vite
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = settings.quality === 'haute';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('view').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#b7cde0');
scene.fog = new THREE.Fog('#b7cde0', Q.far * 0.35, Q.far);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, Q.far + 50);
camera.position.set(150, 90, 150);

const hemi = new THREE.HemisphereLight('#dfe8f5', '#6b6a5e', 1.4);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff3df', 2.2);
sun.castShadow = renderer.shadowMap.enabled;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, near: 10, far: 600 });
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);
const headlight = new THREE.SpotLight('#fff2d6', 0, 90, 0.55, 0.6, 1.2);
scene.add(headlight, headlight.target);

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});

// Erreurs visibles a l'ecran (utile pour me les remonter)
const errors = [];
const DEBUG = params.has('debug');
const TAG = params.get('tag') ? `[${params.get('tag')}] ` : ''; // simulations en parallele : journal separable
const report = (kind, msg) => { if (DEBUG) fetch(`/__${kind}?${encodeURIComponent(TAG + msg)}`).catch(() => {}); };
const TEST = +(params.get('test') || 0); // pilote automatique accelere (verification)
const SIM = +(params.get('sim') || 0);   // simulation complete sans rendu, en secondes de jeu
const MOULIN = params.get('moulin') === '1618' ? '1618' : 'actuel'; // sculpture de 1997, ou restitution du moulin de 1618
const SHOT = DEBUG && params.get('shot') ? params.get('shot').split(',').map(Number) : null; // angle, distance, hauteur autour du moulin
const showErr = (m) => { errors.push(m); report('err', m); const e = $('errlog'); e.style.display = 'block'; e.textContent = errors.slice(-6).join('\n'); };
addEventListener('error', (e) => showErr(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
addEventListener('unhandledrejection', (e) => showErr(`${e.reason?.message || e.reason}`));

const input = new Input();
const audio = new Audio();
audio.setVolume(settings.volume);
audio.setMusicLevel(settings.music);
const volLabel = (v, off = 'Coupé') => (v === 0 ? off
  : `<span class="vol">${Array.from({ length: 10 }, (_, i) => `<i${i < v ? ' class="on"' : ''}></i>`).join('')}</span>${v * 10} %`);
const volumeRow = () => ({
  label: 'Volume',
  get value() { return volLabel(settings.volume); },
  change: (d) => { settings.volume = clamp(settings.volume + d, 0, 10); audio.setVolume(settings.volume); save(); },
});
// Musique de bord de la O1 (seulement si audio/musique/manifest.json existe)
const musicBtn = $('musicbtn');
const showMusicState = () => {
  const on = settings.music > 0;
  musicBtn.innerHTML = `${on ? '🔊' : '🔇'} Musique : <b>${on ? 'oui' : 'non'}</b> <kbd>M</kbd> <kbd>↓</kbd>`;
  musicBtn.classList.toggle('off', !on);
};
const setMusic = (v) => { if (v > 0) settings.musicLast = v; settings.music = v; audio.setMusicLevel(v); save(); showMusicState(); };
const toggleMusic = () => {
  setMusic(settings.music > 0 ? 0 : settings.musicLast || DEFAULTS.music);
  hud.toast(settings.music > 0 ? `♪ ${audio.musicTitle}` : 'Musique coupée', 'info', 'music', 2);
};
// bouton du HUD : jamais de focus (sinon Espace, qui ouvre les portes, le recliquerait)
musicBtn.addEventListener('mousedown', (e) => e.preventDefault());
musicBtn.addEventListener('click', () => { audio.unlock(); toggleMusic(); musicBtn.blur(); });
const musicRow = () => ({
  label: 'Musique (O1)',
  get value() { return volLabel(settings.music, 'Coupée'); },
  change: (d) => setMusic(clamp(settings.music + d, 0, 10)),
});
const hud = new Hud();
if (DEBUG) { const t = hud.toast.bind(hud); hud.toast = (text, kind, key, dur) => { if (!key || !hud.keyed.has(key)) report('toast', `${fmtT()} [${kind}] ${text}`); t(text, kind, key, dur); }; }
const fmtT = () => (game ? fmt(game.T) : '');
addEventListener('pointerdown', () => audio.unlock());
addEventListener('keydown', () => audio.unlock());

let city, network, cityInfo, moulin, presidents, ortho, terrain;
let state = 'loading';
let game = null;

// --- Eclairage selon l'heure (8 decembre, Reims) ---------------------------------------------------
const SKY_DAY = new THREE.Color('#b9cfe2'), SKY_NIGHT = new THREE.Color('#0b1322'), SKY_DUSK = new THREE.Color('#d9a283');
function sunAt(T) {
  const lat = (49.25 * Math.PI) / 180, decl = (-22.8 * Math.PI) / 180;
  const solar = T / 3600 - 1 + 4.03 / 15 + 7.5 / 60;
  const H = ((solar - 12) * 15 * Math.PI) / 180;
  const el = Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI;
  return { el, az };
}
function applyLighting(T, cx, cz) {
  const { el, az } = sunAt(T);
  const deg = (el * 180) / Math.PI;
  const day = clamp((deg + 5) / 11, 0, 1);
  const dusk = Math.max(0, 1 - Math.abs(deg - 1) / 6);
  const sky = SKY_NIGHT.clone().lerp(SKY_DAY, day).lerp(SKY_DUSK, dusk * 0.45);
  scene.background.copy(sky);
  scene.fog.color.copy(sky);
  hemi.intensity = lerp(0.55, 1.45, day);
  hemi.color.set(day > 0.3 ? '#dfe8f5' : '#5d74a8');
  sun.intensity = Math.max(0, Math.sin(el)) * 4.2 * day;
  sun.color.set(deg < 8 ? '#ffc58f' : '#fff3df');
  const ce = Math.max(0.12, Math.cos(el));
  const dir = new THREE.Vector3(Math.sin(az) * ce, Math.max(0.15, Math.sin(el)), -Math.cos(az) * ce).normalize();
  const gy = heightAt(cx, cz);
  sun.position.set(cx + dir.x * 300, gy + dir.y * 300, cz + dir.z * 300);
  sun.target.position.set(cx, gy, cz);
  const night = 1 - day;
  if (cityInfo) cityInfo.setNight(night * 0.95);
  if (network) network.setNight(night);
  if (moulin) moulin.setNight(night);
  headlight.intensity = night > 0.3 ? 140 * night : 0;
  return night;
}

// --- Chargement --------------------------------------------------------------------------------------
async function load() {
  const status = (t) => { $('loadmsg').textContent = t; };
  status('Chargement des données du réseau…');
  const optional = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [net, cityData, orthoIndex, orthoTrees] = await Promise.all([
    fetch('data/network.json').then((r) => r.json()),
    fetch('data/city.json').then((r) => r.json()),
    optional('data/ortho/index.json'),   // photo aerienne le long de la O1 (tools/build_ortho.py)
    optional('data/ortho/trees.json'),
    loadTerrain(),                       // relief LiDAR HD (tools/build_terrain.py) ; sans lui, ville plate
  ]);
  const corridor = orthoIndex ? makeCorridor(net) : null;
  status(`Construction de Reims : ${cityData.buildings.length.toLocaleString('fr-FR')} bâtiments…`);
  await new Promise((r) => setTimeout(r, 30));
  city = cityData;
  cityInfo = buildCity(cityData, scene, settings.quality, [...moulinClearings(net.origin, MOULIN), ...presidentsClearing(net)],
    { corridor, extraTrees: orthoTrees });
  if (terrainInfo.ok) terrain = new TerrainGround(scene, cityData, settings.quality);
  if (orthoIndex) ortho = new OrthoGround(scene, orthoIndex, corridor, renderer, settings.quality);
  status('Pose des voies du tram et des arrêts…');
  await new Promise((r) => setTimeout(r, 30));
  network = buildNetwork(net, scene, settings.quality, cityData);
  moulin = buildMoulin(scene, net.origin, cityInfo.collide, settings.quality === 'haute', MOULIN);
  presidents = buildPresidents(scene, network, audio);
  // le sosie de l'auteur fait un selfie devant le moulin (pose= : verifier les autres poses)
  buildSelfie(scene, moulin.mark, MOULIN === '1618' ? 1.6 : 1, (DEBUG && params.get('pose')) || 'selfie');
  presidents.forceTalk = DEBUG && params.has('bulles');
  hud.prerender(cityData, cityInfo.bounds, network, [moulin.mark]);
  $('loading').style.display = 'none';
  audio.loadAnnouncements(); // jingles Citura + voix enregistree si elle est presente en local (tools/cut_citura.py)
  if (!SIM && await audio.loadMusicManifest()) { // musique de bord de la O1, chargee en fond
    audio.loadMusic();
    for (const e of document.querySelectorAll('.mushelp')) e.hidden = false;
  }
  if (DEBUG) audio.onDebug = (m) => report('snd', `${fmtT()} ${m} (extraits charges : ${Object.keys(audio.ann?.buf || {}).length})`);
  audio.unlock(); // demarre tout de suite si le navigateur autorise la lecture automatique (jouer.bat)
  buildMenu();
  if (params.get('auto')) startFromParams();
  else showMenu();
  requestAnimationFrame(frame);
}

// --- Choix des services -----------------------------------------------------------------------------
const TERMINI = /^(NEUFCHATEL|GARE CHAMP\. TGV|HOPITAL DEBRE)$/;
function services(mode) {
  if (mode === 0) {
    return network.busRoutes.map((r) => ({
      label: `O1 → ${r.headsign}`, from: r.stops[0].name,
      deps: r.trips.map((t) => ({ route: r, trip: t, dep: t.t[0][1] })),
    }));
  }
  const groups = new Map();
  for (const p of network.tramPatterns) {
    const a = p.stops[0].raw, b = p.stops[p.stops.length - 1].raw;
    if (!TERMINI.test(a) || !TERMINI.test(b)) continue;
    const key = `${a}>${b}`;
    if (!groups.has(key)) groups.set(key, { label: `Tram → ${p.headsign}`, from: p.stops[0].name, deps: [] });
    for (const t of p.trips) groups.get(key).deps.push({ route: p, trip: t, dep: t.t[0][1] });
  }
  const out = [...groups.values()];
  for (const g of out) g.deps.sort((x, y) => x.dep - y.dep);
  return out.sort((x, y) => x.label.localeCompare(y.label));
}
function nowSec() { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); }
function defaultDep(deps, after = nowSec()) {
  const i = deps.findIndex((d) => d.dep >= after);
  return i < 0 ? 0 : i;
}

// --- Menus (souris, clavier ou manette) -------------------------------------------------------------
const menu = { rows: [], focus: 0, svc: [], depIdx: 0, el: null };
function buildMenu() {
  menu.svc = services(settings.mode);
  if (settings.dir >= menu.svc.length) settings.dir = 0;
  menu.depIdx = defaultDep(menu.svc[settings.dir].deps);
}
function menuRows() {
  const svc = menu.svc[settings.dir];
  const dep = svc.deps[menu.depIdx];
  return [
    { label: 'Véhicule', value: settings.mode === 0 ? 'Bus — ligne O1' : 'Tram — lignes A / B', change: (d) => { settings.mode = (settings.mode + 2 + d) % 2; settings.dir = 0; buildMenu(); } },
    { label: 'Direction', value: `${svc.label}  (départ ${svc.from})`, change: (d) => { settings.dir = (settings.dir + menu.svc.length + d) % menu.svc.length; menu.depIdx = defaultDep(menu.svc[settings.dir].deps); } },
    { label: 'Départ', value: `${hm(dep.dep)}  ·  ${menu.depIdx + 1}/${svc.deps.length}`, change: (d) => { menu.depIdx = (menu.depIdx + svc.deps.length + d) % svc.deps.length; } },
    { label: 'Graphismes', value: { basse: 'Basse (PC lent)', normale: 'Normale', haute: 'Haute (ombres)' }[settings.quality], change: (d) => { const l = ['basse', 'normale', 'haute']; settings.quality = l[(l.indexOf(settings.quality) + 3 + d) % 3]; } },
    { label: 'Guidage au sol', value: settings.guide ? 'Oui' : 'Non', change: () => { settings.guide = !settings.guide; } },
    volumeRow(),
    ...(audio.musicTitle ? [musicRow()] : []),
    { label: '', value: '▶  PRENDRE LE SERVICE', action: () => startService(menu.svc[settings.dir].deps[menu.depIdx]), big: true },
  ];
}
function renderRows(container, rows, focus) {
  container.innerHTML = '';
  rows.forEach((r, i) => {
    const d = document.createElement('div');
    d.className = `row${i === focus ? ' focus' : ''}${r.big ? ' big' : ''}`;
    if (r.label) {
      d.innerHTML = `<span class="lbl">${r.label}</span><span class="val"><b class="arr l">◀</b><span>${r.value}</span><b class="arr r">▶</b></span>`;
      d.querySelector('.arr.l').onclick = (e) => { e.stopPropagation(); r.change(-1); audio.ui(); refresh(); };
      d.querySelector('.arr.r').onclick = (e) => { e.stopPropagation(); r.change(1); audio.ui(); refresh(); };
      d.onclick = () => { r.change(1); audio.ui(); refresh(); };
    } else {
      d.innerHTML = `<span class="val">${r.value}</span>`;
      d.onclick = () => { audio.unlock(); r.action(); };
    }
    d.onmouseenter = () => { if (menu.focus !== i) { menu.focus = i; refresh(); } };
    container.appendChild(d);
  });
}
let refresh = () => {};
function showMenu() {
  state = 'menu';
  hud.show(false);
  $('pause').style.display = 'none';
  $('results').style.display = 'none';
  $('menu').style.display = 'flex';
  audio.music(false);
  refresh = () => { menu.rows = menuRows(); renderRows($('menurows'), menu.rows, menu.focus); };
  refresh();
}
let navCool = 0;
function navigate(rows, dt) {
  navCool -= dt;
  const st = input.state;
  let moved = false;
  if (input.was('down') || (st.menuY > 0 && navCool <= 0)) { menu.focus = (menu.focus + 1) % rows.length; moved = true; }
  if (input.was('up') || (st.menuY < 0 && navCool <= 0)) { menu.focus = (menu.focus + rows.length - 1) % rows.length; moved = true; }
  const r = rows[menu.focus];
  if (r?.change && (input.was('left') || (st.menuX < 0 && navCool <= 0))) { r.change(-1); moved = true; }
  if (r?.change && (input.was('right') || (st.menuX > 0 && navCool <= 0))) { r.change(1); moved = true; }
  if (moved) { navCool = 0.22; audio.ui(); refresh(); }
  if (Math.abs(st.menuY) < 0.1 && Math.abs(st.menuX) < 0.1) navCool = Math.min(navCool, 0);
  if (input.was('ok')) { audio.unlock(); if (r?.action) r.action(); else if (r?.change) { r.change(1); refresh(); } }
}

// --- Partie ---------------------------------------------------------------------------------------
function startFromParams() {
  settings.mode = params.get('auto') === 'tram' ? 1 : 0;
  settings.dir = +(params.get('dir') || 0);
  buildMenu();
  const svc = menu.svc[settings.dir];
  const t = params.get('t');
  let idx = menu.depIdx;
  if (t) { const [h, m] = t.split(':').map(Number); idx = defaultDep(svc.deps, h * 3600 + m * 60); }
  startService(svc.deps[idx]);
}

function startService(choice) {
  save();
  if (game) endGame();
  const { route, trip } = choice;
  if (settings.quality !== LOADED_QUALITY) {
    // le niveau de graphismes se choisit a la construction de la ville : on recharge
    sessionStorage.setItem('rbs-start', JSON.stringify({ mode: settings.mode, dir: settings.dir, dep: choice.dep }));
    location.reload();
    return;
  }
  const vehicle = route.mode === 'bus' ? new BusVehicle(scene, route, cityInfo.collide) : new TramVehicle(scene, route);
  vehicle.place(route.path, DEBUG && params.get('at') ? +params.get('at') : route.stops[0].s); // at= : captures le long de la ligne
  network.traffic.exclude = route.mode === 'tram' ? trip : null;
  const mission = new Mission({ route, trip, vehicle, audio, hud, scene, seed: trip.t[0][1] });
  const T = trip.t[0][1] - 75;
  game = { route, trip, vehicle, mission, T, cam: +(params.get('cam') || 0), camPos: null, guide: null, beacon: null, endShown: false, paused: false, look: 0 };
  if (route.mode === 'bus') game.guide = buildGuide(route);
  game.beacon = makeBeacon(route.color);
  scene.add(game.beacon);
  if (game.guide) { scene.add(game.guide); game.guide.visible = settings.guide; }
  $('menu').style.display = 'none';
  $('results').style.display = 'none';
  $('pause').style.display = 'none';
  $('linebadge').textContent = route.line === 'TRAM' ? 'TRAM' : route.line;
  $('linebadge').style.background = route.color;
  $('headsign').textContent = route.headsign;
  hud.show(!(DEBUG && params.has('nohud'))); // nohud=1 : captures sans tableau de bord
  state = 'drive';
  const st0 = mission.stops[0];
  hud.toast(`Service ${route.line === 'TRAM' ? 'tram' : 'O1'} vers ${route.headsign}, départ de ${st0.name} à ${hm(st0.dep)}`, 'stop', null, 7);
  hud.toast(route.mode === 'bus' ? 'Ouvre les portes (✕ / Espace) pour faire monter les voyageurs' : 'Ouvre les portes (✕ / Espace) au quai', 'info', null, 7);
  if (!audio.ready) hud.toast('Clique une fois dans la fenêtre pour activer le son', 'warn', null, 8);
  const music = route.mode === 'bus' && !SIM && !!audio.musicTitle;
  audio.music(music); // la musique continue si on enchaine un autre service O1
  musicBtn.hidden = !music;
  showMusicState();
  if (music && settings.music > 0) hud.toast(`♪ ${audio.musicTitle} · bouton Musique en bas à droite, ou M (↓ manette)`, 'info', 'music', 6);
  if (SIM) setTimeout(runSim, 0);
  if (DEBUG) report('stops', mission.stops.map((st) => `${st.name}=${Math.round(st.s)}/${st.waiting}`).join(' ') + ` long=${Math.round(route.path.length)}`);
}

function endGame() {
  if (!game) return;
  game.vehicle.remove(scene);
  game.mission.dispose();
  if (game.guide) scene.remove(game.guide);
  if (game.beacon) scene.remove(game.beacon);
  audio.horn(false);
  game = null;
}

// Fleches au sol le long de l'itineraire (voie de droite).
let chevronTex = null;
function buildGuide(route) {
  if (!chevronTex) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 64, 64);
    g.strokeStyle = '#fff'; g.lineWidth = 9; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(12, 22); g.lineTo(32, 44); g.lineTo(52, 22); g.stroke();
    chevronTex = new THREE.CanvasTexture(c);
    chevronTex.wrapT = THREE.RepeatWrapping;
  }
  const b = new GeoBuilder();
  const s0 = route.stops[0].s - 5;
  const pts = route.path.pts.filter((_, i) => route.path.cum[i] >= s0);
  b.ribbon(pts, 1.1, 0.23, '#ffffff', 2.2);
  const mesh = new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial({
    map: chevronTex, color: route.color, transparent: true, opacity: 0.55, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  }));
  mesh.renderOrder = 2;
  return mesh;
}

function makeBeacon(color) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.12, 6, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 }));
  ring.rotation.x = Math.PI / 2;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 12, 8, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false }));
  beam.position.y = 6;
  g.add(ring, beam);
  g.userData.ring = ring;
  return g;
}

function placeBeacon(t) {
  const m = game.mission, st = m.nextStop, b = game.beacon;
  if (!st || m.service || m.finished) { b.visible = false; return; }
  b.visible = true;
  if (game.route.mode === 'bus') b.position.set(st.bay.x, surfaceAt(st.bay.x, st.bay.z) + 0.3, st.bay.z);
  else { const a = game.route.path.at(st.s); b.position.set(a.x, game.route.path.yAt(st.s) + 0.5, a.z); }
  const k = 1 + Math.sin(t * 4) * 0.12;
  b.userData.ring.scale.set(k, k, k);
}

// --- Camera ---------------------------------------------------------------------------------------
const CAMS = ['Poursuite', 'Cabine', 'Vue haute'];
const tmpV = new THREE.Vector3();
function updateCamera(dt) {
  const v = game.vehicle, pose = v.pose();
  const st = input.state;
  game.look = lerp(game.look, st.lookX, 1 - Math.exp(-dt * 8));
  const isTram = v.mode === 'tram';
  if (isTram) v.model.modules[0].visible = game.cam !== 1;
  else { v.model.glass.visible = game.cam !== 1; v.model.dest.visible = game.cam !== 1; }
  if (game.cam === 1) {
    const yaw = pose.yaw - game.look * 1.6;
    const [dx, dy, dz] = pose.driver;
    camera.position.set(dx, dy, dz);
    camera.lookAt(dx + Math.sin(yaw) * 20, dy - 1.2 - st.lookY * 6 + Math.tan(pose.pitch || 0) * 20, dz + Math.cos(yaw) * 20);
    camera.fov = 70;
  } else {
    const back = game.cam === 0 ? (isTram ? 24 : 15) : 26;
    const up = game.cam === 0 ? (isTram ? 8 : 6.2) : 58;
    const yaw = pose.yaw + game.look * Math.PI;
    const target = tmpV.set(pose.x - Math.sin(yaw) * back, pose.y + up, pose.z - Math.cos(yaw) * back);
    if (!game.camPos) game.camPos = target.clone();
    game.camPos.lerp(target, 1 - Math.exp(-dt * (game.cam === 0 ? 4 : 3)));
    camera.position.copy(game.camPos);
    camera.lookAt(pose.x + pose.fx * 5, pose.y + (game.cam === 0 ? 1.8 : 0), pose.z + pose.fz * 5);
    camera.fov = 62;
  }
  if (SHOT && moulin) { // vue fixe sur le moulin pour les captures de verification
    const [a, d, h, ty = 8, cx = moulin.x, cz = moulin.z] = SHOT, r = (a * Math.PI) / 180; // centre par defaut : le moulin
    const gy = heightAt(cx, cz);
    camera.position.set(cx + Math.cos(r) * d, gy + h, cz + Math.sin(r) * d);
    camera.lookAt(cx, gy + ty, cz);
    camera.fov = 55;
  }
  camera.updateProjectionMatrix();
  headlight.position.set(pose.driver[0] + pose.fx * 1.6, pose.y + 1.0, pose.driver[2] + pose.fz * 1.6);
  headlight.target.position.set(pose.driver[0] + pose.fx * 25, pose.y + Math.tan(pose.pitch || 0) * 25 - 0.2, pose.driver[2] + pose.fz * 25);
}

// --- Boucle -----------------------------------------------------------------------------------------
let last = performance.now(), lightT = 0, menuT = 0, gongCool = 0;
let fpsAcc = 0, fpsN = 0, musDbg = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000;
  const dt = Math.min(0.05, raw);
  last = now;
  fpsAcc += raw; fpsN++;
  if (fpsAcc > 1) { $('fps').textContent = `${Math.round(fpsN / fpsAcc)} i/s`; fpsAcc = 0; fpsN = 0; }
  input.update(dt);
  if (state === 'menu') {
    navigate(menu.rows, dt);
    const ps = $('padstate');
    if (input.pad && !ps.dataset.ok) {
      ps.dataset.ok = '1';
      ps.className = 'pad ok';
      ps.textContent = `Manette détectée : ${input.padName.replace(/\s*\(.*$/, '').slice(0, 50)}${input.mapping === 'standard' ? '' : ' (mode compatibilité)'}`;
    }
    const snd = $('sndstate'), blocked = !audio.ready && settings.volume > 0;
    if (snd.hidden === blocked) snd.hidden = !blocked;
    menuT += dt;
    const T = nowSec();
    const a = menuT * 0.05;
    camera.position.set(Math.cos(a) * 190, 85, Math.sin(a) * 190 - 20);
    camera.lookAt(0, 20, -20);
    network.traffic.update(T, 0, 0);
    if (lightT <= 0) { applyLighting(T, 0, 0); lightT = 1; } lightT -= dt;
  } else if (state === 'pause' || state === 'results') {
    if (state === 'pause' && (input.was('pause') || input.was('back'))) { $('pause').style.display = 'none'; state = 'drive'; }
    else navigate(menu.rows, dt);
    audio.engine(0, 0, game?.vehicle.mode || 'bus', true);
  } else if (state === 'drive') {
    if (SIM) { /* la simulation tourne a part (runSim) */ }
    else if (TEST) { for (let k = 0; k < TEST && state === 'drive'; k++) drive(0.05, k < TEST - 1); }
    else drive(dt);
  }
  audio.musicTick(dt, state === 'pause');
  if (DEBUG && audio.mus && (musDbg += raw) > 3) {
    musDbg = 0;
    report('mus', `${state} t=${audio.musicTime.toFixed(1)} gain=${(audio.mus.gain?.gain.value ?? -1).toFixed(2)} charge=${!!audio.mus.el} ctx=${audio.ctx?.state}`);
  }
  if (moulin) moulin.update(dt);
  if (terrain) terrain.update(dt, camera.position.x, camera.position.z);
  if (ortho) ortho.update(dt, camera.position.x, camera.position.z);
  if (cityInfo) cityInfo.ground.position.set(Math.round(camera.position.x / 100) * 100, cityInfo.groundY, Math.round(camera.position.z / 100) * 100);
  renderer.render(scene, camera);
}

function drive(dt, light = false) {
  const g = game, v = g.vehicle, m = g.mission;
  if (TEST || SIM) autopilot(g);
  if (input.was('pause')) { openPause(); return; }
  if (input.was('camera')) { g.cam = (g.cam + 1) % CAMS.length; g.camPos = null; hud.toast(`Caméra : ${CAMS[g.cam]}`, 'info', 'cam', 1.5); }
  if (input.was('guide') && g.guide) { settings.guide = !settings.guide; g.guide.visible = settings.guide; save(); }
  if (input.was('music') && v.mode === 'bus' && audio.musicTitle) toggleMusic();
  if (input.was('reverse')) {
    if (Math.abs(v.v) < 0.4) { v.gear = -v.gear; audio.ding(); hud.toast(v.gear < 0 ? 'Marche arrière' : 'Marche avant', 'info', 'gear', 1.5); }
    else hud.toast('Arrêtez-vous pour changer de sens de marche', 'warn', 'gear', 2);
  }
  if (input.was('blinkL')) v.toggleBlink(-1);
  if (input.was('blinkR')) v.toggleBlink(1);
  if (input.was('reset')) resetOnRoute();
  audio.horn(input.held('horn') && v.mode === 'bus');
  if (input.was('horn') && v.mode === 'tram') audio.tramGong();
  const trk0 = v.track();
  if (input.was('doors')) m.doors(g.T, trk0);

  const ev = v.update(dt, input.state, { frozen: m.finished });
  if (ev.doorLock) hud.toast('Portes ouvertes : fermez-les pour repartir', 'warn', 'doorlock', 2);
  if (ev.crash) {
    audio.crash(); input.rumble(1, 1, 300);
    if (ev.crash > 1.5) { m.stats.crashes++; m.penalty(ev.crash > 5 ? 10 : 5, 'Accrochage avec un bâtiment', 'crash', 2, g.T); }
    report('crash', `${fmt(g.T)} x=${v.x.toFixed(1)} z=${v.z.toFixed(1)} yaw=${v.yaw.toFixed(2)} s=${v.track().s.toFixed(0)} v=${ev.crash.toFixed(1)}`);
  }
  g.T += dt;
  const pose = v.pose();
  network.traffic.update(g.T, pose.x, pose.z);

  // Trams : collision et gong d'avertissement
  gongCool -= dt;
  if (v.mode === 'bus') {
    for (const t of network.traffic.active) {
      const d = Math.hypot(t.x - v.x, t.z - v.z);
      if (d < 60 && busHitsTram(v, t.tram)) {
        if (m.penalty(15, 'Collision avec un tram !', 'tramhit', 4, g.T)) { audio.crash(); input.rumble(1, 1, 600); m.stats.crashes++; }
        v.v *= 0.3;
      } else if (d < 45 && t.v > 2 && gongCool <= 0) {
        const ahead = (v.x - t.x) * t.tx + (v.z - t.z) * t.tz;
        const lateral = Math.abs((v.x - t.x) * -t.tz + (v.z - t.z) * t.tx);
        if (ahead > 0 && lateral < 5) { audio.tramGong(); gongCool = 6; }
      }
    }
  }

  const trk = v.track();
  m.update(dt, g.T, trk);
  if (light) return;
  placeBeacon(performance.now() / 1000);
  presidents.update(dt, pose, v.v, camera);
  if (!g.moulinSeen && Math.hypot(pose.x - moulin.x, pose.z - moulin.z) < 130) {
    g.moulinSeen = true;
    hud.toast(moulin.toast, 'info', 'moulin', 7);
  }

  lightT -= dt;
  if (lightT <= 0) { applyLighting(g.T, pose.x, pose.z); lightT = 0.5; }
  updateCamera(dt);
  hud.update(dt, { T: g.T, vehicle: v, mission: m, route: g.route, trk, traffic: network.traffic, audioReady: audio.ready || settings.volume === 0, guide: settings.guide });
  audio.engine(v.v, v.throttle, v.mode, false);
  for (const l of network.labels) {
    const d = Math.hypot(l.position.x - camera.position.x, l.position.z - camera.position.z);
    l.visible = d < 160;
  }

  if (DEBUG) {
    g.nf = (g.nf || 0) + 1;
    if (g.nf === 8) { // statistiques de l'image precedente
      const i = renderer.info;
      report('info', JSON.stringify({ tris: i.render.triangles, calls: i.render.calls, geo: i.memory.geometries, tex: i.memory.textures }));
    }
    g.dbgT = (g.dbgT || 0) + dt;
    if (g.dbgT > (TEST ? 10 : 2)) {
      g.dbgT = 0;
      report('st', JSON.stringify({ x: Math.round(v.x), z: Math.round(v.z), y: Math.round(pose.y * 10) / 10, T: Math.round(g.T), kmh: Math.round(v.v * 36) / 10, s: Math.round(trk.s), dist: Math.round(trk.dist), next: m.next, nextName: m.nextStop?.name, nextS: Math.round(m.nextStop?.s || 0), onboard: m.onboard, people: m.people.length, sosies: m.people.filter((p) => p.mesh.userData.sosie).length, score: m.score, doors: v.doorsOpen, trams: network.traffic.active.length, snd: audio.ctx?.state, mus: Math.round(audio.musicTime * 10) / 10, musGain: Math.round((audio.mus?.gain?.gain.value ?? -1) * 100) / 100, fps: Math.round(1 / Math.max(dt, 1e-3)) }));
    }
  }
  if (m.finished && !g.endShown) {
    g.endT = (g.endT || 0) + dt;
    if (g.endT > 4) { g.endShown = true; showResults(); }
  }
}

// Pilote automatique de test : suit la ligne, s'arrete, ouvre/ferme les portes a l'heure.
function autopilot(g) {
  const v = g.vehicle, m = g.mission, path = g.route.path, st = input.state;
  const trk = v.track();
  st.lookX = st.lookY = 0;
  const turnAt = (s) => { const a = path.at(s - 8), b = path.at(s + 8); return Math.acos(clamp(a.tx * b.tx + a.tz * b.tz, -1, 1)); };
  if (v.mode === 'bus') {
    const sharp = Math.max(turnAt(trk.s + 4), turnAt(trk.s + 12));
    const lane = 0;
    const look = 5 + Math.abs(v.v) * 0.7;
    const p = path.at(trk.s + look);
    const [lx, lz] = v.toLocal(p.x - p.tz * lane, p.z + p.tx * lane);
    const k = (2 * lx) / Math.max(1, lx * lx + lz * lz);
    const delta = Math.atan(k * BUS.wheelbase);
    st.steer = clamp(-delta / steerLimit(Math.abs(v.v)), -1, 1);
  }
  const s0 = m.nextStop;
  let vt = 12.5;
  for (let d = 0; d <= 60; d += 10) {
    const t = turnAt(trk.s + d);
    const allow = t > 1.0 ? 2.8 : t > 0.6 ? 4 : t > 0.3 ? 7 : 12.5;
    vt = Math.min(vt, Math.sqrt(allow * allow + 2 * 1.3 * Math.max(0, d - 4)));
  }
  vt = Math.min(vt, m.limitAt(trk) / 3.6 - 0.6);
  if (s0 && !m.service && !m.finished) {
    const need = s0.waiting > 0 || s0.requested || s0 === m.stops[m.stops.length - 1];
    const d = s0.s - trk.s;
    if (need) vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * (v.mode === 'bus' ? 1.0 : 0.7) * (d - 0.3))));
    if (need && d < 1.2 && m.zone(s0, trk) && Math.abs(v.v) < 0.15 && !v.doorsOpen) { report('ap', `${fmt(g.T)} ouvre portes a ${s0.name} d=${d.toFixed(1)} dist=${trk.dist.toFixed(1)}`); m.doors(g.T, trk); }
  }
  if (m.service && v.doorsOpen) {
    vt = 0;
    const sv = m.service;
    const done = sv.boarded >= sv.st.waiting && sv.alighted >= sv.st.alight;
    if (done && !sv.last && g.T >= sv.st.dep - 5) m.doors(g.T, trk);
  }
  if (!m.service && v.doorsOpen) m.doors(g.T, trk);
  g.apT = (g.apT || 0) + 0.05;
  if (g.apT > 60) { g.apT = 0; report('ap', `${fmt(g.T)} next=${s0?.name} s=${trk.s.toFixed(0)} stopS=${s0?.s.toFixed(0)} v=${v.v.toFixed(2)} vt=${vt.toFixed(1)} thr=${v.throttle.toFixed(2)} brk=${v.brake.toFixed(2)} doors=${v.doorsOpen} svc=${!!m.service}`); }
  const err = vt - v.v;
  st.throttle = clamp(err * 0.5, 0, 0.9);
  st.brake = clamp(-err * 0.5, 0, v.mode === 'bus' ? 0.6 : 0.9);
  if (vt === 0) { st.throttle = 0; st.brake = Math.abs(v.v) > 0.5 ? 0.6 : 1; }
}

function runSim() {
  if (!game) return;
  if (game.simStart === undefined) game.simStart = game.T;
  for (let k = 0; k < 400 && state === 'drive'; k++) drive(0.05, true);
  if (state === 'drive' && game.T - game.simStart < SIM) { setTimeout(runSim, 0); return; }
  const m = game.mission;
  if (m.finished) { game.endShown = true; showResults(); }
  report('done', JSON.stringify({ T: fmt(game.T), state, next: m.next, finished: m.finished, score: m.score, ...m.result() }));
  if (state === 'drive') drive(0.05);
}

function resetOnRoute() {
  const g = game, m = g.mission;
  const ref = m.nextStop ? m.nextStop.s - 40 : g.route.path.length - 60;
  const prev = m.stops[Math.max(0, m.next - 1)];
  const s = Math.max(prev ? prev.s + 10 : 0, ref);
  if (g.vehicle.mode === 'bus') g.vehicle.place(g.route.path, s);
  else g.vehicle.place(g.route.path, s);
  g.vehicle.setDoors(false);
  g.camPos = null;
  m.penalty(5, 'Remise sur l\'itinéraire par la régulation');
}

function openPause() {
  state = 'pause';
  audio.horn(false);
  $('pause').style.display = 'flex';
  menu.focus = 0;
  const rows = [
    { label: '', value: 'Reprendre', action: () => { $('pause').style.display = 'none'; state = 'drive'; } },
    { label: '', value: 'Revenir sur l\'itinéraire (−5)', action: () => { $('pause').style.display = 'none'; state = 'drive'; resetOnRoute(); } },
    { label: '', value: 'Recommencer ce service', action: () => { const c = { route: game.route, trip: game.trip }; startService(c); } },
    volumeRow(),
    ...(game.route.mode === 'bus' && audio.musicTitle ? [musicRow()] : []),
    { label: '', value: 'Menu principal', action: () => { endGame(); buildMenu(); menu.focus = 0; showMenu(); } },
  ];
  refresh = () => { menu.rows = rows; renderRows($('pauserows'), rows, menu.focus); };
  refresh();
}

function showResults() {
  state = 'results';
  const res = game.mission.result();
  const s = res.stats;
  $('results').style.display = 'flex';
  $('note').textContent = `${String(res.note).replace('.', ',')} / 20`;
  $('notemsg').textContent = res.msg;
  const arr = res.arrivalDelay;
  $('stats').innerHTML = `
    <div><b>${s.served}</b> arrêts desservis</div>
    <div><b>${s.passengers}</b> voyageurs transportés</div>
    <div><b>${s.onTime}</b> départs à l'heure · <b>${s.late}</b> en retard · <b>${s.early}</b> en avance</div>
    <div><b>${s.missed}</b> arrêts manqués · <b>${s.crashes}</b> accrochages</div>
    <div><b>${s.harsh}</b> freinages brusques · <b>${s.speeding}</b> excès de vitesse</div>
    <div>Arrivée au terminus : <b>${arr === undefined ? '—' : delta(arr)}</b></div>`;
  $('penalties').innerHTML = res.log.length ? res.log.slice(-12).map((l) => `<li>−${l.pts} · ${l.msg}</li>`).join('') : '<li>Aucune pénalité. Chapeau.</li>';
  menu.focus = 0;
  const g = game;
  const rows = [
    { label: '', value: 'Enchaîner le service retour', action: () => {
      // comme un vrai chauffeur : on enchaine le service retour au depart du terminus
      const svc = services(g.route.mode === 'bus' ? 0 : 1);
      const flat = svc.flatMap((x) => x.deps).sort((a, b) => a.dep - b.dep);
      const term = g.route.stops[g.route.stops.length - 1].raw;
      const nxt = flat.find((d) => d.route.stops[0].raw === term && d.dep >= g.T + 120)
        || flat.find((d) => d.dep > g.trip.t[0][1]) || flat[0];
      startService(nxt);
    } },
    { label: '', value: 'Menu principal', action: () => { endGame(); buildMenu(); showMenu(); } },
  ];
  refresh = () => { menu.rows = rows; renderRows($('resultrows'), rows, menu.focus); };
  refresh();
}

// Relance apres changement de graphismes
try {
  const pending = JSON.parse(sessionStorage.getItem('rbs-start') || 'null');
  if (pending) {
    sessionStorage.removeItem('rbs-start');
    window.__pendingStart = pending;
  }
} catch (e) { /* */ }

load().then(() => {
  const p = window.__pendingStart;
  if (p && state === 'menu') {
    settings.mode = p.mode; settings.dir = p.dir; buildMenu();
    const svc = menu.svc[settings.dir];
    const i = svc.deps.findIndex((d) => d.dep === p.dep);
    if (i >= 0) startService(svc.deps[i]);
  }
}).catch((e) => showErr(`Chargement impossible : ${e.message}. Lance le jeu avec « jouer.bat » (serveur local).`));

window.__game = () => ({ state, game, errors });
