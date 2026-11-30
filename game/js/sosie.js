// Sosie de l'auteur du jeu, d'apres une photo : cheveux bruns courts avec du volume sur le dessus, sourcils
// epais, sweat gris anthracite delave (grand visuel rouge « VICTORY » devant, motifs blancs sur les manches),
// cordon et badge, cargo kaki a poches, baskets blanches, telephone vert anis. Il apparait parmi les voyageurs
// et fait un selfie devant le moulin de la Housse. Tout est dessine dans le code : aucune photo n'est publiee.
import * as THREE from '../vendor/three.module.js';
import { mergeBoxes } from './models.js';
import { heightAt } from './terrain.js';

const C = {
  skin: '#e6bea6', hair: '#3a2a22', brow: '#2e221c',
  sweat: '#46484e', sweatDark: '#3a3c41', print: '#efe8da',
  pants: '#5e5c46', pantsDark: '#52503d',
  shoe: '#ece8e0', sole: '#cdc8be', shoeGrey: '#b4b7bb',
  phone: '#a6d14f', lanyard: '#141414', badge: '#f3f3f1',
};
const SCALE = 0.93; // environ 1,80 m

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Visage et cheveux peints sur la sphere de la tete (projection equirectangulaire : x = longitude, avant au
// quart de la largeur ; y = colatitude). Plan de travail 256 x 128, dessine en 512 x 256.
function faceTexture() {
  return canvasTex(512, 256, (g) => {
    g.scale(2, 2);
    const F = 64; // avant du visage
    g.fillStyle = C.skin; g.fillRect(0, 0, 256, 128);
    // joues un peu rosees, ombre sous la machoire
    for (const s of [-1, 1]) {
      const r = g.createRadialGradient(F + s * 19, 68, 1, F + s * 19, 68, 11);
      r.addColorStop(0, 'rgba(226,150,135,0.35)'); r.addColorStop(1, 'rgba(226,150,135,0)');
      g.fillStyle = r; g.fillRect(F + s * 19 - 12, 56, 24, 24);
    }
    const jaw = g.createLinearGradient(0, 84, 0, 102);
    jaw.addColorStop(0, 'rgba(150,100,80,0)'); jaw.addColorStop(1, 'rgba(150,100,80,0.45)');
    g.fillStyle = jaw; g.fillRect(0, 84, 256, 44);

    // cheveux : courts sur les cotes, ligne frontale droite, nuque degagee
    const line = [[0, 30], [0.12, 31], [0.2, 35], [0.3, 42], [0.42, 50], [0.47, 58], [0.5, 53], [0.6, 58], [0.75, 70], [1, 79]];
    const hairY = (t) => {
      for (let k = 1; k < line.length; k++) {
        if (t <= line[k][0]) { const [t0, y0] = line[k - 1], [t1, y1] = line[k]; return y0 + ((t - t0) / (t1 - t0)) * (y1 - y0); }
      }
      return line[line.length - 1][1];
    };
    g.fillStyle = C.hair;
    g.beginPath(); g.moveTo(0, 0);
    for (let x = 0; x <= 256; x += 2) {
      const da = Math.abs(((x - F + 384) % 256) - 128) / 128; // 0 devant, 0,5 sur les cotes, 1 derriere
      g.lineTo(x, hairY(da) + Math.sin(x * 1.7) * 0.7);
    }
    g.lineTo(256, 0); g.closePath(); g.fill();
    // meches
    let s = 7;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 420; i++) {
      const x = rnd() * 256, da = Math.abs(((x - F + 384) % 256) - 128) / 128, y = rnd() * (hairY(da) - 2);
      g.strokeStyle = rnd() < 0.5 ? 'rgba(90,66,52,0.55)' : 'rgba(22,15,12,0.5)';
      g.lineWidth = 0.6;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 3, y - 2 - rnd() * 3); g.stroke();
    }

    // sourcils epais, presque droits
    g.strokeStyle = C.brow; g.lineCap = 'round'; g.lineWidth = 3.2;
    for (const k of [-1, 1]) {
      g.beginPath(); g.moveTo(F + k * 21, 51); g.quadraticCurveTo(F + k * 14, 48.4, F + k * 6, 50.2); g.stroke();
    }
    // yeux : ombre de l'arcade, blanc, iris brun, paupiere superieure
    for (const k of [-1, 1]) {
      const ex = F + k * 12.5, ey = 56.5;
      g.fillStyle = 'rgba(140,95,80,0.22)';
      g.beginPath(); g.ellipse(ex, ey - 1.5, 6, 3.2, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f1ece6';
      g.beginPath(); g.ellipse(ex, ey, 4.2, 1.9, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#4a3324'; g.beginPath(); g.arc(ex - k * 0.3, ey + 0.1, 1.75, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#120d0b'; g.beginPath(); g.arc(ex - k * 0.3, ey + 0.1, 0.85, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#2a1e19'; g.lineWidth = 1.1;
      g.beginPath(); g.ellipse(ex, ey + 0.3, 4.4, 2.2, 0, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
    }
    // nez : ombre laterale, narines
    g.strokeStyle = 'rgba(176,128,108,0.75)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(F + 2.6, 55); g.quadraticCurveTo(F + 3.4, 62, F + 3.6, 66.5); g.stroke();
    g.fillStyle = 'rgba(176,128,108,0.45)';
    g.beginPath(); g.ellipse(F, 68.6, 4.6, 1.5, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#8f5f52';
    for (const k of [-1, 1]) { g.beginPath(); g.ellipse(F + k * 2.3, 68.4, 1.1, 0.65, 0, 0, Math.PI * 2); g.fill(); }
    // ombre de barbe legere au-dessus de la levre et sur le menton
    g.fillStyle = 'rgba(95,66,52,0.16)';
    g.beginPath(); g.ellipse(F, 72, 8.5, 2.3, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(F, 82, 9, 4, 0, 0, Math.PI * 2); g.fill();
    // bouche neutre
    g.fillStyle = '#bd7d73';
    g.beginPath(); g.ellipse(F, 75, 6.6, 1.3, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#cc8f86';
    g.beginPath(); g.ellipse(F, 76.4, 5.2, 1.3, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#7d4741'; g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(F - 6.6, 75.3); g.quadraticCurveTo(F, 75.9, F + 6.6, 75.3); g.stroke();
  });
}

function hairTexture() {
  return canvasTex(128, 64, (g) => {
    g.fillStyle = C.hair; g.fillRect(0, 0, 128, 64);
    let s = 11;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 500; i++) {
      const x = rnd() * 128, y = rnd() * 64;
      g.strokeStyle = rnd() < 0.5 ? 'rgba(92,68,54,0.6)' : 'rgba(20,14,11,0.55)';
      g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 3, y + 3 + rnd() * 4); g.stroke();
    }
  });
}

// Visuel du sweat (plan de 0,40 x 0,44 m sur la poitrine), facon t-shirt de course vintage.
function printTexture() {
  return canvasTex(320, 352, (g) => {
    g.scale(2, 2);
    g.fillStyle = C.sweat; g.fillRect(0, 0, 160, 176);
    // bandeau du haut
    g.fillStyle = C.print;
    g.beginPath(); g.moveTo(26, 22); g.quadraticCurveTo(80, 4, 134, 22); g.lineTo(134, 34); g.quadraticCurveTo(80, 18, 26, 34); g.closePath(); g.fill();
    g.fillStyle = '#18191b'; g.font = 'bold 13px Impact, "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('GOOD', 80, 24);
    // bande rouge de course
    g.fillStyle = '#b8282a'; g.fillRect(22, 38, 116, 13);
    g.fillStyle = '#191919'; g.fillRect(22, 44, 116, 2);
    // image sepia au centre
    const sep = g.createRadialGradient(80, 76, 4, 80, 78, 46);
    sep.addColorStop(0, '#d9b994'); sep.addColorStop(0.45, '#9c7558'); sep.addColorStop(1, '#3a2a22');
    g.fillStyle = sep; g.fillRect(30, 51, 100, 52);
    g.fillStyle = 'rgba(40,25,20,0.55)';
    g.beginPath(); g.ellipse(70, 72, 5, 3, 0, 0, Math.PI * 2); g.ellipse(91, 72, 5, 3, 0, 0, Math.PI * 2); g.fill();
    // grand arc rouge sous l'image
    g.strokeStyle = '#c3302c'; g.lineWidth = 11;
    g.beginPath(); g.moveTo(24, 88); g.quadraticCurveTo(80, 132, 136, 88); g.stroke();
    g.strokeStyle = '#151515'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(24, 95); g.quadraticCurveTo(80, 140, 136, 95); g.stroke();
    // texte et logos
    g.fillStyle = C.print; g.font = 'bold 17px Georgia, "Times New Roman", serif';
    g.fillText('VICTORY', 80, 130);
    g.font = 'bold 8px Arial, sans-serif';
    g.fillText('VALLEY ★', 80, 152);
    g.strokeStyle = C.print; g.lineWidth = 1.4;
    g.beginPath(); g.ellipse(128, 150, 17, 7.5, 0, 0, Math.PI * 2); g.stroke();
    g.font = 'bold 7px Arial, sans-serif'; g.fillText('VALLEY', 128, 150.5);
    g.lineWidth = 1.2;
    for (let k = 0; k < 5; k++) { g.beginPath(); g.moveTo(30, 152); g.lineTo(16 + k * 4, 140 + k * 2.5); g.stroke(); } // ailes
  });
}

let shared = null;
function assets() {
  if (shared) return shared;
  const vc = new THREE.MeshLambertMaterial({ vertexColors: true });
  const body = [
    { w: 0.38, h: 0.16, d: 0.24, y: 0.92, c: C.pants },          // bassin
    { w: 0.5, h: 0.58, d: 0.29, y: 1.21, c: C.sweat },           // sweat ample
    { w: 0.51, h: 0.06, d: 0.3, y: 0.94, c: C.sweatDark },       // bord-cote
    { w: 0.56, h: 0.1, d: 0.27, y: 1.47, c: C.sweat },           // epaules tombantes
    { w: 0.19, h: 0.035, d: 0.16, y: 1.535, c: C.sweatDark },    // col rond
    { w: 0.12, h: 0.08, d: 0.115, y: 1.57, c: C.skin },          // cou
    // cordon noir et badge blanc par-dessus le visuel
    { w: 0.012, h: 0.36, d: 0.008, x: 0.024, y: 1.35, z: 0.149, rz: 0.13, c: C.lanyard },
    { w: 0.012, h: 0.36, d: 0.008, x: -0.024, y: 1.35, z: 0.149, rz: -0.13, c: C.lanyard },
    { w: 0.02, h: 0.03, d: 0.012, y: 1.175, z: 0.151, c: '#8d9096' },
    { w: 0.066, h: 0.095, d: 0.006, y: 1.115, z: 0.153, c: C.badge },
    { w: 0.028, h: 0.032, d: 0.004, y: 1.13, z: 0.157, c: '#7d8b9a' },
    { w: 0.044, h: 0.006, d: 0.004, y: 1.093, z: 0.157, c: '#55595f' },
  ];
  const leg = (sx) => mergeBoxes([
    { w: 0.17, h: 0.82, d: 0.19, y: -0.41, c: C.pants },
    { w: 0.03, h: 0.2, d: 0.15, x: sx * 0.095, y: -0.36, c: C.pantsDark },       // poche cargo
    { w: 0.036, h: 0.035, d: 0.16, x: sx * 0.097, y: -0.255, c: C.pantsDark },   // rabat
    { w: 0.18, h: 0.07, d: 0.2, y: -0.76, c: C.pantsDark },                      // bas froisse
    { w: 0.14, h: 0.1, d: 0.29, y: -0.835, z: 0.045, c: C.shoe },
    { w: 0.15, h: 0.03, d: 0.3, y: -0.885, z: 0.045, c: C.sole },
    { w: 0.146, h: 0.025, d: 0.1, y: -0.81, z: 0.0, c: C.shoeGrey },
  ]);
  // bras en deux parties (epaule, coude) ; manche gauche : damier a l'epaule, ailes au coude ;
  // manche droite : texte vertical
  const upper = { w: 0.14, h: 0.31, d: 0.15, y: -0.155, c: C.sweat };
  const fore = [
    { w: 0.135, h: 0.25, d: 0.145, y: -0.125, c: C.sweat },
    { w: 0.125, h: 0.06, d: 0.135, y: -0.275, c: C.sweatDark },
    { w: 0.085, h: 0.1, d: 0.1, y: -0.35, c: C.skin },
  ];
  const ink = (x, y, h, d, extra = {}) => ({ w: 0.004, h, d, x, y, c: C.print, ...extra });
  const upperL = [upper, ink(0.071, -0.05, 0.03, 0.04, { z: 0.03 }), ink(0.071, -0.09, 0.03, 0.04, { z: -0.02 })];
  const foreL = [...fore, ...[-0.5, -0.2, 0.1, 0.4, 0.7].map((a) => ink(0.069, -0.03, 0.09, 0.012, { rx: a }))];
  const upperR = [upper, ink(-0.071, -0.05, 0.03, 0.045), ink(-0.071, -0.095, 0.03, 0.045, { z: 0.02 }),
    ...[0, 1, 2].map((k) => ink(-0.071, -0.16 - k * 0.045, 0.032, 0.03 + k * 0.01))];
  const foreR = [...fore, ...[0, 1, 2, 3, 4].map((k) => ink(-0.069, -0.02 - k * 0.045, 0.032, 0.03 + ((k * 37) % 5) * 0.006))];
  const cam = '#151515';
  // telephone pose dans la paume, ecran vers le haut ; ou tenu au bout du bras, ecran vers soi (selfie)
  const phoneFlat = [{ w: 0.075, h: 0.155, d: 0.012, y: -0.37, z: 0.057, c: C.phone }, { w: 0.03, h: 0.05, d: 0.006, x: 0.012, y: -0.33, z: 0.05, c: cam }];
  const phoneSelfie = [{ w: 0.075, h: 0.012, d: 0.155, y: -0.42, c: C.phone }, { w: 0.03, h: 0.006, d: 0.05, x: 0.012, y: -0.429, z: 0.04, c: cam }];
  shared = {
    vc,
    body: mergeBoxes(body),
    print: new THREE.PlaneGeometry(0.4, 0.44).translate(0, 1.2, 0.1462),
    printMat: new THREE.MeshLambertMaterial({ map: printTexture() }),
    legL: leg(1), legR: leg(-1),
    upperL: mergeBoxes(upperL), upperR: mergeBoxes(upperR), foreR: mergeBoxes(foreR),
    foreL: { attente: mergeBoxes(foreL), telephone: mergeBoxes([...foreL, ...phoneFlat]), selfie: mergeBoxes([...foreL, ...phoneSelfie]) },
    head: new THREE.SphereGeometry(0.13, 22, 16).scale(0.95, 1.08, 1).translate(0, 0.14, 0),
    faceMat: new THREE.MeshLambertMaterial({ map: faceTexture() }),
    // calotte de cheveux : volume sur le dessus, plus haute devant
    hair: new THREE.SphereGeometry(0.139, 22, 6, 0, Math.PI * 2, 0, 0.8).scale(0.95, 1.13, 1).rotateX(-0.14).translate(0, 0.146, 0.004),
    hairMat: new THREE.MeshLambertMaterial({ map: hairTexture() }),
    ears: mergeBoxes([-1, 1].map((k) => ({ w: 0.03, h: 0.062, d: 0.045, x: k * 0.121, y: 0.135, z: -0.005, c: C.skin }))),
  };
  return shared;
}

// pose : 'telephone' (les yeux sur son telephone), 'attente' (bras le long du corps), 'selfie'
export function makeSosie(r, pose = r() < 0.55 ? 'telephone' : 'attente') {
  const A = assets();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(A.body, A.vc), new THREE.Mesh(A.print, A.printMat));
  const head = new THREE.Group();
  head.position.y = 1.595;
  head.add(new THREE.Mesh(A.head, A.faceMat), new THREE.Mesh(A.hair, A.hairMat), new THREE.Mesh(A.ears, A.vc));
  const limb = (geo, x, y) => { const l = new THREE.Group(); l.position.set(x, y, 0); l.add(new THREE.Mesh(geo, A.vc)); return l; };
  const legL = limb(A.legL, 0.1, 0.9), legR = limb(A.legR, -0.1, 0.9);
  const armL = limb(A.upperL, 0.3, 1.46), armR = limb(A.upperR, -0.3, 1.46);
  const elbowL = limb(A.foreL[pose], 0, -0.3), elbowR = limb(A.foreR, 0, -0.3);
  armL.add(elbowL); armR.add(elbowR);
  g.add(head, legL, legR, armL, armR);

  const yaw = (r() - 0.5) * 1.2;
  const rest = () => {
    armR.rotation.set(0, 0, -0.07); elbowR.rotation.x = -0.15;
    if (pose === 'telephone') { armL.rotation.set(-0.2, 0, -0.1); elbowL.rotation.x = -1.55; head.rotation.set(0.5, 0.25, 0); }
    else if (pose === 'selfie') { armL.rotation.set(-1.85, 0, 0.25); elbowL.rotation.x = -0.1; head.rotation.set(0.12, 0.35, 0); }
    else { armL.rotation.set(0, 0, 0.07); elbowL.rotation.x = -0.15; head.rotation.set(0, yaw, 0); }
    legL.rotation.x = legR.rotation.x = 0;
  };
  rest();
  let phase = 0;
  g.userData.walk = (dt) => { // marche : jambes, bras libres, regard devant soi (ou sur l'ecran)
    phase += dt * 7;
    const sw = Math.sin(phase) * 0.5;
    legL.rotation.x = sw; legR.rotation.x = -sw;
    armR.rotation.x = sw * 0.6;
    if (pose === 'attente') armL.rotation.x = -sw * 0.6;
    head.rotation.set(pose === 'telephone' ? 0.35 : 0, 0, 0);
  };
  g.userData.stand = rest;
  g.userData.sosie = true;
  g.scale.setScalar(SCALE);
  return g;
}

// Le sosie fait un selfie devant la sculpture du moulin, dos au moulin, face a l'avenue.
export function buildSelfie(scene, mark, k = 1, pose = 'selfie') {
  const p = makeSosie(() => 0.5, pose);
  const dx = -1.7 * k, dz = 7.2 * k; // entre le moulin et l'avenue, a l'ecart du panneau (k : butte du moulin de 1618)
  const x = mark.x + dx, z = mark.z + dz;
  p.position.set(x, heightAt(x, z) + 0.02, z);
  p.rotation.y = Math.atan2(dx, dz);
  scene.add(p);
  return p;
}
