import { clamp } from '../core/util.js';

// Efectos de sonido sintetizados + utilidades compartidas (oyente y ruido).
//
// Cada sonido de SOUNDS es una función fn(voz, t0, opciones) que construye su propio
// grafo de nodos y devuelve su duración en segundos.
//   prio  1-5: prioridad al sustituir voces cuando se llega al límite
//   cd        : segundos mínimos entre dos reproducciones del mismo sonido
//   max       : reproducciones simultáneas máximas del mismo sonido
//   range     : metros a los que deja de oírse (0 = no espacial)
//   bus       : 'sfx' (mundo, se silencia en pausa) o 'ui' (menús)

// ---------- Oyente ----------
export class Listener {
  constructor() {
    this.x = 0;
    this.z = 0;
    this.yaw = 0;
    this.vx = 0;
    this.vz = 0;
  }

  set(x, z, yaw, vx, vz) {
    this.x = x;
    this.z = z;
    this.yaw = yaw || 0;
    this.vx = vx || 0;
    this.vz = vz || 0;
  }

  // Rellena out {gain, pan, dist}. range = metros de alcance.
  // Con la cámara mirando a +Z, la derecha de la pantalla es -X.
  spatial(x, z, range, out) {
    const dx = x - this.x;
    const dz = z - this.z;
    const d = Math.hypot(dx, dz);
    out.dist = d;
    if (d >= range) {
      out.gain = 0;
      out.pan = 0;
      return out;
    }
    const near = 10;
    const t = d <= near ? 1 : 1 - (d - near) / (range - near);
    out.gain = t * t;
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    const lateral = dx * -c + dz * s;
    out.pan = clamp(lateral / 28, -1, 1) * 0.85;
    return out;
  }

  // Factor de tono por efecto Doppler (exagerado a propósito). >1 = se acerca.
  doppler(x, z, vx, vz, k = 3) {
    const dx = this.x - x;
    const dz = this.z - z;
    const d = Math.hypot(dx, dz);
    if (d < 1) return 1;
    const vr = ((vx - this.vx) * dx + (vz - this.vz) * dz) / d;
    return clamp(1 + (k * vr) / 343, 0.8, 1.3);
  }
}

// ---------- Ruido ----------
export function makeNoiseBuffers(ctx) {
  const len = Math.floor(ctx.sampleRate * 4);
  const white = ctx.createBuffer(1, len, ctx.sampleRate);
  const brown = ctx.createBuffer(1, len, ctx.sampleRate);
  const w = white.getChannelData(0);
  const b = brown.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const r = Math.random() * 2 - 1;
    w[i] = r;
    last = (last + 0.02 * r) / 1.02;
    b[i] = last * 3.5;
  }
  return { white, brown };
}

// ---------- Voz ----------
class Voice {
  constructor(sfx, dest, vol, pan) {
    const ctx = sfx.ctx;
    this.ctx = ctx;
    this.noise = sfx.noise;
    this.out = ctx.createGain();
    this.out.gain.value = vol;
    this.panNode = null;
    if (pan && ctx.createStereoPanner) {
      this.panNode = ctx.createStereoPanner();
      this.panNode.pan.value = pan;
      this.out.connect(this.panNode);
      this.panNode.connect(dest);
    } else {
      this.out.connect(dest);
    }
    this.pending = 0;
    this.dead = false;
  }

  _track(node) {
    this.pending++;
    node.onended = () => {
      this.pending--;
      if (this.pending <= 0) this.dispose();
    };
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    try {
      this.out.disconnect();
      if (this.panNode) this.panNode.disconnect();
    } catch (e) {
      /* ya desconectado */
    }
  }

