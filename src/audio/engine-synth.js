import { clamp, lerp, damp } from '../core/util.js';

// Motores y neumáticos sintetizados.
//
// Perfil de motor:
//   fpr    explosiones por vuelta del cigüeñal (frecuencia = rpm/60 * fpr)
//   idle/max  régimen en rpm reales
//   saw/sq/harm  mezcla de la onda principal, el subarmónico y la octava
//   cutLo/cutHi  filtro: cerrado al ralentí, abierto con carga y revoluciones
//   lope   irregularidad del ralentí (V8, bicilíndricas, boxer)
//   noise  rugido de admisión, turbo / blower / ev: silbido de turbo, compresor y eléctrico
//   drive  saturación, vol: volumen, det: desafinación de la octava en centésimas
//
// Las claves deben coincidir exactamente con ENGINE_KEYS de catalog.js (lo comprueba selfTestAudio).

export const ENGINE_PROFILES = {
  i4:     { fpr: 2, idle: 850,  max: 6500,  saw: 0.50, sq: 0.30, harm: 0.25, cutLo: 500, cutHi: 4200, lope: 0.04, noise: 0.25, turbo: 0,   blower: 0,   ev: 0,   drive: 1.5, vol: 0.80, det: 0 },
  i4t:    { fpr: 2, idle: 850,  max: 7000,  saw: 0.50, sq: 0.30, harm: 0.28, cutLo: 500, cutHi: 4600, lope: 0.04, noise: 0.28, turbo: 0.6, blower: 0,   ev: 0,   drive: 1.6, vol: 0.85, det: 0 },
  i4d:    { fpr: 2, idle: 750,  max: 4600,  saw: 0.35, sq: 0.55, harm: 0.15, cutLo: 380, cutHi: 2600, lope: 0.14, noise: 0.20, turbo: 0.3, blower: 0,   ev: 0,   drive: 2.2, vol: 0.85, det: 0 },
  i6:     { fpr: 3, idle: 800,  max: 7000,  saw: 0.55, sq: 0.15, harm: 0.30, cutLo: 600, cutHi: 5000, lope: 0.02, noise: 0.22, turbo: 0,   blower: 0,   ev: 0,   drive: 1.4, vol: 0.85, det: 0 },
  i6t:    { fpr: 3, idle: 800,  max: 7200,  saw: 0.55, sq: 0.15, harm: 0.32, cutLo: 600, cutHi: 5200, lope: 0.02, noise: 0.24, turbo: 0.6, blower: 0,   ev: 0,   drive: 1.5, vol: 0.90, det: 0 },
  v6:     { fpr: 3, idle: 800,  max: 7000,  saw: 0.50, sq: 0.25, harm: 0.30, cutLo: 520, cutHi: 4600, lope: 0.08, noise: 0.24, turbo: 0,   blower: 0,   ev: 0,   drive: 1.6, vol: 0.85, det: 0 },
  v6t:    { fpr: 3, idle: 800,  max: 7000,  saw: 0.50, sq: 0.25, harm: 0.32, cutLo: 520, cutHi: 4800, lope: 0.08, noise: 0.26, turbo: 0.55, blower: 0,  ev: 0,   drive: 1.6, vol: 0.90, det: 0 },
  v6h:    { fpr: 3, idle: 800,  max: 6800,  saw: 0.48, sq: 0.22, harm: 0.28, cutLo: 520, cutHi: 4400, lope: 0.06, noise: 0.20, turbo: 0,   blower: 0,   ev: 0.3, drive: 1.5, vol: 0.85, det: 0 },
  v8:     { fpr: 4, idle: 700,  max: 6500,  saw: 0.50, sq: 0.45, harm: 0.20, cutLo: 420, cutHi: 3600, lope: 0.22, noise: 0.30, turbo: 0,   blower: 0,   ev: 0,   drive: 2.0, vol: 1.00, det: 0 },
  v8s:    { fpr: 4, idle: 700,  max: 6800,  saw: 0.50, sq: 0.42, harm: 0.22, cutLo: 420, cutHi: 3800, lope: 0.16, noise: 0.30, turbo: 0,   blower: 0.7, ev: 0,   drive: 2.0, vol: 1.00, det: 0 },
  v8t:    { fpr: 4, idle: 700,  max: 7200,  saw: 0.50, sq: 0.40, harm: 0.24, cutLo: 440, cutHi: 4000, lope: 0.18, noise: 0.30, turbo: 0.5, blower: 0,   ev: 0,   drive: 2.0, vol: 1.00, det: 0 },
  v8h:    { fpr: 4, idle: 700,  max: 6800,  saw: 0.48, sq: 0.38, harm: 0.22, cutLo: 430, cutHi: 3800, lope: 0.14, noise: 0.25, turbo: 0,   blower: 0,   ev: 0.35, drive: 1.9, vol: 0.95, det: 0 },
  v10:    { fpr: 5, idle: 900,  max: 8800,  saw: 0.60, sq: 0.20, harm: 0.40, cutLo: 700, cutHi: 6500, lope: 0.05, noise: 0.25, turbo: 0,   blower: 0,   ev: 0,   drive: 1.6, vol: 1.00, det: 0 },
  v12:    { fpr: 6, idle: 800,  max: 8500,  saw: 0.55, sq: 0.12, harm: 0.45, cutLo: 800, cutHi: 7000, lope: 0.02, noise: 0.25, turbo: 0,   blower: 0,   ev: 0,   drive: 1.4, vol: 1.00, det: 0 },
  v12t:   { fpr: 6, idle: 800,  max: 8000,  saw: 0.55, sq: 0.14, harm: 0.45, cutLo: 800, cutHi: 6800, lope: 0.03, noise: 0.28, turbo: 0.4, blower: 0,   ev: 0,   drive: 1.5, vol: 1.00, det: 0 },
  v12h:   { fpr: 6, idle: 800,  max: 8300,  saw: 0.55, sq: 0.12, harm: 0.45, cutLo: 800, cutHi: 7000, lope: 0.02, noise: 0.22, turbo: 0,   blower: 0,   ev: 0.3, drive: 1.4, vol: 1.00, det: 0 },
  w16:    { fpr: 8, idle: 800,  max: 6800,  saw: 0.50, sq: 0.35, harm: 0.35, cutLo: 500, cutHi: 4800, lope: 0.04, noise: 0.35, turbo: 0.9, blower: 0,   ev: 0,   drive: 1.8, vol: 1.10, det: 0 },
  boxer:  { fpr: 2, idle: 800,  max: 7000,  saw: 0.50, sq: 0.35, harm: 0.30, cutLo: 450, cutHi: 4000, lope: 0.30, noise: 0.28, turbo: 0,   blower: 0,   ev: 0,   drive: 1.8, vol: 0.90, det: 18 },
  boxert: { fpr: 2, idle: 800,  max: 7200,  saw: 0.50, sq: 0.35, harm: 0.32, cutLo: 450, cutHi: 4200, lope: 0.30, noise: 0.30, turbo: 0.5, blower: 0,   ev: 0,   drive: 1.8, vol: 0.95, det: 18 },
  rotary: { fpr: 3, idle: 900,  max: 9000,  saw: 0.75, sq: 0.00, harm: 0.60, cutLo: 900, cutHi: 8000, lope: 0.00, noise: 0.35, turbo: 0,   blower: 0,   ev: 0,   drive: 1.2, vol: 0.85, det: 8 },
  ev:     { fpr: 2, idle: 600,  max: 6000,  saw: 0.00, sq: 0.00, harm: 0.00, cutLo: 600, cutHi: 6000, lope: 0.00, noise: 0.10, turbo: 0,   blower: 0,   ev: 1.0, drive: 1.0, vol: 0.60, det: 0 },
  m1:     { fpr: 1, idle: 1800, max: 10500, saw: 0.55, sq: 0.15, harm: 0.40, cutLo: 700, cutHi: 6000, lope: 0.10, noise: 0.30, turbo: 0,   blower: 0,   ev: 0,   drive: 1.8, vol: 0.75, det: 0 },
  m2:     { fpr: 1, idle: 1200, max: 8800,  saw: 0.50, sq: 0.40, harm: 0.25, cutLo: 500, cutHi: 4200, lope: 0.32, noise: 0.28, turbo: 0,   blower: 0,   ev: 0,   drive: 2.0, vol: 0.80, det: 0 },
  m4:     { fpr: 2, idle: 1400, max: 14000, saw: 0.60, sq: 0.05, harm: 0.50, cutLo: 900, cutHi: 8500, lope: 0.02, noise: 0.25, turbo: 0,   blower: 0,   ev: 0,   drive: 1.4, vol: 0.85, det: 0 },
  mv4:    { fpr: 2, idle: 1300, max: 13500, saw: 0.55, sq: 0.15, harm: 0.45, cutLo: 700, cutHi: 7500, lope: 0.10, noise: 0.25, turbo: 0,   blower: 0,   ev: 0,   drive: 1.6, vol: 0.90, det: 0 }
};

