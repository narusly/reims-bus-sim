// Sons synthetises (aucun fichier audio) + annonces vocales en francais (synthese vocale Windows).
export class Audio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 8; // 0 a 10
    this.voice = null;
    this.pickVoice();
    if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => this.pickVoice();
  }

  pickVoice() {
    if (!window.speechSynthesis) return;
    const vs = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith('fr'));
    // Claire (Acapela) en priorite si elle est installee comme voix Windows, puis les voix naturelles d'Edge
    this.voice = vs.find((v) => /claire/i.test(v.name)) || vs.find((v) => /natural|online/i.test(v.name))
      || vs.find((v) => /france|fr-FR/i.test(v.name + v.lang)) || vs[0] || null;
  }

  // A appeler sur un clic ou une touche : les navigateurs bloquent le son avant toute interaction.
  unlock() {
    if (!this.ctx) {
      let ctx;
      try { ctx = new AudioContext(); } catch (e) { return; }
      this.setup(ctx, ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // Graphe audio : volume general -> limiteur -> sortie (on peut pousser le volume sans saturer).
  setup(ctx, out) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.gainFor(this.volume);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    this.master.connect(comp);
    comp.connect(out);
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.buildEngine();
    if (this.ann) this.decodeAnnouncements();
  }

  // --- Annonces des arrets facon Citura -----------------------------------------------------------------
  // Les deux jingles (audio/jingles, publies) sont toujours la. La voix enregistree (audio/citura, generee par
  // tools/cut_citura.py, non publiee) n'existe qu'en local ; sinon les noms passent en synthese vocale.
  async loadAnnouncements(base = 'audio/') {
    const files = { A: `${base}jingles/jingle_a.mp3`, B: `${base}jingles/jingle_b.mp3` };
    try {
      const r = await fetch(`${base}citura/manifest.json`);
      if (r.ok) {
        const man = await r.json();
        files.T = `${base}citura/${man.terminus}`;
        for (const [k, f] of Object.entries(man.stations)) files[`s:${k}`] = `${base}citura/${f}`;
      }
    } catch (e) { /* pas de voix enregistree */ }
    this.ann = { files, buf: {} };
    if (this.ctx) this.decodeAnnouncements();
    return true;
  }

  async decodeAnnouncements() {
    const ann = this.ann;
    if (!ann || ann.decoding) return;
    ann.decoding = true;
    await Promise.all(Object.entries(ann.files).map(async ([k, url]) => {
      try {
        const r = await fetch(url);
        if (r.ok) ann.buf[k] = await this.ctx.decodeAudioData(await r.arrayBuffer());
      } catch (e) { /* extrait absent */ }
    }));
  }

  get citura() { return !!(this.ann && this.ann.buf.A && this.ann.buf.B); } // jingles disponibles

  // --- Musique de bord (ligne O1) -----------------------------------------------------------------------
  // audio/musique/manifest.json { titre, fichier } : sans lui (version en ligne), pas de musique.
  // Le fichier est charge en entier (3-4 Mo) puis lu en boucle par un element <audio> : boucle propre
  // meme sur un serveur sans lecture partielle, et pas les ~50 Mo d'un morceau entierement decode.
  async loadMusicManifest(base = 'audio/musique/') {
    try {
      const r = await fetch(`${base}manifest.json`);
      if (!r.ok) return null;
      const man = await r.json();
      this.mus = { title: man.titre, url: base + man.fichier, el: null, gain: null, want: false, level: 7, idle: 0 };
      return man.titre;
    } catch (e) { return null; }
  }

  async loadMusic() {
    const m = this.mus;
    if (!m || m.el || m.loading) return;
    m.loading = true;
    try {
      const r = await fetch(m.url);
      if (!r.ok) { this.mus = null; return; }
      const el = document.createElement('audio');
      el.src = URL.createObjectURL(await r.blob());
      el.loop = true;
      el.preload = 'auto';
      m.el = el;
    } catch (e) { this.mus = null; }
  }

  get musicTitle() { return this.mus?.title || null; }
  musicGain(v) { return (v / 10) ** 2; } // 7 = reglage par defaut, sous le moteur
  setMusicLevel(v) { if (this.mus) this.mus.level = v; }

  // Demande de lecture (service O1) ou d'arret ; une nouvelle prise de service repart du debut du morceau.
  music(on) {
    const m = this.mus;
    if (!m) return;
    if (on && !m.want && m.el && m.idle > 1.5) m.el.currentTime = 0;
    m.want = on;
  }

  // A chaque image : volume, effacement pendant les annonces et les paroles des personnages, pause.
  musicTick(dt, paused) {
    const m = this.mus;
    if (!m || !this.ctx) return;
    if (!m.el) { if (m.want) this.loadMusic(); return; }
    if (!m.gain) {
      m.gain = this.ctx.createGain();
      m.gain.gain.value = 0;
      this.ctx.createMediaElementSource(m.el).connect(m.gain);
      m.gain.connect(this.master);
    }
    const play = m.want && m.level > 0 && this.enabled;
    const speaking = this.busy || (window.speechSynthesis && speechSynthesis.speaking);
    const target = play ? this.musicGain(m.level) * (speaking ? 0.3 : 1) * (paused ? 0.5 : 1) : 0;
    m.gain.gain.setTargetAtTime(target, this.ctx.currentTime, speaking ? 0.12 : 0.35);
    if (play) {
      m.idle = 0;
      m.retry = (m.retry || 0) - dt;
      if (m.el.paused && this.ready && m.retry <= 0) {
        m.retry = 1; // lecture refusee tant qu'on n'a pas clique : on reessaie
        m.el.play().catch(() => {});
      }
    } else {
      m.idle += dt;
      if (m.idle > 1.5 && !m.el.paused) m.el.pause(); // apres le fondu
    }
  }
  get musicTime() { return this.mus?.el && !this.mus.el.paused ? this.mus.el.currentTime : -1; }

  // Jingle, nom de l'arret (voix enregistree si on l'a, sinon synthese), carillon ; « Terminus » avant le nom.
  announceStop(raw, name, terminus = false) {
    if (!this.enabled) return;
    const b = this.ann?.buf;
    if (!this.ready || !this.citura) { this.say(terminus ? `Prochain arrêt : ${name}. Terminus.` : `Prochain arrêt : ${name}`); return; }
    const voice = b[`s:${raw}`];
    const seq = [{ buf: b.A }, { wait: 0.7 }];
    if (terminus && !voice && !b.T) seq.push({ say: `Terminus. ${name}` }); // une seule phrase en synthese
    else {
      if (terminus) seq.push(b.T ? { buf: b.T } : { say: 'Terminus' }, { wait: 0.5 });
      seq.push(voice ? { buf: voice } : { say: name });
    }
    seq.push({ wait: 0.7 }, { buf: b.B });
    this.playSeq(seq);
  }

  async playSeq(items) {
    const token = (this.seqToken = (this.seqToken || 0) + 1);
    this.stopSeq();
    this.busy = true;
    for (const it of items) {
      if (token !== this.seqToken || !this.enabled) break;
      if (this.onDebug && !it.wait) this.onDebug(it.say ? `synthese:${it.say}` : `extrait:${it.buf.duration.toFixed(2)}s`);
      if (it.buf) await this.playBuffer(it.buf);
      else if (it.say) await this.speakWait(it.say);
      else if (it.wait) await new Promise((r) => setTimeout(r, it.wait * 1000));
    }
    if (token === this.seqToken) this.busy = false;
  }

  stopSeq() {
    if (this.seqSrc) { try { this.seqSrc.stop(); } catch (e) { /* deja fini */ } this.seqSrc = null; }
    if (window.speechSynthesis) speechSynthesis.cancel();
  }

  playBuffer(buf) {
    return new Promise((res) => {
      const s = this.ctx.createBufferSource();
      s.buffer = buf;
      s.connect(this.master);
      s.onended = () => { if (this.seqSrc === s) this.seqSrc = null; res(); };
      this.seqSrc = s;
      s.start();
    });
  }

  speakWait(text) {
    return new Promise((res) => {
      if (!window.speechSynthesis) { res(); return; }
      let done = false;
      const fin = () => { if (!done) { done = true; res(); } };
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'fr-FR';
        if (this.voice) u.voice = this.voice;
        u.rate = 0.95; u.volume = Math.min(1, this.volume / 7);
        u.onend = fin; u.onerror = fin;
        speechSynthesis.speak(u);
      } catch (e) { fin(); }
      setTimeout(fin, 5000); // garde-fou si la synthese ne signale pas la fin
    });
  }
  get ready() { return this.ctx && this.ctx.state === 'running'; }

  // Volume 0 a 10, courbe quadratique (plus naturelle a l'oreille). 8 = reglage par defaut.
  gainFor(v) { return 2.2 * (v / 10) ** 2; }
  setVolume(v) {
    this.volume = v;
    this.enabled = v > 0;
    if (this.master) this.master.gain.setTargetAtTime(this.gainFor(v), this.ctx.currentTime, 0.05);
  }

  buildEngine() {
    // Les haut-parleurs de PC portable ne rendent presque rien sous 150 Hz : le diesel doit vivre
    // dans ses harmoniques (filtre ouvert) et dans le claquement des injections, pas seulement en grave.
    const c = this.ctx, e = (this.eng = {});
    e.lp = c.createBiquadFilter(); e.lp.type = 'lowpass'; e.lp.frequency.value = 900; e.lp.Q.value = 1.2;
    e.g = c.createGain(); e.g.gain.value = 0;
    e.lp.connect(e.g); e.g.connect(this.master);
    e.o1 = c.createOscillator(); e.o1.type = 'sawtooth';            // explosions (6 cylindres)
    e.o2 = c.createOscillator(); e.o2.type = 'square';              // octave
    e.o3 = c.createOscillator(); e.o3.type = 'sawtooth';            // demi-regime : rondeur
    const g2 = c.createGain(); g2.gain.value = 0.35;
    const g3 = c.createGain(); g3.gain.value = 0.5;
    e.o1.connect(e.lp); e.o2.connect(g2); g2.connect(e.lp); e.o3.connect(g3); g3.connect(e.lp);
    // claquement diesel : bruit filtre, module en amplitude au rythme des explosions
    const cn = c.createBufferSource(); cn.buffer = this.noiseBuf; cn.loop = true;
    const cbp = c.createBiquadFilter(); cbp.type = 'bandpass'; cbp.frequency.value = 1700; cbp.Q.value = 1.1;
    e.cam = c.createGain(); e.cam.gain.value = 0.5;
    e.mod = c.createOscillator(); e.mod.type = 'square';
    const depth = c.createGain(); depth.gain.value = 0.5;
    e.mod.connect(depth); depth.connect(e.cam.gain);
    e.cg = c.createGain(); e.cg.gain.value = 0;
    cn.connect(cbp); cbp.connect(e.cam); e.cam.connect(e.cg); e.cg.connect(this.master);
    // sifflement electrique (moteurs du tram, assistance hybride du bus)
    e.wh = c.createOscillator(); e.wh.type = 'triangle';
    e.wh2 = c.createOscillator(); e.wh2.type = 'sine';
    e.wg = c.createGain(); e.wg.gain.value = 0;
    e.wh.connect(e.wg); e.wh2.connect(e.wg); e.wg.connect(this.master);
    // roulement et air
    const n = c.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    e.nf = c.createBiquadFilter(); e.nf.type = 'lowpass'; e.nf.frequency.value = 400;
    e.ng = c.createGain(); e.ng.gain.value = 0;
    n.connect(e.nf); e.nf.connect(e.ng); e.ng.connect(this.master);
    for (const o of [e.o1, e.o2, e.o3, e.mod, e.wh, e.wh2]) o.start();
    cn.start(0, 0.7); // decale : bruit non correle avec le roulement
    n.start();
  }

  engine(speed, throttle, mode, paused) {
    if (!this.ready || !this.eng) return;
    const e = this.eng, t = this.ctx.currentTime, kmh = Math.abs(speed) * 3.6;
    const on = this.enabled && !paused;
    const duck = this.busy ? 0.45 : 1; // le moteur s'efface pendant une annonce
    if (mode === 'bus') {
      // boite automatique a 4 rapports : le regime monte puis retombe a chaque passage
      const bands = [0, 16, 30, 45, 70];
      let gi = 0;
      while (gi < 3 && kmh > bands[gi + 1]) gi++;
      const frac = Math.min(1, (kmh - bands[gi]) / (bands[gi + 1] - bands[gi]));
      const rpm = 650 + throttle * 250 + frac * (gi === 0 ? 1100 : 750) * (0.7 + 0.3 * throttle) + (gi > 0 ? 450 : 0);
      const f0 = rpm / 20; // frequence d'allumage d'un 6 cylindres 4 temps
      e.o1.frequency.setTargetAtTime(f0, t, 0.08);
      e.o2.frequency.setTargetAtTime(f0 * 2.01, t, 0.08);
      e.o3.frequency.setTargetAtTime(f0 * 0.5, t, 0.08);
      e.mod.frequency.setTargetAtTime(f0, t, 0.08);
      e.lp.frequency.setTargetAtTime(700 + throttle * 1600 + kmh * 8, t, 0.15);
      e.g.gain.setTargetAtTime(on ? (0.11 + throttle * 0.13) * duck : 0, t, 0.1);
      e.cg.gain.setTargetAtTime(on ? (0.05 + throttle * 0.09) * duck : 0, t, 0.1);
      const fw = 200 + kmh * 20;
      e.wh.frequency.setTargetAtTime(fw, t, 0.1);
      e.wh2.frequency.setTargetAtTime(fw * 3, t, 0.1);
      e.wg.gain.setTargetAtTime(on ? Math.min(0.02, kmh * 0.0006) * (0.4 + throttle) : 0, t, 0.1);
    } else {
      // tram : pas de diesel, ventilation discrete et sifflement des moteurs qui monte avec la vitesse
      e.o1.frequency.setTargetAtTime(50, t, 0.3);
      e.o2.frequency.setTargetAtTime(100, t, 0.3);
      e.o3.frequency.setTargetAtTime(25, t, 0.3);
      e.lp.frequency.setTargetAtTime(500, t, 0.3);
      e.g.gain.setTargetAtTime(on ? 0.025 : 0, t, 0.2);
      e.cg.gain.setTargetAtTime(0, t, 0.2);
      const fw = 140 + kmh * 30;
      e.wh.frequency.setTargetAtTime(fw, t, 0.1);
      e.wh2.frequency.setTargetAtTime(fw * 2.5, t, 0.1);
      e.wg.gain.setTargetAtTime(on ? Math.min(0.07, 0.01 + kmh * 0.002) * (0.4 + throttle) * duck : 0, t, 0.1);
    }
    e.nf.frequency.setTargetAtTime(300 + kmh * 35, t, 0.2);
    e.ng.gain.setTargetAtTime(on ? Math.min(0.16, kmh * 0.0035) * duck : 0, t, 0.2);
  }

  tone(freq, dur, { type = 'sine', vol = 0.15, delay = 0, slide = 0 } = {}) {
    if (!this.ready || !this.enabled) return;
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.linearRampToValueAtTime(freq + slide, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  noise(dur, { freq = 2000, q = 0.7, vol = 0.2, type = 'bandpass', delay = 0 } = {}) {
    if (!this.ready || !this.enabled) return;
    const c = this.ctx, t = c.currentTime + delay;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t); s.stop(t + dur + 0.05);
  }

  doors(open) {
    this.noise(0.7, { freq: 2600, q: 0.5, vol: 0.3 });
    if (open) { this.tone(988, 0.35, { vol: 0.16, delay: 0.05 }); this.tone(784, 0.5, { vol: 0.16, delay: 0.35 }); }
    else for (let i = 0; i < 4; i++) this.tone(1175, 0.12, { vol: 0.12, delay: i * 0.22 });
  }
  bell() { this.tone(1568, 0.6, { vol: 0.2 }); this.tone(2093, 0.4, { vol: 0.08 }); }
  tramGong() { for (const d of [0, 0.45]) { this.tone(523, 1.1, { vol: 0.28, delay: d }); this.tone(784, 0.9, { vol: 0.14, delay: d }); } }
  crash() { this.noise(0.6, { freq: 400, q: 0.3, vol: 0.7, type: 'lowpass' }); this.tone(90, 0.4, { type: 'square', vol: 0.25, slide: -40 }); }
  tick() { this.noise(0.03, { freq: 3000, vol: 0.2 }); }
  ui() { this.tone(660, 0.08, { vol: 0.1 }); }
  ding() { this.tone(1320, 0.25, { vol: 0.14 }); }

  horn(on) {
    if (!this.ready) return;
    const c = this.ctx;
    if (on && !this.hornNodes) {
      const g = c.createGain(); g.gain.value = this.enabled ? 0.16 : 0;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1500;
      const a = c.createOscillator(), b = c.createOscillator();
      a.type = b.type = 'square'; a.frequency.value = 349; b.frequency.value = 440;
      a.connect(f); b.connect(f); f.connect(g); g.connect(this.master);
      a.start(); b.start();
      this.hornNodes = { a, b, g };
    } else if (!on && this.hornNodes) {
      const { a, b, g } = this.hornNodes;
      g.gain.setTargetAtTime(0, c.currentTime, 0.03);
      a.stop(c.currentTime + 0.15); b.stop(c.currentTime + 0.15);
      this.hornNodes = null;
    }
  }

  // Phrase d'un personnage : ne coupe jamais une annonce en cours (renvoie false si la voix est occupee).
  chat(text, pitch = 1) {
    if (!this.enabled || this.busy || !window.speechSynthesis || speechSynthesis.speaking || speechSynthesis.pending) return false;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'fr-FR';
      if (this.voice) u.voice = this.voice;
      u.pitch = pitch; u.rate = 1.0; u.volume = Math.min(1, this.volume / 8) * 0.85;
      speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }

  say(text) {
    if (!this.enabled || !window.speechSynthesis) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'fr-FR';
      if (this.voice) u.voice = this.voice;
      u.rate = 0.95; u.volume = Math.min(1, this.volume / 7);
      speechSynthesis.speak(u);
    } catch (e) { /* synthese indisponible */ }
  }
}
