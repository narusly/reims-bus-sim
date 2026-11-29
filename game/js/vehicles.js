// Vehicules conduits par le joueur : bus (conduite libre) et tram (sur rails).
import * as THREE from '../vendor/three.module.js';
import { makeBus, makeTram, placeTram, BUS, TRAM } from './models.js';
import { pointInPoly, clamp } from './geo.js';
import { surfaceAt } from './terrain.js';

const ROAD_Y = 0.17; // roues posees sur la chaussee (rubans a +0.16, photo aerienne a +0.195 au-dessus du sol)
const G = 9.81;

// Points de controle de la carrosserie (repere bus : x vers la gauche, z vers l'avant),
// 25 cm a l'interieur des bords : on tolere d'effleurer un coin de facade.
const HULL = [];
for (const z of [BUS.front - 0.25, 5.6, 2.6, -0.4, BUS.rear + 0.25]) { HULL.push([1.02, z], [-1.02, z]); }
HULL.push([0, BUS.front - 0.25], [0, BUS.rear + 0.25]);

// Braquage : ~49 deg a l'arret (rayon exterieur ~11 m comme un vrai bus urbain), reduit avec la vitesse.
export const STEER = { max: 0.85, rate: 1.4 };
export const steerLimit = (speed) => STEER.max / (1 + (speed / 12) ** 2 * 1.2);

export class BusVehicle {
  constructor(scene, route, collide) {
    this.mode = 'bus';
    this.route = route;
    this.collide = collide;
    this.model = makeBus(route.color, `${route.line}  ${route.headsign.toUpperCase()}`);
    scene.add(this.model.group);
    this.x = 0; this.z = 0; this.yaw = 0; this.v = 0; this.steer = 0; this.gear = 1;
    this.doorsOpen = false; this.doorAnim = 0; this.blink = 0; this.blinkT = 0;
    this.accel = 0; this.throttle = 0; this.brake = 0; this.hint = -1;
    this.y = 0; this.pitch = 0; this.roll = 0; this.slope = 0; // relief : hauteur, tangage, roulis, pente
  }

  // Place le bus sur le trace, porte avant a l'abscisse s.
  place(path, s) {
    const a = path.at(s - BUS.doorZ[0]);
    const b = path.at(s - BUS.doorZ[0] + 4);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    this.x = a.x; this.z = a.z; this.yaw = yaw; // le trace suit deja la voie de droite
    this.v = 0; this.steer = 0; this.gear = 1; this.hint = path.segAt(s);
    this.ground(0, true);
    this.sync(0);
  }

  get forward() { return [Math.sin(this.yaw), Math.cos(this.yaw)]; }
  toWorld(lx, lz) {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return [this.x + lx * c + lz * s, this.z - lx * s + lz * c];
  }
  toLocal(wx, wz) {
    const dx = wx - this.x, dz = wz - this.z, c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    return [dx * c - dz * s, dx * s + dz * c];
  }

  refPoint() { return this.toWorld(0, BUS.doorZ[0]); }

  // Position sur l'itineraire (abscisse de la porte avant et ecart lateral).
  track() {
    const [x, z] = this.refPoint();
    const p = this.route.path.project(x, z, this.hint, this.hint < 0 ? 1e9 : 40);
    if (p.dist > 60 && this.hint >= 0) { const q = this.route.path.project(x, z); if (q.dist < p.dist) Object.assign(p, q); }
    this.hint = p.i;
    return p;
  }