export const ENGINE_FIELDS = [
  'fpr', 'idle', 'max', 'saw', 'sq', 'harm', 'cutLo', 'cutHi', 'lope', 'noise', 'turbo', 'blower', 'ev', 'drive', 'vol', 'det'
];

const CURVE = (() => {
  const n = 512;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(2 * x);
  }
  return c;
})();

function pushSrc(list, node) {
  list.push(node);
  return node;
}

// ---------- Motor ----------
// update(dt, s) con s = { rpm, thr, nitro, boost, level, pan, dop, mute }
//   rpm  : vehicle.rpm (0.18 ralentí ... 1 corte)
//   level: volumen espacial 0..1 (1 para el jugador)
// opts: { lite (versión ligera para la policía), onBlowoff }
export class EngineSynth {
  constructor(ctx, dest, noise, key, opts) {
    const o = opts || {};
    this.ctx = ctx;
    this.lite = !!o.lite;
    this.onBlowoff = o.onBlowoff || null;
    this.key = key;
    this.p = ENGINE_PROFILES[key] || ENGINE_PROFILES.i4;
    this.level = 0;
    this.spool = 0;
    this.prevThr = 0;
    this.boCd = 0;
    this.dip = 0;
    this.crankT = 0;
    this.nitroLv = 0;
    this.srcs = [];

    const mkGain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const mkOsc = (type, f) => {
      const x = ctx.createOscillator();
      x.type = type;
      x.frequency.value = f;
      x.start();
      return pushSrc(this.srcs, x);
    };
    const mkFilter = (type, f, q) => {
      const x = ctx.createBiquadFilter();
      x.type = type;
      x.frequency.value = f;
      x.Q.value = q;
      return x;
    };
    const mkNoise = () => {
      const s = ctx.createBufferSource();
      s.buffer = noise.white;
      s.loop = true;
      s.start(0, Math.random() * (noise.white.duration - 0.1));
      return pushSrc(this.srcs, s);
    };

    this.out = mkGain(0);
    this.panNode = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (this.panNode) {
      this.out.connect(this.panNode);
      this.panNode.connect(dest);
    } else {
      this.out.connect(dest);
    }

    this.sum = mkGain(1);
    this.lp = mkFilter('lowpass', 1500, 1.1);
    this.body = mkGain(0);
    this.lp.connect(this.body);
    this.body.connect(this.out);

    this.o1 = mkOsc('sawtooth', 50);
    this.g1 = mkGain(0);
    this.o1.connect(this.g1);
    this.g1.connect(this.sum);
    this.o2 = mkOsc('square', 25);
    this.g2 = mkGain(0);
    this.o2.connect(this.g2);
    this.g2.connect(this.sum);

    if (this.lite) {
      this.sum.connect(this.lp);
      return;
    }

    this.o3 = mkOsc('sawtooth', 100);
    this.g3 = mkGain(0);
    this.o3.connect(this.g3);
    this.g3.connect(this.sum);
    this.pre = mkGain(1);
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = CURVE;
    this.sum.connect(this.pre);
    this.pre.connect(this.shaper);
    this.shaper.connect(this.lp);

    // Irregularidad del ralentí
    this.lfo = mkOsc('sine', 5);
    this.lfoG = mkGain(0);
    this.lfo.connect(this.lfoG);
    this.lfoG.connect(this.g1.gain);

    // Rugido de admisión
    this.nbp = mkFilter('bandpass', 400, 0.7);
    this.gN = mkGain(0);
    mkNoise().connect(this.nbp);
    this.nbp.connect(this.gN);
    this.gN.connect(this.out);

    // Turbo, compresor y silbido eléctrico
    this.ot = mkOsc('sine', 3000);
    this.gT = mkGain(0);
    this.ot.connect(this.gT);
    this.gT.connect(this.out);
    this.ob = mkOsc('triangle', 800);
    this.gB = mkGain(0);
    this.ob.connect(this.gB);
    this.gB.connect(this.out);
    this.oe1 = mkOsc('sine', 300);
    this.gE1 = mkGain(0);
    this.oe1.connect(this.gE1);
    this.gE1.connect(this.out);
    this.oe2 = mkOsc('sine', 600);
    this.gE2 = mkGain(0);
    this.oe2.connect(this.gE2);
    this.gE2.connect(this.out);

    // Llama del nitro
    this.nnbp = mkFilter('bandpass', 1000, 0.6);
    this.gNi = mkGain(0);
    mkNoise().connect(this.nnbp);
    this.nnbp.connect(this.gNi);
    this.gNi.connect(this.out);

    // Motor de arranque
    this.os = mkOsc('sawtooth', 50);
    this.slp = mkFilter('lowpass', 500, 0.8);
    this.gS = mkGain(0);
    this.os.connect(this.slp);
    this.slp.connect(this.gS);
    this.gS.connect(this.out);
  }

