// Interface : tableau de bord, prochain arret, messages, mini-carte.
import { fmt, hm, delta } from './mission.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = $('hud');
    this.toasts = $('toasts');
    this.keyed = new Map();
    this.mini = $('minimap');
    this.mctx = this.mini.getContext('2d');
    this.mapImg = null;
    this.visible = true;
    this.t = 0;
  }

  show(on) { this.el.style.display = on ? '' : 'none'; }

  toast(text, kind = 'info', key = null, dur = 4.5) {
    if (key && this.keyed.has(key)) {
      const k = this.keyed.get(key);
      k.until = performance.now() + dur * 1000;
      return;
    }
    const d = document.createElement('div');
    d.className = `toast ${kind}`;
    d.textContent = text;
    this.toasts.prepend(d);
    const rec = { d, until: performance.now() + dur * 1000 };
    if (key) this.keyed.set(key, rec);
    rec.key = key;
    this.live = this.live || [];
    this.live.push(rec);
    while (this.toasts.children.length > 5) this.toasts.lastChild.remove();
  }

  // Pre-rendu des rues sur une grande image (dessinee ensuite en un seul drawImage par image).
  prerender(city, bounds, network, marks = []) {
    const mpp = 3;
    const pad = 300;
    const minX = bounds.minX - pad, minZ = bounds.minZ - pad;
    const w = Math.min(4096, Math.ceil((bounds.maxX - bounds.minX + 2 * pad) / mpp));
    const h = Math.min(4096, Math.ceil((bounds.maxZ - bounds.minZ + 2 * pad) / mpp));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#1d2329'; g.fillRect(0, 0, w, h);
    const P = (x, z) => [(x - minX) / mpp, (z - minZ) / mpp];
    g.fillStyle = '#2f3b2e';
    for (const a of city.areas) {
      if (a[0] === 0) continue;
      g.beginPath();
      for (let i = 1; i + 1 < a.length; i += 2) { const [x, y] = P(a[i] / 10, a[i + 1] / 10); i === 1 ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.fill();
    }
    g.fillStyle = '#33414d';
    const off = (city.version || 1) >= 2 ? 6 : 2; // debut des coordonnees dans un enregistrement de batiment
    for (const b of city.buildings) {
      g.beginPath();
      for (let i = off; i + 1 < b.length; i += 2) { const [x, y] = P(b[i] / 10, b[i + 1] / 10); i === off ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.fill();
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const pass of [1, 0]) {
      for (const r of city.roads) {
        if ((r[0] === 1) !== (pass === 1)) continue;
        g.strokeStyle = pass ? '#3c454e' : '#7d8791';
        g.lineWidth = Math.max(1, r[1] / 10 / mpp);
        g.beginPath();
        for (let i = 2; i + 1 < r.length; i += 2) { const [x, y] = P(r[i] / 10, r[i + 1] / 10); i === 2 ? g.moveTo(x, y) : g.lineTo(x, y); }
        g.stroke();
      }
    }
    // tram en rouge discret
    g.strokeStyle = 'rgba(224,0,27,0.55)'; g.lineWidth = 2;
    for (const p of network.tramPatterns.slice(0, 6)) {
      g.beginPath();
      p.path.pts.forEach(([x, z], i) => { const [px, py] = P(x, z); i ? g.lineTo(px, py) : g.moveTo(px, py); });
      g.stroke();
    }
    // reperes (moulin) : petite croix d'ailes
    g.strokeStyle = '#e2c79a'; g.fillStyle = '#5a2b1f'; g.lineWidth = 1.6;
    for (const m of marks) {
      const [px, py] = P(m.x, m.z);
      g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(px - 3.5, py - 3.5); g.lineTo(px + 3.5, py + 3.5); g.moveTo(px + 3.5, py - 3.5); g.lineTo(px - 3.5, py + 3.5); g.stroke();
    }
    this.mapImg = c; this.mapMinX = minX; this.mapMinZ = minZ; this.mpp = mpp;
  }

  drawMinimap(vehicle, route, mission, traffic) {
    const g = this.mctx, W = this.mini.width, H = this.mini.height;
    const pose = vehicle.pose();
    const vx = vehicle.mode === 'bus' ? vehicle.x : pose.x, vz = vehicle.mode === 'bus' ? vehicle.z : pose.z;
    const scale = 0.5; // px par metre
    g.save();
    g.clearRect(0, 0, W, H);
    g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#1d2329'; g.fillRect(0, 0, W, H);
    g.translate(W / 2, H * 0.62);
    // carte orientee dans le sens de la marche : l'avant du vehicule pointe vers le haut
    g.rotate(Math.PI + pose.yaw);
    g.scale(scale, scale);
    g.translate(-vx, -vz);
    if (this.mapImg) {
      g.imageSmoothingEnabled = true;
      g.drawImage(this.mapImg, this.mapMinX, this.mapMinZ, this.mapImg.width * this.mpp, this.mapImg.height * this.mpp);
    }
    // itineraire
    g.strokeStyle = route.color; g.lineWidth = 6 / scale; g.lineJoin = 'round'; g.globalAlpha = 0.9;
    g.beginPath();
    route.path.pts.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
    g.stroke();
    g.globalAlpha = 1;
    // arrets
    for (const st of mission.stops) {
      const nx = st === mission.nextStop;
      g.fillStyle = st.status === 'served' ? '#8a939c' : st.status === 'skipped' ? '#5c636a' : nx ? '#ffffff' : '#f3c94b';
      g.beginPath(); g.arc(st.x, st.z, (nx ? 7 : 5) / scale, 0, Math.PI * 2); g.fill();
      if (nx) { g.strokeStyle = route.color; g.lineWidth = 3 / scale; g.stroke(); }
    }
    // trams
    g.fillStyle = '#ff3045';
    for (const t of traffic.active) { g.beginPath(); g.arc(t.x, t.z, 5 / scale, 0, Math.PI * 2); g.fill(); }
    g.restore();
    // vehicule (fleche fixe)
    g.fillStyle = '#ffffff'; g.strokeStyle = '#000';
    g.beginPath(); g.moveTo(W / 2, H * 0.62 - 11); g.lineTo(W / 2 + 8, H * 0.62 + 9); g.lineTo(W / 2, H * 0.62 + 4); g.lineTo(W / 2 - 8, H * 0.62 + 9); g.closePath();
    g.fill(); g.lineWidth = 1.5; g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 2;
    g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.stroke();
  }

  update(dt, { T, vehicle, mission, route, trk, traffic, audioReady, guide }) {
    this.t += dt;
    const now = performance.now();
    if (this.live) {
      this.live = this.live.filter((r) => {
        if (now > r.until) { r.d.classList.add('out'); setTimeout(() => r.d.remove(), 400); if (r.key) this.keyed.delete(r.key); return false; }
        return true;
      });
    }
    this.drawMinimap(vehicle, route, mission, traffic);
    if (this.t < 0.1) return;
    this.t = 0;
    const kmh = Math.round(Math.abs(vehicle.v) * 3.6);
    $('speed').textContent = kmh;
    $('limit').textContent = mission.limitAt(trk);
    $('limit').parentElement.classList.toggle('over', kmh > mission.limitAt(trk) + 4);
    $('clock').textContent = fmt(T);
    $('gear').textContent = vehicle.gear < 0 ? 'R' : Math.abs(vehicle.v) < 0.05 ? 'N' : 'D';
    $('gear').classList.toggle('rev', vehicle.gear < 0);
    $('doors').classList.toggle('on', vehicle.doorsOpen);
    $('blinkL').classList.toggle('on', vehicle.blink === -1 && vehicle.blinkOn);
    $('blinkR').classList.toggle('on', vehicle.blink === 1 && vehicle.blinkOn);
    $('onboard').textContent = mission.onboard;
    $('score').textContent = Math.max(0, Math.round(mission.score));
    $('thr').style.height = `${Math.round(vehicle.throttle * 100)}%`;
    $('brk').style.height = `${Math.round(vehicle.brake * 100)}%`;
    $('sound').style.display = audioReady ? 'none' : '';

    const st = mission.nextStop;
    const box = $('nextstop');
    if (mission.finished) {
      box.querySelector('.name').textContent = 'Terminus — service terminé';
      box.querySelector('.sched').textContent = '';
      box.querySelector('.dist').textContent = '';
      box.querySelector('.delta').textContent = '';
      $('req').classList.remove('on');
      return;
    }
    if (st) {
      const d = st.s - trk.s;
      const last = st === mission.stops[mission.stops.length - 1];
      box.querySelector('.name').textContent = (last ? 'Terminus : ' : '') + st.name;
      const sv = mission.service;
      let extra = '';
      if (sv) {
        if (sv.alighted < st.alight) extra = `Descente ${sv.alighted}/${st.alight}`;
        else if (sv.boarded < st.waiting) extra = `Montée ${sv.boarded}/${st.waiting}`;
        else if (!sv.last) extra = T < st.dep - 20 ? `Départ à ${hm(st.dep)} — attendez ${delta(st.dep - T).slice(1)}` : 'Fermez les portes et repartez';
      }
      box.querySelector('.sched').textContent = sv ? extra : `Prévu ${hm(st.arr)}`;
      box.querySelector('.dist').textContent = sv ? '' : d > 0 ? (d > 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`) : 'ici';
      const late = T - (sv ? st.dep : st.arr);
      const del = box.querySelector('.delta');
      del.textContent = delta(late);
      del.className = `delta ${late > 120 ? 'late' : late < -25 ? 'early' : 'ok'}`;
      $('req').classList.toggle('on', st.requested || st.waiting > 0);
      $('req').textContent = st.requested ? 'ARRÊT DEMANDÉ' : st.waiting > 0 ? `${st.waiting} VOYAGEUR${st.waiting > 1 ? 'S' : ''} À L'ARRÊT` : 'PAS DE DEMANDE';
    }
    $('guideState').textContent = guide ? '' : 'Guidage masqué';
  }
}
