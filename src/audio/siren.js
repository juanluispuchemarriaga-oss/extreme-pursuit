import { damp } from '../core/util.js';

// Sirenas de policía y motores aéreos (helicópteros, jets y misiles).
//
// Un "banco" tiene un número fijo de voces y las asigna a los elementos más cercanos
// (los que más se oyen). Al cambiar de elemento, la voz antigua se apaga antes de reasignarse,
// así no hay clics. Cada banco tiene su propio alcance y efecto Doppler.

// ---------- Voz base ----------
class BaseVoice {
  constructor(ctx, dest, vol) {
    this.ctx = ctx;
    this.vol = vol;
    this.item = null;
    this.level = 0;
    this.cur = null;
    this.srcs = [];
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (this.pan) {
      this.out.connect(this.pan);
      this.pan.connect(dest);
    } else {
      this.out.connect(dest);
    }
  }

  osc(type, f) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.start();
    this.srcs.push(o);
    return o;
  }

  loop(buf) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(0, Math.random() * (buf.duration - 0.1));
    this.srcs.push(s);
    return s;
  }

  gain(v) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  filter(type, f, q) {
    const x = this.ctx.createBiquadFilter();
    x.type = type;
    x.frequency.value = f;
    x.Q.value = q;
    return x;
  }

  assign(it) {
    this.item = it;
    this.level = 0;
  }

  tick(dt, c) {
    this.level = damp(this.level, c.gain, 12, dt);
    this.out.gain.value = this.level * this.vol;
    if (this.pan) this.pan.pan.value = c.pan;
    this.run(dt, c);
  }

  fade(dt) {
    if (!this.item) return;
    this.level = damp(this.level, 0, 9, dt);
    this.out.gain.value = this.level * this.vol;
    if (this.level < 0.003) {
      this.level = 0;
      this.out.gain.value = 0;
      this.item = null;
    }
  }

  run() { /* lo define cada voz */ }

  dispose() {
    for (const s of this.srcs) {
      try { s.stop(); } catch (e) { /* ya parado */ }
    }
    try {
      this.out.disconnect();
      if (this.pan) this.pan.disconnect();
    } catch (e) { /* ya desconectado */ }
  }
}

// ---------- Banco de voces ----------
class Bank {
  constructor(voices, range, accessor) {
    this.voices = voices;
    this.range = range;
    this.accessor = accessor;
    this.limit = voices.length;
    this._c = [];
    this._s = { gain: 0, pan: 0, dist: 0 };
    this._a = { x: 0, z: 0, vx: 0, vz: 0 };
  }

  update(dt, items, listener) {
    const S = this._s;
    const A = this._a;
    const list = this._c;
    const voices = this.voices;
    let n = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!this.accessor(it, A)) continue;
      listener.spatial(A.x, A.z, this.range, S);
      if (S.gain < 0.004) continue;
      let c = list[n];
      if (!c) {
        c = { it: null, gain: 0, pan: 0, dop: 1, x: 0, z: 0, vx: 0, vz: 0 };
        list[n] = c;
      }
      n++;
      c.it = it;
      c.gain = S.gain;
      c.pan = S.pan;
      c.x = A.x;
      c.z = A.z;
      c.vx = A.vx;
      c.vz = A.vz;
      c.dop = listener.doppler(A.x, A.z, A.vx, A.vz);
    }

    // Orden por volumen, de mayor a menor
    for (let i = 1; i < n; i++) {
      const c = list[i];
      let j = i - 1;
      while (j >= 0 && list[j].gain < c.gain) {
        list[j + 1] = list[j];
        j--;
      }
      list[j + 1] = c;
    }

    const lim = Math.min(this.limit, voices.length, n);
    for (let k = 0; k < voices.length; k++) voices[k].cur = null;

    // 1) Mantener las voces ya asignadas
    for (let i = 0; i < lim; i++) {
      const c = list[i];
      for (let k = 0; k < voices.length; k++) {
        if (voices[k].item === c.it) { voices[k].cur = c; break; }
      }
    }
    // 2) Asignar los nuevos a voces libres (o ya apagadas)
    for (let i = 0; i < lim; i++) {
      const c = list[i];
      let has = false;
      for (let k = 0; k < voices.length; k++) if (voices[k].cur === c) { has = true; break; }
      if (has) continue;
      for (let k = 0; k < voices.length; k++) {
        const v = voices[k];
        if (v.cur === null && (v.item === null || v.level < 0.02)) {
          v.assign(c.it);
          v.cur = c;
          break;
        }
      }
    }
    // 3) Actualizar
    for (let k = 0; k < voices.length; k++) {
      const v = voices[k];
      if (v.cur) v.tick(dt, v.cur);
      else v.fade(dt);
    }
  }

  dispose() {
    for (const v of this.voices) v.dispose();
  }
}

// ---------- Sirenas ----------
function tri(x) {
  return x < 0.5 ? x * 2 : 2 - x * 2;
}

function sirenFreq(kind, t, ph) {
  switch (kind) {
    case 'fast':
      return 680 + 720 * tri(((t / 0.34) + ph) % 1);
    case 'special':
      return 700 + 700 * tri(((t / 0.55) + ph) % 1);
    case 'armored':
      return ((t / 0.9) + ph) % 1 < 0.5 ? 740 : 920;
    case 'swat':
      return 620 + 730 * tri(((t / 3.0) + ph) % 1);
    default:
      return 620 + 730 * tri(((t / 4.2) + ph) % 1);
  }
}