  setProfile(key) {
    const p = ENGINE_PROFILES[key];
    if (!p) return;
    this.key = key;
    this.p = p;
  }

  // Secuencia de arranque: motor de arranque (0,55 s) + encendido con un golpe de revoluciones.
  crank() {
    if (!this.lite) this.crankT = 1.15;
  }

  // Cambio de marcha: pequeña caída de potencia. Devuelve true si procede un "pop" de escape.
  onShift(dir) {
    this.dip = 0.6;
    return dir < 0 && this.p.max >= 7000;
  }

  update(dt, s) {
    const p = this.p;
    let rpm = s.rpm;
    let ign = 1;
    let starter = 0;
    if (this.crankT > 0) {
      this.crankT -= dt;
      const el = 1.15 - this.crankT;
      if (el < 0.55) {
        ign = 0;
        starter = 1;
        rpm = 0.18;
      } else {
        ign = Math.min(1, (el - 0.55) / 0.06);
        rpm = Math.max(rpm, 0.68 - (el - 0.55) * 0.8);
      }
    }

    const target = s.mute ? 0 : s.level;
    this.level = damp(this.level, target, s.mute ? 10 : 14, dt);
    this.out.gain.value = this.level;
    if (this.panNode) this.panNode.pan.value = s.pan || 0;
    if (this.level < 0.002 && target === 0) return;

    const thr = clamp(s.thr, 0, 1);
    const rpmN = clamp((rpm - 0.18) / 0.82, 0, 1);
    const real = p.idle + (p.max - p.idle) * rpmN;
    const dop = s.dop || 1;
    const f = (real / 60) * p.fpr * dop;
    this.dip = Math.max(0, this.dip - dt * 3.5);
    const dipMul = 1 - this.dip * 0.45;
    const load = clamp(0.2 + 0.5 * thr + 0.5 * rpmN, 0, 1.2);

    this.o1.frequency.value = f;
    this.o2.frequency.value = f * 0.5;
    const g1 = p.saw * (0.55 + 0.45 * thr);
    this.g1.gain.value = g1;
    this.g2.gain.value = p.sq * (0.8 + 0.2 * thr);
    this.lp.frequency.value =
      lerp(p.cutLo, p.cutHi, clamp(rpmN * 0.55 + thr * 0.45, 0, 1)) * (s.nitro ? 1.15 : 1) * Math.min(1.2, dop);
    this.body.gain.value = p.vol * (0.25 + 0.75 * load) * ign * dipMul;
    if (this.lite) return;

    this.o3.frequency.value = f * 2;
    this.o3.detune.value = p.det;
    this.g3.gain.value = p.harm * (0.25 + 0.55 * thr + 0.2 * rpmN);
    this.pre.gain.value = p.drive * (0.8 + 0.4 * thr);
    this.lfo.frequency.value = Math.max(1, (real / 60) * 0.5);
    this.lfoG.gain.value = g1 * p.lope * (1 - rpmN) * 1.2;

    // Admisión
    this.nbp.frequency.value = 250 + 1400 * rpmN;
    this.gN.gain.value = p.noise * 4 * (0.05 + 0.35 * thr * rpmN + 0.1 * rpmN) * ign;

    // Turbo: el silbido sube con la carga y se apaga despacio al soltar
    const sp0 = this.spool;
    this.spool = damp(this.spool, thr * rpmN, thr > this.spool ? 3.5 : 1.1, dt);
    this.boCd -= dt;
    if (p.turbo > 0 && this.onBlowoff && this.prevThr > 0.6 && thr < 0.25 && sp0 > 0.45 && this.boCd <= 0) {
      this.boCd = 0.8;
      this.onBlowoff();
    }
    this.prevThr = thr;
    const boostWhine = s.boost ? 0.5 : 0;
    this.ot.frequency.value = (2500 + 5500 * this.spool) * Math.min(1.2, dop);
    this.gT.gain.value = (p.turbo * 0.06 * this.spool + boostWhine * 0.05 * thr) * ign;

    // Compresor mecánico
    this.ob.frequency.value = 700 + 4200 * rpmN;
    this.gB.gain.value = p.blower * (0.03 + 0.06 * thr) * (0.4 + 0.6 * rpmN) * ign;

    // Silbido eléctrico (todo el sonido del eléctrico; acompañamiento en los híbridos)
    const evMul = p.ev >= 1 ? 1 : 0.5;
    const evF = 180 + 2400 * rpmN;
    this.oe1.frequency.value = evF;
    this.oe2.frequency.value = evF * 2.01;
    const evG = p.ev * (0.08 + 0.1 * thr) * evMul * ign;
    this.gE1.gain.value = evG;
    this.gE2.gain.value = evG * 0.4;

    // Nitro
    this.nitroLv = damp(this.nitroLv, s.nitro ? 1 : 0, s.nitro ? 12 : 6, dt);
    this.nnbp.frequency.value = 800 + 900 * rpmN;
    this.gNi.gain.value = this.nitroLv * 1.0;

    // Arranque
    this.os.frequency.value = 40 + 35 * (1 - this.crankT / 1.15) * 1.5;
    this.gS.gain.value = starter * 0.35;
  }