  hits(x, z, yaw) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const [lx, lz] of HULL) {
      const wx = x + lx * c + lz * s, wz = z - lx * s + lz * c;
      for (const b of this.collide.query(wx, wz)) {
        if (wx < b.minX || wx > b.maxX || wz < b.minZ || wz > b.maxZ) continue;
        if (pointInPoly(wx, wz, b.poly)) return true;
      }
    }
    return false;
  }

  update(dt, inp, opts = {}) {
    const ev = {};
    let thr = inp.throttle, brk = inp.brake;
    if (this.doorsOpen) { if (thr > 0.2) ev.doorLock = true; thr = 0; brk = Math.max(brk, 0.5); }
    if (opts.frozen) { thr = 0; brk = 1; }
    this.throttle = thr; this.brake = brk;
    const v = this.v;
    // Traction (limitee en puissance au-dela de 18 km/h), marche arriere bridee a 10 km/h
    let drive = 0;
    if (this.gear > 0) drive = thr * (v < 5 ? 1.35 : 1.35 * Math.pow(5 / v, 0.9));
    else drive = v > -2.8 ? -thr * 0.8 : 0;
    const resist = 0.12 + 0.0009 * v * v + brk * 4.6;
    // Pente : la gravite retient en montee et pousse en descente (un bus a l'arret, sans accelerer, tient
    // sur son frein de station).
    const hold = Math.abs(v) < 0.3 && thr < 0.05;
    let nv = v + (drive - (hold ? 0 : G * this.slope)) * dt;
    const dec = resist * dt;
    if (Math.abs(nv) <= dec && Math.abs(drive) < resist) nv = 0;
    else nv -= Math.sign(nv) * dec;
    if (this.gear > 0 && nv < 0 && v >= 0) nv = 0;
    if (this.gear < 0 && nv > 0 && v <= 0) nv = 0;
    this.accel = (nv - v) / Math.max(dt, 1e-4) + (hold ? 0 : G * this.slope); // ressenti par les voyageurs (hors pente)
    this.v = nv;

    // Direction : braquage max 35 deg, reduit avec la vitesse, vitesse de braquage limitee
    const sp = Math.abs(this.v);
    const target = inp.steer * steerLimit(sp);
    this.steer += clamp(target - this.steer, -STEER.rate * dt, STEER.rate * dt);

    const px = this.x, pz = this.z, pyaw = this.yaw;
    this.yaw += (-this.v * Math.tan(this.steer)) / BUS.wheelbase * dt;
    this.x += Math.sin(this.yaw) * this.v * dt;
    this.z += Math.cos(this.yaw) * this.v * dt;
    if (this.hits(this.x, this.z, this.yaw)) {
      this.x = px; this.z = pz; this.yaw = pyaw;
      if (sp > 0.8) ev.crash = sp;
      this.v = -this.v * 0.15;
    }

    // Clignotants : arret auto apres 25 s
    if (this.blink) { this.blinkT += dt; if (this.blinkT > 25) this.blink = 0; }
    this.ground(dt);
    this.sync(dt);
    return ev;
  }

  setDoors(open) { this.doorsOpen = open; }
  toggleBlink(side) { this.blink = this.blink === side ? 0 : side; this.blinkT = 0; }

  // Hauteur des roues sur la chaussee (ou le tablier d'un pont) : essieu arriere (origine du bus), essieu avant,
  // flancs gauche et droit. Tangage et roulis lisses (les pentes changent d'un triangle du relief a l'autre).
  ground(dt, snap = false) {
    const [fx, fz] = this.forward;
    const hR = surfaceAt(this.x, this.z, fx, fz);
    const [ax, az] = this.toWorld(0, BUS.wheelbase), [lx, lz] = this.toWorld(1.1, BUS.wheelbase / 2), [rx, rz] = this.toWorld(-1.1, BUS.wheelbase / 2);
    const hF = surfaceAt(ax, az, fx, fz);
    const pitch = Math.atan2(hF - hR, BUS.wheelbase), roll = Math.atan2(surfaceAt(lx, lz, fx, fz) - surfaceAt(rx, rz, fx, fz), 2.2);
    const k = snap ? 1 : 1 - Math.exp(-dt * 7);
    this.pitch += (pitch - this.pitch) * k;
    this.roll += (roll - this.roll) * k;
    this.y = hR;
    this.slope = Math.sin(this.pitch);
  }

  sync(dt) {
    const m = this.model;
    m.group.position.set(this.x, this.y + ROAD_Y, this.z);
    m.group.rotation.order = 'YXZ';
    m.group.rotation.set(-this.pitch, this.yaw, this.roll);
    for (const w of m.wheels) {
      if (w.front) w.pivot.rotation.y = -this.steer;
      w.w.rotation.x += (this.v * dt) / 0.5;
    }
    m.steer.rotation.z = this.steer * 7;
    const target = this.doorsOpen ? 1 : 0;
    this.doorAnim += clamp(target - this.doorAnim, -dt / 1.1, dt / 1.1);
    const a = this.doorAnim;
    for (const leaves of m.doors) for (const l of leaves) {
      l.m.position.x = -BUS.width / 2 - 0.02 - 0.12 * Math.min(1, a * 3);
      l.m.position.z = l.z0 + l.side * 0.56 * Math.max(0, a * 1.2 - 0.2);
    }
    const braking = this.brake > 0.08 || (Math.abs(this.v) < 0.1 && this.doorsOpen);
    for (const l of m.lights.brake) l.material.color.set(braking ? '#ff2a2a' : '#5a0000');
    for (const l of m.lights.reverse) l.material.color.set(this.gear < 0 ? '#ffffff' : '#333333');
    const on = Math.floor(performance.now() / 380) % 2 === 0;
    for (const l of m.lights.blinkL) l.material.color.set(this.blink === -1 && on ? '#ffa000' : '#553300');
    for (const l of m.lights.blinkR) l.material.color.set(this.blink === 1 && on ? '#ffa000' : '#553300');
    this.blinkOn = !!this.blink && on;
  }

  // Pour la camera : position, direction, point du conducteur.
  pose() {
    const [fx, fz] = this.forward;
    const [dx, dz] = this.toWorld(0.7, BUS.front - 1.4);
    const up = this.y + ROAD_Y, sp = Math.sin(this.pitch);
    return { x: this.x + fx * 2.6, z: this.z + fz * 2.6, y: up + sp * 2.6, pitch: this.pitch, fx, fz, yaw: this.yaw,
      driver: [dx, up + 1.98 + sp * (BUS.front - 1.4), dz], length: BUS.length };
  }

  remove(scene) { scene.remove(this.model.group); }
}