  kill() {
    if (this.dead) return;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.015);
  }

  _env(g, t0, dur, peak, attack) {
    const a = Math.max(0.001, Math.min(attack, dur * 0.5));
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  }

  // Tono con barrido de frecuencia f0 -> f1 y envolvente.
  tone(type, f0, f1, t0, dur, peak, attack = 0.004) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    const g = ctx.createGain();
    this._env(g, t0, dur, peak, attack);
    o.connect(g);
    g.connect(this.out);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
    this._track(o);
    return g;
  }

  // Ráfaga de ruido filtrado. kind: 'white' | 'brown'. ftype: 'bandpass' | 'lowpass' | 'highpass'.
  // El volumen se compensa según el ancho de banda para que "peak" sea una sonoridad comparable a un tono.
  burst(kind, ftype, f0, f1, q, t0, dur, peak, attack = 0.003) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = kind === 'brown' ? this.noise.brown : this.noise.white;
    const f = ctx.createBiquadFilter();
    f.type = ftype;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);

    const ny = ctx.sampleRate / 2;
    const fm = Math.sqrt(f0 * f1);
    let frac = ftype === 'bandpass' ? fm / q / ny : ftype === 'lowpass' ? fm / ny : 1 - fm / ny;
    frac = clamp(frac, 0.004, 1);
    const comp = kind === 'brown' ? 1.2 : clamp(0.6 / Math.sqrt(frac), 1, 9);

    const g = ctx.createGain();
    this._env(g, t0, dur, peak * comp, attack);
    src.connect(f);
    f.connect(g);
    g.connect(this.out);
    const off = Math.max(0, Math.min(Math.random(), 3.8 - dur));
    src.start(t0, off, dur + 0.02);
    this._track(src);
    return g;
  }
}

const rnd = (a, b) => a + Math.random() * (b - a);

function S(prio, cd, max, range, bus, fn) {
  return { prio, cd, max, range, bus, fn };
}

