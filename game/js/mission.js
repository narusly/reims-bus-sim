// Service voyageurs : arrets, horaires GTFS, voyageurs, demandes d'arret, ponctualite, note.
import * as THREE from '../vendor/three.module.js';
import { makePerson } from './models.js';
import { makeSosie } from './sosie.js';
import { rng } from './geo.js';

// part des voyageurs qui sont le sosie de l'auteur (sosie.js) ; ?sosie=1 pour verifier (tous des sosies)
const SOSIE = Math.min(1, +new URLSearchParams(location.search).get('sosie') || 0.08);
import { heightAt } from './terrain.js';

export const fmt = (sec) => {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600) % 24, m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};
export const hm = (sec) => fmt(sec).slice(0, 5);
export const delta = (sec) => {
  const a = Math.abs(Math.round(sec)), m = Math.floor(a / 60), s = a % 60;
  return `${sec < 0 ? '−' : '+'}${m}:${String(s).padStart(2, '0')}`;
};

const BUSY = /GARE|OPERA|ETAPE|I\.U\.T|MOULIN|CATHEDRALE|COMEDIE|CAMPUS|LANGLET|BELGES|ST THOMAS|CHANZY/;

function rushFactor(T) {
  const h = (T / 3600) % 24;
  if ((h > 7 && h < 9.2) || (h > 16.5 && h < 19)) return 1.6;
  if (h > 11.8 && h < 14) return 1.25;
  if (h < 6.5 || h > 21) return 0.45;
  return 1;
}

export class Mission {
  constructor({ route, trip, vehicle, audio, hud, scene, seed = 1 }) {
    this.route = route; this.vehicle = vehicle; this.audio = audio; this.hud = hud; this.scene = scene;
    this.r = rng(seed);
    this.rs = rng(seed ^ 0x5051); // tirage des sosies, a part : le reste du service ne change pas
    this.isBus = route.mode === 'bus';
    this.stops = route.stops.map((st, i) => ({
      ...st, arr: trip.t[i][0], dep: trip.t[i][1], status: 'pending', waiting: 0, alight: 0, requested: false,
    }));
    const n = this.stops.length;
    this.stops.forEach((st, i) => {
      const busy = BUSY.test(st.raw);
      const base = busy ? 3 + this.r() * 7 : this.r() * 4.5;
      st.waiting = i === n - 1 ? 0 : Math.round(base * rushFactor(st.dep) * (this.isBus ? 1 : 2.2));
    });
    this.next = 0;
    this.onboard = 0;
    this.score = 100;
    this.log = [];
    this.service = null;    // arret en cours de service
    this.leaving = null;    // arret qu'on vient de quitter (calcul du depart)
    this.bellAt = null;
    this.finished = false;
    this.cool = {};
    this.speedingT = 0;
    this.people = [];
    this.spawnedFor = -1;
    this.offRouteT = 0;
    this.stats = { onTime: 0, late: 0, early: 0, missed: 0, crashes: 0, harsh: 0, speeding: 0, served: 0, passengers: 0 };
  }

  get nextStop() { return this.stops[this.next] || null; }
  limitAt(trk) {
    if (this.isBus) return 50;
    const a = this.route.path.at(trk.s);
    return Math.hypot(a.x, a.z) < 1100 ? 30 : 60;
  }

  penalty(pts, msg, key, cooldown = 0, T = 0) {
    if (key) {
      if (this.cool[key] && this.cool[key] > T) return false;
      this.cool[key] = T + cooldown;
    }
    this.score -= pts;
    this.log.push({ pts, msg });
    this.hud.toast(`${msg}  (−${pts})`, 'bad');
    return true;
  }

  zone(st, trk) {
    const d = trk.s - st.s;
    return this.isBus ? d > -8 && d < 5 && trk.dist < 9 : d > -7 && d < 7;
  }

  // Appui sur « portes »
  doors(T, trk) {
    const v = this.vehicle;
    if (!v.doorsOpen) {
      if (Math.abs(v.v) > 0.3) { this.hud.toast('Arrêtez-vous complètement avant d\'ouvrir les portes', 'warn'); return; }
      v.setDoors(true);
      this.audio.doors(true);
      const st = this.nextStop;
      if (st && this.zone(st, trk) && !this.service) {
        if (st.arrived === undefined) st.arrived = T;
        const last = this.next === this.stops.length - 1;
        st.alight = last ? this.onboard : Math.min(this.onboard, st.alight || 0);
        this.service = { st, boarded: 0, alighted: 0, t: 0, last };
        this.bellAt = null;
      } else if (!this.service) {
        this.penalty(3, 'Ouverture des portes hors arrêt', 'doorOut', 15, T);
      }
    } else {
      const sv = this.service;
      if (sv && (sv.boarded < sv.st.waiting || sv.alighted < sv.st.alight)) {
        this.hud.toast('Des voyageurs montent ou descendent encore…', 'warn');
        return;
      }
      v.setDoors(false);
      this.audio.doors(false);
      if (sv) {
        sv.st.status = 'served';
        this.stats.served++;
        this.leaving = sv.st;
        this.service = null;
        this.next++;
        this.prepareNext(T);
      }
    }
  }

