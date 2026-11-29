// PNJ decoratifs au terminus Moulin de la Housse : des « futurs presidents » en costume, perdus loin du
// centre-ville. Personnages generiques (aucune personnalite reelle). Ils errent sur la pelouse derriere
// l'abribus, cherchent leur chemin (plan, telephone) et le disent, en bulle et a voix haute.
import * as THREE from '../vendor/three.module.js';
import { mergeBoxes } from './models.js';
import { rng } from './geo.js';
import { heightAt } from './terrain.js';

const LINE = { m: 'Je suis perdu dans la banlieue', f: 'Je suis perdue dans la banlieue' };
const SUITS = ['#1f2a44', '#2b2f36', '#22304f', '#33363d', '#1c2333'];
const SKIN = ['#f1c9a5', '#d8a27c', '#a86f4c', '#6e452c', '#f5d6bb'];
const HAIR = ['#2a211b', '#4a3526', '#141414', '#8a6a45', '#b9b4ac'];
const TRICOLORE = ['#1f3f99', '#f4f4f2', '#d22630'];
const CAST = [
  { f: false, prop: 'mallette', tie: '#b3202a', sash: true, pitch: 0.85 },
  { f: true, prop: 'plan', pitch: 1.35 },
  { f: false, prop: 'telephone', tie: '#2a5db0', pitch: 1.0 },
  { f: true, prop: 'mallette', pitch: 1.2 },
  { f: false, prop: 'plan', tie: '#7a1d2e', pitch: 0.7 },
];
const vc = new THREE.MeshLambertMaterial({ vertexColors: true });

// Membre accroche a une articulation (epaule, hanche) : le groupe pivote, les boites pendent dessous.
function limb(x, y, boxes) {
  const g = new THREE.Group();
  g.position.set(x, y, 0);
  g.add(new THREE.Mesh(mergeBoxes(boxes), vc));
  return g;
}

