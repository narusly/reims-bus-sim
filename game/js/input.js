// Manette (PS5 DualSense via l'API Gamepad de Chrome/Edge) + clavier (ZQSD / fleches).
//
// Mapping « standard » (Chrome/Edge, manette branchee en USB ou Bluetooth) :
//   boutons 0 Croix, 1 Rond, 2 Carre, 3 Triangle, 4 L1, 5 R1, 6 L2, 7 R2, 8 Create, 9 Options,
//   10 L3, 11 R3, 12-15 croix directionnelle (haut, bas, gauche, droite), 16 PS, 17 pave tactile
//   axes 0/1 stick gauche, 2/3 stick droit.
// Si le navigateur ne reconnait pas la manette (mapping vide), on applique la disposition DirectInput
// de la DualSense : 0 Carre, 1 Croix, 2 Rond, 3 Triangle, 4 L1, 5 R1, 6 L2, 7 R2, 8 Create, 9 Options,
// 10 L3, 11 R3, 12 PS, 13 pave ; axes 0/1 stick G, 2 stick D X, 3 L2, 4 R2, 5 stick D Y.

const RAW_TO_STD = { 0: 2, 1: 0, 2: 1, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, 11: 11, 12: 16, 13: 17 };

export const ACTIONS = {
  doors: { pad: 0, keys: ['Space'] },
  horn: { pad: 1, keys: ['KeyK'] },
  reverse: { pad: 2, keys: ['KeyR'] },
  camera: { pad: 3, keys: ['KeyC'] },
  blinkL: { pad: 4, keys: ['KeyQ'] },   // touche A sur un clavier AZERTY
  blinkR: { pad: 5, keys: ['KeyE'] },
  reset: { pad: 8, keys: ['Backspace'] },
  pause: { pad: 9, keys: ['Escape', 'KeyP'] },
  guide: { pad: 12, keys: ['KeyG'] },
  music: { pad: 13, keys: ['Semicolon', 'KeyM'] }, // touche M sur un clavier AZERTY (et QWERTY)
  up: { pad: 12, keys: ['ArrowUp'] },
  down: { pad: 13, keys: ['ArrowDown'] },
  left: { pad: 14, keys: ['ArrowLeft'] },
  right: { pad: 15, keys: ['ArrowRight'] },
  ok: { pad: 0, keys: ['Enter', 'Space'] },
  back: { pad: 1, keys: ['Escape'] },
  hud: { pad: 17, keys: ['KeyH'] },
};

export class Input {
  constructor() {
    this.keys = new Set();
    this.prevButtons = [];
    this.pressed = new Set();
    this.state = { throttle: 0, brake: 0, steer: 0, lookX: 0, lookY: 0 };
    this.kb = { throttle: 0, brake: 0, steer: 0 };
    this.pad = null;
    this.padName = '';
    this.mapping = '';
    this.lastPadButtons = [];
    this.lastPadAxes = [];
    this.keyPresses = new Set();
    addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) this.keyPresses.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', (e) => { this.padName = e.gamepad.id; });
  }

  getPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  update(dt) {
    this.pressed.clear();
    const p = this.getPad();
    this.pad = p;
    let buttons = [], axes = [0, 0, 0, 0], l2 = 0, r2 = 0;
    if (p) {
      this.padName = p.id;
      this.mapping = p.mapping;
      if (p.mapping === 'standard') {
        buttons = p.buttons.map((b) => b.value > 0.5 || b.pressed);
        l2 = p.buttons[6]?.value || 0;
        r2 = p.buttons[7]?.value || 0;
        axes = [p.axes[0] || 0, p.axes[1] || 0, p.axes[2] || 0, p.axes[3] || 0];
      } else {
        for (const [raw, std] of Object.entries(RAW_TO_STD)) buttons[std] = !!p.buttons[raw]?.pressed;
        // gachettes en axe -1..1 (repos a -1 ; certaines versions renvoient 0 avant la 1re pression)
        const ax = (i) => (p.axes[i] === undefined ? -1 : p.axes[i]);
        l2 = (ax(3) + 1) / 2; r2 = (ax(4) + 1) / 2;
        if (p.axes[3] === 0 && !this.l2Seen) l2 = 0; else this.l2Seen = true;
        if (p.axes[4] === 0 && !this.r2Seen) r2 = 0; else this.r2Seen = true;
        axes = [p.axes[0] || 0, p.axes[1] || 0, p.axes[2] || 0, p.axes[5] || 0];
        // croix directionnelle en « hat switch » sur l'axe 9
        const hat = p.axes[9];
        if (hat !== undefined && hat >= -1.01 && hat <= 1.01) {
          const d = Math.round((hat + 1) * 3.5);
          buttons[12] = d === 0 || d === 1 || d === 7;
          buttons[15] = d >= 1 && d <= 3;
          buttons[13] = d >= 3 && d <= 5;
          buttons[14] = d >= 5 && d <= 7;
        }
      }
      buttons.forEach((b, i) => { if (b && !this.prevButtons[i]) this.pressed.add(`pad${i}`); });
      this.prevButtons = buttons;
      this.lastPadButtons = buttons;
      this.lastPadAxes = [...p.axes];
    }
    for (const k of this.keyPresses) this.pressed.add(k);
    this.keyPresses.clear();

    // Clavier : rampes progressives pour imiter les pedales
    const k = this.keys, kb = this.kb;
    const up = k.has('KeyW') || k.has('ArrowUp'), down = k.has('KeyS') || k.has('ArrowDown');
    const left = k.has('KeyA') || k.has('ArrowLeft'), right = k.has('KeyD') || k.has('ArrowRight');
    kb.throttle = up ? Math.min(1, kb.throttle + dt * 1.6) : Math.max(0, kb.throttle - dt * 4);
    kb.brake = down ? Math.min(1, kb.brake + dt * 1.6) : Math.max(0, kb.brake - dt * 5);
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    kb.steer += Math.sign(target - kb.steer) * Math.min(Math.abs(target - kb.steer), dt * (target === 0 ? 3 : 1.4));

    const dead = (v, d = 0.08) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
    const sx = dead(axes[0]);
    const st = this.state;
    st.throttle = Math.max(kb.throttle, r2 > 0.03 ? r2 : 0);
    st.brake = Math.max(kb.brake, l2 > 0.03 ? l2 : 0);
    st.steer = Math.abs(sx) > Math.abs(kb.steer) ? Math.sign(sx) * sx * sx * 0.65 + sx * 0.35 : kb.steer;
    st.lookX = dead(axes[2], 0.15);
    st.lookY = dead(axes[3], 0.15);
    st.menuY = dead(axes[1], 0.5);
    st.menuX = dead(axes[0], 0.5);
    return st;
  }

  was(action) {
    const a = ACTIONS[action];
    if (!a) return false;
    if (this.pressed.has(`pad${a.pad}`)) return true;
    return a.keys.some((k) => this.pressed.has(k));
  }

  held(action) {
    const a = ACTIONS[action];
    return !!this.lastPadButtons[a.pad] && !!this.pad || a.keys.some((k) => this.keys.has(k));
  }

  rumble(strong = 0.8, weak = 0.6, duration = 250) {
    try {
      this.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration, strongMagnitude: strong, weakMagnitude: weak });
    } catch (e) { /* vibration non prise en charge */ }
  }
}