  prepareNext(T) {
    const st = this.nextStop;
    if (!st) return;
    const last = this.next === this.stops.length - 1;
    const frac = BUSY.test(st.raw) ? 0.15 + this.r() * 0.3 : this.r() * 0.25;
    st.alight = last ? this.onboard : Math.round(this.onboard * frac);
    if (st.alight > 0 && !last) this.bellAt = T + 6 + this.r() * 25;
    if (last) st.requested = true;
  }

  update(dt, T, trk) {
    if (this.finished) return;
    const v = this.vehicle;
    const kmh = Math.abs(v.v) * 3.6;
    const st = this.nextStop;

    // Sonnette « arret demande »
    if (this.bellAt !== null && T >= this.bellAt && st) {
      st.requested = true; this.bellAt = null;
      this.audio.bell();
      this.hud.toast('Arrêt demandé', 'info');
    }

    // Service a l'arret : descentes puis montees
    const sv = this.service;
    if (sv && v.doorsOpen) {
      sv.t += dt;
      if (sv.alighted < sv.st.alight) {
        if (sv.t > (this.isBus ? 0.9 : 0.35)) { sv.t = 0; sv.alighted++; this.onboard--; this.spawnAlight(); }
      } else if (sv.boarded < sv.st.waiting) {
        if (sv.t > (this.isBus ? 1.4 : 0.5)) { sv.t = 0; sv.boarded++; this.onboard++; this.stats.passengers++; this.boardOne(); }
      } else if (sv.last && !this.finished) {
        this.finish(T);
      }
    }

    // Depart : on juge l'heure de depart quand on quitte vraiment l'arret
    if (this.leaving && (trk.s - this.leaving.s > 8 || kmh > 15)) {
      const s0 = this.leaving;
      this.leaving = null;
      const d = T - s0.dep;
      s0.delay = d;
      if (d < -25) { this.stats.early++; this.penalty(d < -90 ? 8 : 4, `Départ en avance de ${delta(-d).slice(1)} à ${s0.name}`); }
      else if (d > 150) { this.stats.late++; const p = Math.min(5, 1 + Math.floor((d - 150) / 60)); this.penalty(p, `Retard de ${delta(d).slice(1)} à ${s0.name}`); }
      else { this.stats.onTime++; this.hud.toast(`${s0.name} : à l'heure ✔`, 'good'); }
      const n = this.nextStop;
      if (n) this.announce(n);
    }

    // Arret manque ou passe sans demande
    if (st && !this.service && trk.s - st.s > (this.isBus ? 14 : 12)) {
      if (st.waiting > 0 || st.requested) {
        this.stats.missed++;
        this.penalty(8, `Arrêt manqué : ${st.name}`);
      } else {
        this.hud.toast(`${st.name} : personne à l'arrêt, pas de demande — arrêt sauté`, 'info');
      }
      st.status = 'skipped';
      this.next++;
      this.prepareNext(T);
      const n = this.nextStop;
      if (n) this.announce(n);
    }

    // Vitesse
    const lim = this.limitAt(trk);
    if (kmh > lim + 4) {
      this.speedingT += dt;
      if (this.speedingT > 3 && this.penalty(1, `Excès de vitesse (${Math.round(kmh)} km/h pour ${lim})`, 'speed', 6, T)) this.stats.speeding++;
    } else this.speedingT = 0;

    // Freinage brusque avec des voyageurs a bord
    if (v.accel < -3.2 && kmh > 12 && this.onboard > 0) {
      if (this.penalty(1, 'Freinage brusque : les voyageurs debout ont été secoués', 'harsh', 8, T)) this.stats.harsh++;
    }

    // Hors itineraire
    if (this.isBus && trk.dist > 30) {
      this.offRouteT += dt;
      if (this.offRouteT > 2) this.hud.toast(`Vous avez quitté l'itinéraire de la ${this.route.line} (Create / Retour arrière pour revenir)`, 'warn', 'offroute');
    } else this.offRouteT = 0;

    this.updatePeople(dt, T, trk);
  }

  announce(st) {
    const last = st === this.stops[this.stops.length - 1];
    this.hud.toast(`Prochain arrêt : ${st.name}`, 'stop');
    this.audio.announceStop(st.raw, st.name, last);
  }

  finish(T) {
    this.finished = true;
    this.endT = T;
    const st = this.stops[this.stops.length - 1];
    st.status = 'served';
    st.delay = (st.arrived ?? T) - st.arr;
    if (this.audio.citura) this.audio.announceStop(st.raw, st.name, true);
    else this.audio.say(`${st.name}. Terminus. Tous les voyageurs sont invités à descendre.`);
  }