function bubbleTexture(text) {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 150;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.strokeStyle = '#1b1b1b'; g.lineWidth = 6;
  g.beginPath();
  g.roundRect(8, 8, 624, 104, 30);
  g.moveTo(300, 110); g.lineTo(320, 144); g.lineTo(345, 110);
  g.fill(); g.stroke();
  g.fillStyle = '#ffffff'; g.fillRect(303, 104, 40, 10); // efface le trait sous la pointe
  g.fillStyle = '#111111'; g.font = 'bold 42px "Segoe UI", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 320, 62);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makePresident(c, r, bubbleTex) {
  const suit = SUITS[Math.floor(r() * SUITS.length)], skin = SKIN[Math.floor(r() * SKIN.length)];
  const hair = HAIR[Math.floor(r() * HAIR.length)];
  const g = new THREE.Group();

  const body = [
    { w: 0.44, h: 0.62, d: 0.26, y: 1.25, c: suit },                                      // veste
    { w: 0.42, h: 0.14, d: 0.25, y: 0.93, c: suit },                                      // bassin
    { w: c.f ? 0.19 : 0.14, h: 0.3, d: 0.01, y: 1.41, z: 0.131, c: '#f4f4f2' },           // chemise
    { w: 0.12, h: 0.1, d: 0.12, y: 1.6, c: skin },                                        // cou
  ];
  if (c.tie) body.push({ w: 0.055, h: 0.3, d: 0.012, y: 1.36, z: 0.138, c: c.tie });
  TRICOLORE.forEach((col, k) => body.push({ w: 0.02, h: 0.035, d: 0.01, x: 0.1 + k * 0.02, y: 1.46, z: 0.136, c: col })); // pin's
  if (c.sash) { // echarpe tricolore en bandouliere, de l'epaule droite a la hanche gauche
    const a = -0.75;
    TRICOLORE.forEach((col, k) => {
      const o = (k - 1) * 0.05;
      body.push({ w: 0.68, h: 0.05, d: 0.28, rz: a, x: -Math.sin(a) * o, y: 1.24 + Math.cos(a) * o, c: col });
    });
  }
  g.add(new THREE.Mesh(mergeBoxes(body), vc));

  // tete (pivote pour regarder autour)
  const head = new THREE.Group();
  head.position.y = 1.64;
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.135, 10, 8).translate(0, 0.14, 0), new THREE.MeshLambertMaterial({ color: skin }));
  const hairBoxes = c.f
    ? [{ w: 0.29, h: 0.1, d: 0.29, y: 0.25, c: hair }, { w: 0.3, h: 0.28, d: 0.13, y: 0.1, z: -0.09, c: hair },
      { w: 0.05, h: 0.24, d: 0.2, x: 0.135, y: 0.12, c: hair }, { w: 0.05, h: 0.24, d: 0.2, x: -0.135, y: 0.12, c: hair }]
    : [{ w: 0.27, h: 0.08, d: 0.28, y: 0.255, z: -0.005, c: hair }, { w: 0.27, h: 0.14, d: 0.06, y: 0.17, z: -0.115, c: hair }];
  head.add(face, new THREE.Mesh(mergeBoxes(hairBoxes), vc));
  g.add(head);

  // jambes et bras articules
  const shoe = c.f ? '#4a1820' : '#111111';
  const leg = (x) => limb(x, 0.88, [{ w: 0.15, h: 0.84, d: 0.17, y: -0.42, c: suit }, { w: 0.15, h: 0.07, d: 0.27, y: -0.85, z: 0.05, c: shoe }]);
  const legL = leg(0.1), legR = leg(-0.1);
  const armBoxes = [{ w: 0.12, h: 0.58, d: 0.14, y: -0.29, c: suit }, { w: 0.09, h: 0.1, d: 0.1, y: -0.63, c: skin }];
  const armL = limb(0.285, 1.52, armBoxes);
  const armR = limb(-0.285, 1.52, c.prop === 'mallette'
    ? [...armBoxes, { w: 0.4, h: 0.3, d: 0.09, y: -0.84, c: '#2a1f17' }, { w: 0.12, h: 0.04, d: 0.03, y: -0.67, c: '#2a1f17' }]
    : c.prop === 'telephone' ? [...armBoxes, { w: 0.075, h: 0.15, d: 0.012, y: -0.69, z: -0.06, c: '#15181d' }] : armBoxes);
  g.add(legL, legR, armL, armR);

  if (c.prop === 'plan') { // plan deplie tenu a deux mains, incline vers le visage
    armL.rotation.set(-1.2, 0, -0.25); armR.rotation.set(-1.2, 0, 0.25);
    const map = [
      { w: 0.62, h: 0.44, d: 0.012, c: '#efe6cf' },
      { w: 0.5, h: 0.03, d: 0.004, y: 0.05, z: -0.008, c: '#d9534f' },
      { w: 0.03, h: 0.38, d: 0.004, x: 0.12, z: -0.008, c: '#e8b13a' },
      { w: 0.35, h: 0.02, d: 0.004, x: -0.08, y: -0.11, z: -0.008, rz: 0.4, c: '#6aa36f' },
    ];
    const m = new THREE.Mesh(mergeBoxes(map), vc);
    m.position.set(0, 1.34, 0.6);
    m.rotation.x = 0.9;
    g.add(m);
  } else if (c.prop === 'telephone') { // regarde le GPS de son telephone
    armR.rotation.set(-1.7, 0, 0.3);
    head.rotation.x = 0.25;
  }

  const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: bubbleTex, transparent: true }));
  bubble.scale.set(3.2, 0.75, 1);
  bubble.position.y = 2.45;
  bubble.visible = false;
  g.add(bubble);

  const s = 0.97 + r() * 0.08;
  g.scale.set(s, s, s);
  return { group: g, head, legL, legR, armL, armR, bubble };
}

// Pelouse a degager des arbres semes au hasard (appele avant la construction de la ville).
export function presidentsClearing(net) {
  const d = net.o1.dirs.find((dd) => /MOULIN/.test(dd.stops[0].name));
  return d ? [{ x: d.stops[0].x, z: d.stops[0].z, r: 16 }] : [];
}