class SirenVoice extends BaseVoice {
  constructor(ctx, dest) {
    super(ctx, dest, 0.15);
    this.time = 0;
    this.f = 800;
    this.o = this.osc('sawtooth', 800);
    const lp = this.filter('lowpass', 2400, 0.8);
    const hp = this.filter('highpass', 500, 0.7);
    this.o.connect(lp);
    lp.connect(hp);
    hp.connect(this.out);
  }

  run(dt, c) {
    const u = c.it;
    if (u._sp === undefined) u._sp = Math.random();
    const target = sirenFreq(u.kind, this.time, u._sp);
    this.f = damp(this.f, target, 45, dt);
    this.o.frequency.value = this.f * c.dop;
  }
}

function accUnit(u, o) {
  const v = u.v;
  if (!v || v.destroyed || v.disabled > 0) return false;
  o.x = v.x;
  o.z = v.z;
  o.vx = v.vx;
  o.vz = v.vz;
  return true;
}

export class SirenBank extends Bank {
  constructor(ctx, dest, n) {
    const vs = [];
    for (let i = 0; i < n; i++) vs.push(new SirenVoice(ctx, dest));
    super(vs, 150, accUnit);
    this.time = 0;
  }

  // units = police.units
  update(dt, units, listener) {
    this.time += dt;
    for (let i = 0; i < this.voices.length; i++) this.voices[i].time = this.time;
    super.update(dt, units, listener);
  }
}

// ---------- Helicópteros ----------
class HeliVoice extends BaseVoice {
  constructor(ctx, dest, noise) {
    super(ctx, dest, 0.9);
    const n = this.loop(noise);
    const lp = this.filter('lowpass', 650, 0.7);
    const pre = this.gain(2.5);
    this.am = this.gain(0.5);
    n.connect(lp);
    lp.connect(pre);
    pre.connect(this.am);
    this.am.connect(this.out);

    // Golpe de pala: diente de sierra invertido sobre la ganancia (ataque seco, caída suave)
    this.lfo = this.osc('sawtooth', 9.5);
    const lg = this.gain(-0.5);
    this.lfo.connect(lg);
    lg.connect(this.am.gain);

    this.thump = this.osc('sine', 58);
    const tg = this.gain(0.8);
    this.thump.connect(tg);
    tg.connect(this.am);

    this.whine = this.osc('sine', 900);
    const wg = this.gain(0.05);
    this.whine.connect(wg);
    wg.connect(this.out);
    this.lp = lp;
  }

  run(dt, c) {
    const attack = c.it.kind === 'attack';
    this.lfo.frequency.value = attack ? 8.2 : 9.8;
    this.thump.frequency.value = attack ? 50 : 58;
    this.whine.frequency.value = (attack ? 760 : 980) * c.dop;
    this.lp.frequency.value = 650 * c.dop;
  }
}

function accHeli(h, o) {
  o.x = h.x;
  o.z = h.z;
  o.vx = h.vx;
  o.vz = h.vz;
  return true;
}

export class HeliBank extends Bank {
  constructor(ctx, dest, noise, n) {
    const vs = [];
    for (let i = 0; i < n; i++) vs.push(new HeliVoice(ctx, dest, noise.white));
    super(vs, 260, accHeli);
  }
}

// ---------- Jets ----------
class JetVoice extends BaseVoice {
  constructor(ctx, dest, noise) {
    super(ctx, dest, 0.8);
    this.bp = this.filter('bandpass', 1100, 0.5);
    const g1 = this.gain(1.0);
    this.loop(noise.white).connect(this.bp);
    this.bp.connect(g1);
    g1.connect(this.out);

    const lp = this.filter('lowpass', 380, 0.8);
    const g2 = this.gain(1.5);
    this.loop(noise.brown).connect(lp);
    lp.connect(g2);
    g2.connect(this.out);

    this.whine = this.osc('sine', 1500);
    const wg = this.gain(0.04);
    this.whine.connect(wg);
    wg.connect(this.out);
  }

  run(dt, c) {
    this.bp.frequency.value = 1100 * c.dop;
    this.whine.frequency.value = 1500 * c.dop;
  }
}

function accJet(j, o) {
  o.x = j.x;
  o.z = j.z;
  o.vx = j.dx * j.speed;
  o.vz = j.dz * j.speed;
  return true;
}

export class JetBank extends Bank {
  constructor(ctx, dest, noise, n) {
    const vs = [];
    for (let i = 0; i < n; i++) vs.push(new JetVoice(ctx, dest, noise));
    super(vs, 440, accJet);
  }
}

// ---------- Misiles ----------
class MissileVoice extends BaseVoice {
  constructor(ctx, dest, noise) {
    super(ctx, dest, 0.7);
    this.bp = this.filter('bandpass', 1800, 0.7);
    const g = this.gain(1.3);
    this.loop(noise.white).connect(this.bp);
    this.bp.connect(g);
    g.connect(this.out);

    this.motor = this.osc('sawtooth', 95);
    const lp = this.filter('lowpass', 400, 0.8);
    const mg = this.gain(0.15);
    this.motor.connect(lp);
    lp.connect(mg);
    mg.connect(this.out);
  }

  run(dt, c) {
    this.bp.frequency.value = 1800 * c.dop;
    this.motor.frequency.value = 95 * c.dop;
  }
}

function accMissile(m, o) {
  o.x = m.x;
  o.z = m.z;
  o.vx = m.dx * m.speed;
  o.vz = m.dz * m.speed;
  return true;
}

export class MissileBank extends Bank {
  constructor(ctx, dest, noise, n) {
    const vs = [];
    for (let i = 0; i < n; i++) vs.push(new MissileVoice(ctx, dest, noise));
    super(vs, 190, accMissile);
  }
  }