// ---------- Catálogo de sonidos ----------
export const SOUNDS = {
  // ----- Menús -----
  click: S(5, 0.03, 3, 0, 'ui', (v, t) => {
    v.tone('triangle', 1500, 1000, t, 0.05, 0.5);
    v.tone('sine', 3200, 2600, t, 0.03, 0.15, 0.001);
    return 0.08;
  }),
  back: S(5, 0.05, 2, 0, 'ui', (v, t) => {
    v.tone('triangle', 900, 520, t, 0.1, 0.45);
    return 0.12;
  }),
  open: S(5, 0.08, 2, 0, 'ui', (v, t) => {
    v.burst('white', 'bandpass', 600, 2400, 1.2, t, 0.18, 0.18, 0.03);
    v.tone('sine', 520, 780, t, 0.16, 0.35, 0.01);
    return 0.22;
  }),
  select: S(5, 0.08, 2, 0, 'ui', (v, t) => {
    v.tone('sine', 880, 880, t, 0.12, 0.4);
    v.tone('sine', 1320, 1320, t + 0.07, 0.18, 0.4);
    v.tone('triangle', 1760, 1760, t + 0.07, 0.1, 0.12);
    return 0.3;
  }),
  tab: S(5, 0.03, 2, 0, 'ui', (v, t) => {
    v.tone('square', 2200, 1800, t, 0.025, 0.15, 0.001);
    return 0.05;
  }),
  buy: S(5, 0.2, 1, 0, 'ui', (v, t) => {
    v.burst('white', 'highpass', 3500, 3500, 0.7, t, 0.05, 0.4, 0.001);
    v.tone('sine', 1318, 1318, t + 0.05, 0.28, 0.4);
    v.tone('sine', 1760, 1760, t + 0.12, 0.3, 0.4);
    v.tone('sine', 2637, 2637, t + 0.2, 0.55, 0.3);
    v.tone('triangle', 3951, 3951, t + 0.2, 0.35, 0.08);
    return 0.8;
  }),
  deny: S(5, 0.15, 1, 0, 'ui', (v, t) => {
    v.tone('sawtooth', 160, 120, t, 0.14, 0.3);
    v.tone('sawtooth', 150, 110, t + 0.17, 0.18, 0.3);
    return 0.4;
  }),
  pause: S(5, 0.1, 1, 0, 'ui', (v, t) => {
    v.tone('triangle', 700, 500, t, 0.1, 0.35);
    return 0.15;
  }),
  resume: S(5, 0.1, 1, 0, 'ui', (v, t) => {
    v.tone('triangle', 500, 700, t, 0.1, 0.35);
    return 0.15;
  }),

  // ----- Recompensas y misiones -----
  coin: S(4, 0.06, 2, 0, 'ui', (v, t) => {
    v.tone('sine', 1568, 1568, t, 0.09, 0.35);
    v.tone('sine', 2093, 2093, t + 0.07, 0.3, 0.4);
    return 0.4;
  }),
  reward_big: S(5, 0.3, 1, 0, 'ui', (v, t) => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => {
      v.tone('triangle', f, f, t + i * 0.07, 0.35, 0.3);
      v.tone('sine', f * 2, f * 2, t + i * 0.07, 0.2, 0.1);
    });
    v.burst('white', 'highpass', 6000, 6000, 0.5, t + 0.3, 0.4, 0.08, 0.05);
    return 0.9;
  }),
  mission_start: S(5, 0.3, 1, 0, 'ui', (v, t) => {
    [523, 784, 1047].forEach((f, i) => v.tone('triangle', f, f, t + i * 0.1, 0.18, 0.35));
    return 0.5;
  }),
  mission_done: S(5, 0.3, 1, 0, 'ui', (v, t) => {
    [523, 659, 784, 1047].forEach((f, i) => {
      const d = i === 3 ? 0.7 : 0.22;
      v.tone('triangle', f, f, t + i * 0.11, d, 0.32);
      v.tone('sine', f * 2, f * 2, t + i * 0.11, d, 0.1);
    });
    v.tone('triangle', 1319, 1319, t + 0.33, 0.7, 0.2);
    return 1.1;
  }),
  mission_fail: S(5, 0.3, 1, 0, 'ui', (v, t) => {
    [392, 330, 262].forEach((f, i) => v.tone('triangle', f, f * 0.97, t + i * 0.2, 0.4, 0.35));
    return 0.9;
  }),
  tick: S(3, 0.1, 1, 0, 'ui', (v, t) => {
    v.tone('square', 1000, 1000, t, 0.05, 0.18, 0.001);
    return 0.08;
  }),
  game_over: S(5, 1, 1, 0, 'ui', (v, t) => {
    v.tone('sine', 220, 50, t, 1.3, 0.6, 0.01);
    v.tone('sawtooth', 110, 40, t, 1.3, 0.12, 0.02);
    v.burst('brown', 'lowpass', 400, 60, 0.8, t, 1.2, 0.5, 0.01);
    return 1.5;
  }),

  // ----- Alertas del juego -----
  warning: S(5, 1, 1, 0, 'sfx', (v, t) => {
    for (let i = 0; i < 4; i++) {
      const f = i % 2 ? 349 : 440;
      v.tone('sawtooth', f, f, t + i * 0.24, 0.22, 0.28, 0.01);
    }
    return 1.0;
  }),
  heat_up: S(4, 0.4, 1, 0, 'sfx', (v, t) => {
    v.tone('square', 1400, 1400, t, 0.07, 0.2, 0.002);
    v.tone('square', 1900, 1900, t + 0.1, 0.07, 0.2, 0.002);
    v.burst('white', 'bandpass', 3000, 3000, 0.8, t + 0.18, 0.12, 0.12, 0.01);
    return 0.35;
  }),
  escaped: S(4, 0.5, 1, 0, 'sfx', (v, t) => {
    [392, 523, 659, 784].forEach((f, i) => v.tone('sine', f, f, t + i * 0.1, 0.5, 0.3));
    return 0.9;
  }),
  alarm_low: S(3, 0.3, 1, 0, 'sfx', (v, t) => {
    v.tone('square', 740, 740, t, 0.1, 0.2, 0.003);
    v.tone('square', 740, 740, t + 0.16, 0.1, 0.2, 0.003);
    return 0.3;
  }),

  // ----- Colisiones -----
  hit_light: S(3, 0.06, 3, 170, 'sfx', (v, t, p) => {
    const r = p.rate || 1;
    v.burst('white', 'bandpass', 1800 * r, 900 * r, 1.2, t, 0.12, 0.5, 0.001);
    v.tone('sine', 220 * r, 110 * r, t, 0.1, 0.35, 0.001);
    v.tone('triangle', 1200 * r, 1180 * r, t, 0.1, 0.08, 0.001);
    return 0.15;
  }),
  hit_medium: S(3, 0.08, 3, 190, 'sfx', (v, t, p) => {
    const r = p.rate || 1;
    v.burst('white', 'bandpass', 1400 * r, 400 * r, 1, t, 0.25, 0.7, 0.001);
    v.tone('sine', 150 * r, 55, t, 0.22, 0.8, 0.001);
    [900, 1370, 2210].forEach((f) => v.tone('triangle', f * r, f * r * 0.98, t, 0.3, 0.1, 0.001));
    return 0.35;
  }),
  hit_heavy: S(4, 0.12, 2, 230, 'sfx', (v, t, p) => {
    const r = p.rate || 1;
    v.burst('white', 'bandpass', 900 * r, 250 * r, 0.9, t, 0.45, 0.7, 0.002);
    v.burst('brown', 'lowpass', 300, 60, 0.8, t, 0.5, 1.0, 0.002);
    v.tone('sine', 110 * r, 35, t, 0.45, 0.9, 0.002);
    for (let i = 0; i < 6; i++) {
      v.tone('sine', rnd(3000, 7000), rnd(2500, 6000), t + 0.03 + i * 0.05 + rnd(0, 0.03), 0.08, 0.1, 0.001);
    }
    v.tone('triangle', 700 * r, 660 * r, t, 0.5, 0.15, 0.002);
    return 0.6;
  }),
  scrape: S(1, 0.12, 2, 120, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 2500, 1700, 2.5, t, 0.2, 0.3, 0.01);
    v.burst('white', 'highpass', 4000, 4000, 0.7, t, 0.15, 0.12, 0.01);
    return 0.25;
  }),

  // ----- Objetos destruidos (por material) -----
  prop_plastic: S(2, 0.04, 3, 140, 'sfx', (v, t) => {
    v.tone('sine', 900, 450, t, 0.1, 0.5, 0.002);
    v.burst('white', 'bandpass', 2500, 1800, 1, t, 0.06, 0.25, 0.001);
    return 0.15;
  }),
  prop_wood: S(2, 0.05, 3, 150, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 1300, 700, 1, t, 0.14, 0.6, 0.001);
    v.tone('triangle', 190, 110, t, 0.12, 0.5, 0.001);
    v.burst('white', 'bandpass', 1800, 900, 1.2, t + 0.05, 0.08, 0.4, 0.001);
    return 0.25;
  }),
  prop_metal: S(2, 0.05, 3, 160, 'sfx', (v, t) => {
    [[420, 0.3], [710, 0.2], [1190, 0.12], [1730, 0.08]].forEach((a) => v.tone('sine', a[0], a[0] * 0.99, t, 0.5, a[1], 0.001));
    v.burst('white', 'bandpass', 3000, 3000, 1.5, t, 0.03, 0.3, 0.001);
    return 0.6;
  }),
  prop_stone: S(2, 0.06, 3, 170, 'sfx', (v, t) => {
    v.tone('sine', 95, 45, t, 0.3, 0.8, 0.002);
    v.burst('white', 'bandpass', 500, 200, 0.8, t, 0.3, 0.5, 0.002);
    for (let i = 0; i < 4; i++) {
      v.burst('white', 'bandpass', rnd(1500, 2600), rnd(900, 1500), 1.5, t + 0.08 + i * 0.06 + rnd(0, 0.03), 0.05, 0.2, 0.001);
    }
    return 0.5;
  }),
  prop_tree: S(2, 0.06, 3, 150, 'sfx', (v, t) => {
    v.burst('white', 'highpass', 3000, 6000, 0.7, t, 0.35, 0.3, 0.02);
    v.tone('triangle', 240, 120, t, 0.1, 0.4, 0.001);
    return 0.4;
  }),

  // ----- Explosiones y armas -----
  explosion: S(4, 0.12, 3, 380, 'sfx', (v, t, p) => {
    const k = clamp(p.power || 1, 0.4, 2.2);
    v.tone('sine', 95, 26, t, 0.9 * k, 1.0, 0.005);
    v.burst('brown', 'lowpass', 1100, 70, 0.8, t, 1.5 * Math.min(k, 1.6) + 0.2, 1.0, 0.004);
    v.burst('white', 'bandpass', 3200, 600, 0.9, t, 0.3, 0.7, 0.002);
    for (let i = 0; i < 6; i++) {
      v.burst('white', 'bandpass', rnd(2000, 5000), rnd(900, 2000), 1.5, t + 0.15 + rnd(0, 1.1) * k, 0.06, 0.15, 0.002);
    }
    return 1.6 * k + 0.4;
  }),
  missile_launch: S(4, 0.15, 3, 300, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 500, 3500, 0.8, t, 0.7, 0.6, 0.08);
    v.tone('sine', 130, 55, t, 0.3, 0.6, 0.003);
    v.burst('white', 'highpass', 2500, 2500, 0.6, t + 0.2, 0.5, 0.15, 0.1);
    return 0.8;
  }),
  jet_pass: S(4, 1.5, 2, 500, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 300, 1600, 0.6, t, 1.0, 0.7, 0.5);
    v.burst('white', 'bandpass', 1600, 350, 0.6, t + 0.9, 1.4, 0.6, 0.02);
    v.burst('brown', 'lowpass', 500, 80, 0.8, t + 0.5, 1.6, 0.9, 0.3);
    v.tone('sine', 70, 38, t + 0.7, 1.0, 0.5, 0.1);
    return 2.4;
  }),
  emp_blast: S(4, 0.3, 1, 200, 'sfx', (v, t) => {
    v.tone('sine', 300, 40, t, 0.8, 0.8, 0.003);
    v.burst('white', 'bandpass', 6000, 300, 1, t, 0.6, 0.5, 0.002);
    v.tone('sine', 1800, 200, t, 0.7, 0.2, 0.003);
    return 0.9;
  }),

  // ----- Nitro, turbo y motor -----
  nitro_on: S(4, 0.15, 1, 0, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 600, 3500, 0.7, t, 0.5, 0.6, 0.05);
    v.tone('sine', 140, 320, t, 0.4, 0.35, 0.01);
    return 0.55;
  }),
  nitro_off: S(3, 0.15, 1, 0, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 3000, 800, 0.8, t, 0.25, 0.35, 0.005);
    return 0.3;
  }),
  blowoff: S(2, 0.6, 1, 0, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 4200, 1500, 1.2, t, 0.3, 0.35, 0.01);
    return 0.35;
  }),
  shift_pop: S(1, 0.15, 1, 0, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 1000, 500, 1.5, t, 0.05, 0.25, 0.001);
    v.tone('sine', 130, 80, t, 0.07, 0.2, 0.001);
    return 0.1;
  }),

  // ----- Objetos recogidos -----
  pickup_turbo: S(5, 0.1, 1, 0, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 400, 4200, 0.8, t, 0.45, 0.5, 0.05);
    v.tone('triangle', 220, 880, t, 0.4, 0.25, 0.02);
    return 0.5;
  }),
  pickup_shield: S(5, 0.1, 1, 0, 'sfx', (v, t) => {
    [660, 663, 990, 994].forEach((f) => v.tone('sine', f, f, t, 0.85, 0.18, 0.06));
    v.tone('sine', 1320, 1320, t + 0.2, 0.5, 0.08, 0.05);
    return 0.9;
  }),
  pickup_repair: S(5, 0.1, 1, 0, 'sfx', (v, t) => {
    for (let i = 0; i < 4; i++) v.burst('white', 'bandpass', 3500, 3500, 2, t + i * 0.05, 0.025, 0.4, 0.001);
    v.tone('sine', 880, 880, t + 0.22, 0.3, 0.35);
    v.tone('sine', 1175, 1175, t + 0.32, 0.4, 0.35);
    return 0.8;
  }),
  pickup_emp: S(5, 0.1, 1, 0, 'sfx', (v, t) => {
    v.tone('sawtooth', 2400, 80, t, 0.35, 0.35, 0.002);
    v.burst('white', 'bandpass', 4000, 1500, 2, t, 0.3, 0.35, 0.002);
    v.burst('white', 'bandpass', 5000, 2000, 2, t + 0.12, 0.08, 0.25, 0.001);
    v.burst('white', 'bandpass', 4500, 1800, 2, t + 0.2, 0.06, 0.25, 0.001);
    return 0.4;
  }),
  pickup_invuln: S(5, 0.1, 1, 0, 'sfx', (v, t) => {
    [523, 659, 784, 1047, 1319].forEach((f, i) => v.tone('triangle', f, f, t + i * 0.06, 0.3, 0.3));
    v.burst('white', 'highpass', 6500, 6500, 0.5, t + 0.25, 0.4, 0.08, 0.05);
    return 0.7;
  }),
  pickup_money: S(5, 0.05, 2, 0, 'sfx', (v, t) => {
    v.tone('sine', 1568, 1568, t, 0.09, 0.35);
    v.tone('sine', 2093, 2093, t + 0.07, 0.3, 0.4);
    v.tone('sine', 1568, 1568, t + 0.14, 0.09, 0.25);
    v.tone('sine', 2637, 2637, t + 0.21, 0.35, 0.3);
    return 0.6;
  }),
  pickup_nitro: S(5, 0.1, 1, 0, 'sfx', (v, t) => {
    v.burst('white', 'bandpass', 800, 5000, 0.8, t, 0.3, 0.5, 0.03);
    v.tone('sine', 200, 100, t + 0.15, 0.15, 0.5);
    v.tone('triangle', 500, 1500, t, 0.25, 0.15);
    return 0.4;
  }),
  powerup_end: S(3, 0.2, 1, 0, 'sfx', (v, t) => {
    v.tone('sine', 700, 350, t, 0.25, 0.3, 0.005);
    v.tone('sine', 500, 250, t + 0.14, 0.25, 0.25, 0.005);
    return 0.45;
  })
};