export function buildPresidents(scene, network, audio) {
  // Terminus cote nord (depart vers Danemark) : on se place sur la pelouse derriere l'abribus.
  const route = network.busRoutes.find((rt) => /MOULIN/.test(rt.stops[0].raw)) || network.busRoutes[0];
  const st = route.stops.find((s) => /MOULIN/.test(s.raw)) || route.stops[0];
  const a = route.path.at(st.s);
  const fx = a.tx, fz = a.tz, rx = -a.tz, rz = a.tx; // avant du bus, droite (cote trottoir)
  const sh = st.shelter || { x: a.x, z: a.z };
  const ax = sh.x + rx * 6.5 + fx * 2, az = sh.z + rz * 6.5 + fz * 2;
  const r = rng(1997);
  const tex = { m: bubbleTexture(LINE.m), f: bubbleTexture(LINE.f) };
  const spot = () => { const u = r() * 2 - 1, v = r() * 2 - 1; return [ax + rx * u * 3 + fx * v * 5, az + rz * u * 3 + fz * v * 5]; };

  const npcs = CAST.map((c, i) => {
    const p = makePresident(c, r, c.f ? tex.f : tex.m);
    const [x, z] = spot();
    p.group.position.set(x, heightAt(x, z) + 0.05, z);
    p.yaw = r() * Math.PI * 2;
    p.group.rotation.y = p.yaw;
    scene.add(p.group);
    return Object.assign(p, {
      c, x, z, state: 'idle', t: 1 + r() * 3, target: null, aim: p.yaw, phase: 0,
      talk: 0, bubbleCool: 2 + i * 2.5 + r() * 3, look: r() * 6,
      walks: c.prop === 'mallette', // les autres restent plantes, le nez dans leur plan ou leur telephone
    });
  });

  let voiceCool = 2, last = -1;
  const wrap = (d) => Math.atan2(Math.sin(d), Math.cos(d));

  return {
    x: ax, z: az,
    update(dt, pose, speed, camera) {
      const near = Math.hypot(camera.position.x - ax, camera.position.z - az) < 90;
      if (!near && Math.hypot(pose.x - ax, pose.z - az) > 200) return;
      // un president parle a voix haute quand le bus est la, a l'arret ou au pas
      voiceCool -= dt;
      if (voiceCool <= 0 && Math.hypot(pose.x - ax, pose.z - az) < 40 && Math.abs(speed) < 3) {
        let k = Math.floor(r() * npcs.length);
        if (k === last) k = (k + 1) % npcs.length;
        if (audio.chat(LINE[npcs[k].c.f ? 'f' : 'm'], npcs[k].c.pitch)) { npcs[k].talk = 3.2; last = k; }
        voiceCool = 11 + r() * 8;
      }
      for (const p of npcs) {
        // bulles : chacun repete sa phrase de temps en temps, meme sans le son
        p.bubbleCool -= dt;
        if (p.bubbleCool <= 0) { p.talk = 3.2; p.bubbleCool = 9 + r() * 9; }
        p.talk -= dt;
        if (this.forceTalk) p.talk = 1; // verification (captures)
        p.bubble.visible = near && p.talk > 0;
        p.look += dt;
        p.head.rotation.y = Math.sin(p.look * 1.1) * 0.7; // tourne la tete, cherche son chemin
        if (p.state === 'idle') {
          p.t -= dt;
          p.yaw += wrap(p.aim - p.yaw) * Math.min(1, dt * 1.5);
          if (p.t <= 0) {
            if (p.walks && r() < 0.6) { p.target = spot(); p.state = 'walk'; }
            else { p.aim = p.yaw + (r() - 0.5) * 2.5; p.t = 1.5 + r() * 2.5; }
          }
          p.legL.rotation.x = p.legR.rotation.x = 0;
          if (p.walks) p.armL.rotation.x = p.armR.rotation.x = 0;
        } else {
          const dx = p.target[0] - p.x, dz = p.target[1] - p.z, d = Math.hypot(dx, dz);
          if (d < 0.2) { p.state = 'idle'; p.t = 1.5 + r() * 3; p.aim = p.yaw + (r() - 0.5) * 3; }
          else {
            const step = Math.min(d, 0.9 * dt);
            p.x += (dx / d) * step; p.z += (dz / d) * step;
            p.yaw += wrap(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 5);
            p.phase += dt * 6.5;
            const sw = Math.sin(p.phase) * 0.5;
            p.legL.rotation.x = sw; p.legR.rotation.x = -sw;
            p.armL.rotation.x = -sw * 0.7; p.armR.rotation.x = sw * 0.4; // la mallette balance moins
          }
        }
        p.group.position.set(p.x, heightAt(p.x, p.z) + 0.05, p.z);
        p.group.rotation.y = p.yaw;
      }
    },
  };
}