  dispose() {
    for (const s of this.srcs) {
      try { s.stop(); } catch (e) { /* ya parado */ }
    }
    try {
      this.out.disconnect();
      if (this.panNode) this.panNode.disconnect();
    } catch (e) { /* ya desconectado */ }
  }
}

// ---------- Neumáticos ----------
// Rodadura (timbre por superficie), chirrido de derrape, frenada y viento.
const SURF_TIRE = {
  asphalt:  { type: 'bandpass', f: 700,  q: 0.8, vol: 0.60, crunch: 0 },
  concrete: { type: 'bandpass', f: 900,  q: 0.8, vol: 0.45, crunch: 0 },
  dirt:     { type: 'bandpass', f: 1400, q: 0.5, vol: 0.80, crunch: 0.6 },
  grass:    { type: 'lowpass',  f: 900,  q: 0.4, vol: 0.60, crunch: 0.25 },
  sand:     { type: 'highpass', f: 2200, q: 0.4, vol: 0.12, crunch: 0.15 }
};
const MARKS_SURF = { asphalt: true, concrete: true };

// update(dt, vehicle | null, s) con s = { level, pan, mute }
export class TireSound {
  constructor(ctx, dest, noise, opts) {
    const o = opts || {};
    this.ctx = ctx;
    this.wind = !!o.wind;
    this.t = 0;
    this.surf = '';
    this.v = { roll: 0, skid: 0, sq: 0, br: 0, bq: 0, wind: 0 };
    this.srcs = [];

    const mkGain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const mkFilter = (type, f, q) => {
      const x = ctx.createBiquadFilter();
      x.type = type;
      x.frequency.value = f;
      x.Q.value = q;
      return x;
    };
    const mkOsc = (type, f) => {
      const x = ctx.createOscillator();
      x.type = type;
      x.frequency.value = f;
      x.start();
      return pushSrc(this.srcs, x);
    };
    const mkNoise = () => {
      const s = ctx.createBufferSource();
      s.buffer = noise.white;
      s.loop = true;
      s.start(0, Math.random() * (noise.white.duration - 0.1));
      return pushSrc(this.srcs, s);
    };

    this.out = mkGain(0);
    this.panNode = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (this.panNode) {
      this.out.connect(this.panNode);
      this.panNode.connect(dest);
    } else {
      this.out.connect(dest);
    }

    // Rodadura, con crujido por modulación de amplitud en superficies sueltas
    this.rf = mkFilter('bandpass', 700, 0.8);
    this.cg = mkGain(1);
    this.gRoll = mkGain(0);
    mkNoise().connect(this.rf);
    this.rf.connect(this.cg);
    this.cg.connect(this.gRoll);
    this.gRoll.connect(this.out);
    this.lfo = mkOsc('sine', 21);
    this.lfoG = mkGain(0);
    this.lfo.connect(this.lfoG);
    this.lfoG.connect(this.cg.gain);

    // Derrape
    this.sf = mkFilter('bandpass', 2200, 5);
    this.gSkid = mkGain(0);
    mkNoise().connect(this.sf);
    this.sf.connect(this.gSkid);
    this.gSkid.connect(this.out);
    this.sq = mkOsc('sine', 1000);
    this.gSq = mkGain(0);
    this.sq.connect(this.gSq);
    this.gSq.connect(this.out);

    // Frenada
    this.bf = mkFilter('bandpass', 1000, 2.5);
    this.gBr = mkGain(0);
    mkNoise().connect(this.bf);
    this.bf.connect(this.gBr);
    this.gBr.connect(this.out);
    this.bq = mkOsc('triangle', 2200);
    this.gBq = mkGain(0);
    this.bq.connect(this.gBq);
    this.gBq.connect(this.out);

    // Viento
    if (this.wind) {
      this.wf = mkFilter('bandpass', 500, 0.5);
      this.gW = mkGain(0);
      mkNoise().connect(this.wf);
      this.wf.connect(this.gW);
      this.gW.connect(this.out);
    }
  }