export class TramVehicle {
  constructor(scene, route) {
    this.mode = 'tram';
    this.route = route;
    this.model = makeTram(route.color, `${route.headsign.toUpperCase()}`);
    scene.add(this.model.group);
    this.s = 0; this.v = 0; this.doorsOpen = false; this.accel = 0; this.throttle = 0; this.brake = 0; this.gear = 1;
    this.blink = 0;
  }
  place(path, s) { this.s = Math.max(TRAM.length + 1, s + TRAM.length / 2); this.v = 0; this.sync(); }

  // Point de reference : milieu de la rame (doit etre au milieu du quai).
  track() {
    const sRef = this.s - TRAM.length / 2;
    return { s: sRef, dist: 0, lat: 0, i: this.route.path.segAt(sRef) };
  }

  update(dt, inp, opts = {}) {
    const ev = {};
    let thr = inp.throttle, brk = inp.brake;
    if (this.doorsOpen) { if (thr > 0.2) ev.doorLock = true; thr = 0; brk = Math.max(brk, 0.5); }
    if (opts.frozen) { thr = 0; brk = 1; }
    this.throttle = thr; this.brake = brk;
    const v = this.v;
    // marche avant : 1,15 m/s2 ; marche arriere (manoeuvre) bridee a 5 km/h
    const drive = this.gear > 0 ? thr * (v < 8 ? 1.15 : 1.15 * Math.pow(8 / v, 0.8)) : (v > -1.4 ? -thr * 0.5 : 0);
    const resist = 0.05 + 0.0004 * v * v + (brk > 0.95 ? 2.8 : brk * 1.7);
    let nv = v + drive * dt;
    const dec = resist * dt;
    nv = Math.abs(nv) <= dec ? 0 : nv - Math.sign(nv) * dec;
    if (this.gear > 0 && nv < 0) nv = 0;
    if (this.gear < 0 && nv > 0) nv = 0;
    this.accel = (nv - v) / Math.max(dt, 1e-4);
    this.v = nv;
    this.s = clamp(this.s + this.v * dt, TRAM.length + 1, this.route.path.length);
    if (this.s >= this.route.path.length - 0.01 || this.s <= TRAM.length + 1.01) this.v = 0;
    this.sync();
    return ev;
  }
  setDoors(open) { this.doorsOpen = open; }
  toggleBlink() {}

  sync() { placeTram(this.model, this.route.path, this.s); }

  pose() {
    const a = this.route.path.at(this.s), b = this.route.path.at(this.s - 4);
    const yaw = Math.atan2(a.x - b.x, a.z - b.z);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const mid = this.route.path.at(this.s - TRAM.length * 0.35);
    const yAt = this.route.path.yAt || (() => 0);
    const ya = yAt(this.s), pitch = Math.atan2(ya - yAt(this.s - 8), 8);
    return { x: mid.x, z: mid.z, y: yAt(this.s - TRAM.length * 0.35) + 0.17, pitch, fx, fz, yaw, driver: [a.x - fx * 1.1, ya + 2.35, a.z - fz * 1.1], length: TRAM.length };
  }
  get x() { return this.route.path.at(this.s).x; }
  get z() { return this.route.path.at(this.s).z; }
  remove(scene) { scene.remove(this.model.group); }
}

// Collision bus / tram (boites orientees).
export function busHitsTram(bus, tram) {
  for (const m of tram.modules) {
    const mx = m.position.x, mz = m.position.z;
    if (Math.abs(mx - bus.x) > 25 || Math.abs(mz - bus.z) > 25) continue;
    const yaw = m.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
    // points du bus dans le repere du module
    for (const [lx, lz] of HULL) {
      const [wx, wz] = bus.toWorld(lx, lz);
      const dx = wx - mx, dz = wz - mz;
      const ax = dx * c - dz * s, az = dx * s + dz * c;
      if (Math.abs(ax) < TRAM.width / 2 && Math.abs(az) < TRAM.modLen / 2) return true;
    }
    // coins du module dans le repere du bus
    for (const [ax, az] of [[1.2, 3], [-1.2, 3], [1.2, -3], [-1.2, -3]]) {
      const wx = mx + ax * c + az * s, wz = mz - ax * s + az * c;
      const [lx, lz] = bus.toLocal(wx, wz);
      if (Math.abs(lx) < BUS.width / 2 && lz < BUS.front && lz > BUS.rear) return true;
    }
  }
  return false;
}

export { THREE };