// ---------- Motor de efectos ----------
export class SfxEngine {
  // buses: { sfx: AudioNode, ui: AudioNode }
  constructor(ctx, buses, noise, listener) {
    this.ctx = ctx;
    this.buses = buses;
    this.noise = noise;
    this.listener = listener;
    this.active = [];
    this.last = {};
    this.maxVoices = 20;
    this.force = false;      // solo para las pruebas con contexto sin conexión
    this.lastError = '';
    this._s = { gain: 0, pan: 0, dist: 0 };
  }

  setMaxVoices(n) {
    this.maxVoices = Math.max(4, n | 0);
  }

  _prune(now) {
    const a = this.active;
    for (let i = a.length - 1; i >= 0; i--) if (a[i].end <= now) a.splice(i, 1);
  }

  // opts: { x, z (posición, para sonido espacial), vol, rate (tono), power (intensidad) }
  play(name, opts) {
    const def = SOUNDS[name];
    if (!def) return false;
    const ctx = this.ctx;
    if (!this.force && ctx.state !== 'running') return false;
    const o = opts || {};
    const now = ctx.currentTime;

    const last = this.last[name];
    if (last !== undefined && now - last < def.cd) return false;

    let vol = o.vol !== undefined ? o.vol : 1;
    let pan = 0;
    if (def.range > 0 && o.x !== undefined) {
      const s = this.listener.spatial(o.x, o.z, def.range, this._s);
      if (s.gain < 0.008) return false;
      vol *= s.gain;
      pan = s.pan;
    }

    this._prune(now);
    const act = this.active;
    let same = 0;
    for (let i = 0; i < act.length; i++) if (act[i].name === name) same++;
    if (same >= def.max) return false;

    if (act.length >= this.maxVoices) {
      let victim = -1;
      for (let i = 0; i < act.length; i++) {
        const e = act[i];
        if (e.prio > def.prio) continue;
        if (victim < 0 || e.prio < act[victim].prio || (e.prio === act[victim].prio && e.end < act[victim].end)) victim = i;
      }
      if (victim < 0) return false;
      act[victim].voice.kill();
      act.splice(victim, 1);
    }

    const dest = this.buses[def.bus] || this.buses.sfx;
    const v = new Voice(this, dest, vol, pan);
    let dur = 0.3;
    try {
      dur = def.fn(v, now + 0.005, o) || 0.3;
    } catch (e) {
      this.lastError = name + ': ' + (e && e.message ? e.message : e);
      v.dispose();
      console.warn('[Audio] Error construyendo el sonido', this.lastError);
      return false;
    }
    this.last[name] = now;
    act.push({ name, prio: def.prio, end: now + dur + 0.05, voice: v });
    return true;
  }

  clear() {
    for (const e of this.active) e.voice.kill();
    this.active.length = 0;
  }
  }