  _applySurface(key) {
    const s = SURF_TIRE[key] || SURF_TIRE.asphalt;
    this.surf = key;
    this.sd = s;
    this.rf.type = s.type;
    this.rf.Q.value = s.q;
    this.cg.gain.value = 1 - s.crunch * 0.5;
    this.lfoG.gain.value = s.crunch * 0.5;
  }

  update(dt, veh, st) {
    this.t += dt;
    const target = st.mute ? 0 : st.level;
    const L = this.out.gain.value;
    const lv = damp(L, target, 12, dt);
    this.out.gain.value = lv;
    if (this.panNode) this.panNode.pan.value = st.pan || 0;

    const T = { roll: 0, skid: 0, sq: 0, br: 0, bq: 0, wind: 0 };
    let sp01 = 0;
    let sp = 0;
    if (veh && !veh.destroyed && lv > 0.002) {
      const key = SURF_TIRE[veh.surfaceKey] ? veh.surfaceKey : 'asphalt';
      if (key !== this.surf) this._applySurface(key);
      const sd = this.sd;
      sp = veh.speed;
      sp01 = clamp(sp / 45, 0, 1);
      const loose = !MARKS_SURF[key];

      T.roll = sd.vol * Math.pow(sp01, 0.8) * (1 + (loose ? veh.slip * 1.3 : 0));
      this.rf.frequency.value = sd.f * (0.7 + 0.9 * sp01);

      const skidT = loose ? 0 : veh.skidAmount * clamp(sp / 6, 0, 1);
      T.skid = skidT * 1.6;
      T.sq = skidT * 0.14;
      this.sf.frequency.value = 1800 + 1700 * sp01;
      this.sq.frequency.value = 850 + 700 * sp01 + Math.sin(this.t * 31) * 45 * skidT + Math.sin(this.t * 7.3) * 70;

      const brakeIn = veh.input ? veh.input.brake : 0;
      if (veh.braking && sp > 1.5) {
        T.br = brakeIn * clamp(sp / 22, 0.15, 1) * 1.2;
        if (sp < 15 && !loose) T.bq = brakeIn * (1 - sp / 15) * 0.08;
      }
      this.bf.frequency.value = 700 + 800 * sp01;
      this.bq.frequency.value = 1800 + sp * 40;

      if (this.wind) {
        T.wind = sp01 * sp01 * 0.45;
        this.wf.frequency.value = 300 + 900 * sp01;
      }
    }

    const v = this.v;
    v.roll = damp(v.roll, T.roll, 16, dt);
    v.skid = damp(v.skid, T.skid, 22, dt);
    v.sq = damp(v.sq, T.sq, 22, dt);
    v.br = damp(v.br, T.br, 18, dt);
    v.bq = damp(v.bq, T.bq, 18, dt);
    v.wind = damp(v.wind, T.wind, 8, dt);
    this.gRoll.gain.value = v.roll;
    this.gSkid.gain.value = v.skid;
    this.gSq.gain.value = v.sq;
    this.gBr.gain.value = v.br;
    this.gBq.gain.value = v.bq;
    if (this.wind) this.gW.gain.value = v.wind;
  }

  dispose() {
    for (const s of this.srcs) {
      try { s.stop(); } catch (e) { /* ya parado */ }
    }
    try {
      this.out.disconnect();
      if (this.panNode) this.panNode.disconnect();
    } catch (e) { /* ya desconectado */ }
  }
    }