  result() {
    const s = Math.max(0, Math.min(100, this.score));
    const note = Math.round((s / 5) * 2) / 2;
    const msg = note >= 18 ? 'Conducteur modèle, la régie veut te garder !' : note >= 14 ? 'Bon service, quelques détails à corriger.'
      : note >= 10 ? 'Service assuré… mais les voyageurs ont des choses à dire.' : 'Rapport au dépôt demain matin.';
    return { note, msg, stats: this.stats, log: this.log, arrivalDelay: this.stops[this.stops.length - 1].delay };
  }

  // --- Voyageurs visibles -------------------------------------------------------------------
  updatePeople(dt, T, trk) {
    const st = this.nextStop;
    if (st && this.spawnedFor !== this.next && Math.abs(trk.s - st.s) < 300) {
      this.spawnedFor = this.next;
      const shelter = st.shelter || { x: st.x, z: st.z };
      const a = this.route.path.at(st.s);
      const n = Math.min(st.waiting, 12);
      st.peopleIds = [];
      for (let i = 0; i < n; i++) {
        const p = this.newPerson();
        const along = (this.r() - 0.5) * (this.isBus ? 6 : 20), side = this.isBus ? (this.r() * 1.2 - 0.3) : this.r() * 1.2;
        const sideSign = this.isBus ? st.side || 1 : 1;
        const rx = -a.tz * sideSign, rz = a.tx * sideSign;
        const bx = this.isBus ? shelter.x : a.x + rx * 3.0, bz = this.isBus ? shelter.z : a.z + rz * 3.0;
        const px = bx + a.tx * along + rx * side, pz = bz + a.tz * along + rz * side;
        p.position.set(px, heightAt(px, pz) + (this.isBus ? 0.12 : 0.32), pz);
        p.rotation.y = Math.atan2(-rx, -rz) + (this.r() - 0.5);
        this.scene.add(p);
        const rec = { mesh: p, state: 'wait', stop: this.next };
        this.people.push(rec);
        st.peopleIds.push(rec);
      }
    }
    for (const p of this.people) {
      if (p.state === 'walk') {
        const dx = p.target[0] - p.mesh.position.x, dz = p.target[1] - p.mesh.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.3) { p.state = p.after; p.mesh.userData.stand?.(); }
        else {
          p.mesh.userData.walk?.(dt);
          const step = Math.min(d, 1.5 * dt);
          p.mesh.position.x += (dx / d) * step; p.mesh.position.z += (dz / d) * step;
          p.mesh.rotation.y = Math.atan2(dx, dz);
          p.mesh.position.y = heightAt(p.mesh.position.x, p.mesh.position.z) + (this.isBus ? 0.12 : 0.32) + Math.abs(Math.sin(performance.now() / 120)) * 0.05;
        }
      }
      if (p.state === 'gone') { this.scene.remove(p.mesh); p.dead = true; }
      if (p.state === 'fade') { p.t = (p.t || 0) + dt; if (p.t > 4) { this.scene.remove(p.mesh); p.dead = true; } }
    }
    this.people = this.people.filter((p) => !p.dead);
    // Voyageurs d'arrets deja passes : on nettoie
    for (const p of this.people) if (p.state === 'wait' && p.stop < this.next - 0) {
      if (!this.service || this.service.st !== this.stops[p.stop]) { this.scene.remove(p.mesh); p.dead = true; }
    }
    this.people = this.people.filter((p) => !p.dead);
  }

  doorPoint(which = 0) {
    const v = this.vehicle;
    if (v.mode === 'bus') {
      const z = [7.45, 2.6, -1.5][which];
      return v.toWorld(-1.6, z);
    }
    const pose = v.pose();
    const rx = -pose.fz, rz = pose.fx;
    const off = which === 0 ? -8 : -18;
    const a = this.route.path.at(v.s + off);
    return [a.x + rx * 1.7, a.z + rz * 1.7];
  }

  boardOne() {
    const st = this.service?.st;
    const p = this.people.find((q) => q.state === 'wait' && st && q.stop === this.stops.indexOf(st));
    if (p) { p.state = 'walk'; p.target = this.doorPoint(0); p.after = 'gone'; }
  }

  newPerson() { return this.rs() < SOSIE ? makeSosie(this.rs) : makePerson(this.r); }

  spawnAlight() {
    const [x, z] = this.doorPoint(1);
    const p = this.newPerson();
    p.position.set(x, heightAt(x, z) + (this.isBus ? 0.12 : 0.32), z);
    this.scene.add(p);
    const pose = this.vehicle.pose();
    const rx = -pose.fz, rz = pose.fx;
    const dist = 6 + this.r() * 8, along = (this.r() - 0.5) * 12;
    this.people.push({ mesh: p, state: 'walk', target: [x + rx * dist + pose.fx * along, z + rz * dist + pose.fz * along], after: 'fade', stop: -1 });
  }

  dispose() { for (const p of this.people) this.scene.remove(p.mesh); this.people = []; }
}
