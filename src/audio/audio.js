import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { clamp, damp, lerp } from '../core/util.js';
import { ENGINE_KEYS, VEHICLES } from '../vehicles/catalog.js';
import { Listener, SfxEngine, SOUNDS, makeNoiseBuffers } from './sfx.js';
import { EngineSynth, TireSound, ENGINE_PROFILES, ENGINE_FIELDS } from './engine-synth.js';
import { SirenBank, HeliBank, JetBank, MissileBank } from './siren.js';

// Gestor de audio: crea el contexto, los buses de volumen, los sintetizadores y
// conecta los eventos del juego con sus sonidos.
//
// Uso desde game.js (Entrega 7):
//   const audio = new AudioManager(); audio.init();
//   audio.startEngine(player);                          // al empezar la partida
//   audio.update(dt, { player, police, helis, director, missiles, running, paused });  // cada frame

const EMPTY = [];

// Motor que se oye en cada tipo de policía
const POLICE_ENGINE = { patrol: 'i4', fast: 'v6t', armored: 'v8', swat: 'v8', special: 'v8t' };

const QUALITY = {
  low:    { voices: 12, sirens: 2, helis: 2, jets: 1, missiles: 2, pEngines: 1, pTires: 0 },
  medium: { voices: 20, sirens: 3, helis: 3, jets: 2, missiles: 3, pEngines: 2, pTires: 1 },
  high:   { voices: 28, sirens: 4, helis: 3, jets: 2, missiles: 3, pEngines: 3, pTires: 2 }
};

// Eventos de interfaz que otros módulos emiten con bus.emit(evento)
const UI_EVENTS = {
  'ui:click': 'click', 'ui:back': 'back', 'ui:open': 'open', 'ui:select': 'select',
  'ui:tab': 'tab', 'ui:buy': 'buy', 'ui:deny': 'deny', 'ui:pause': 'pause', 'ui:resume': 'resume',
  'reward:small': 'coin', 'reward:big': 'reward_big',
  'mission:started': 'mission_start', 'mission:completed': 'mission_done',
  'mission:failed': 'mission_fail', 'mission:tick': 'tick',
  'game:over': 'game_over'
};

const PICKUP_TYPES = ['turbo', 'shield', 'repair', 'emp', 'invuln', 'money', 'nitro'];

// Todos los nombres de sonido que este archivo reproduce (los verifica selfTestAudio)
export const USED_SOUNDS = [
  'click', 'back', 'open', 'select', 'tab', 'buy', 'deny', 'pause', 'resume', 'coin', 'reward_big',
  'mission_start', 'mission_done', 'mission_fail', 'tick', 'game_over', 'scrape', 'hit_light',
  'hit_medium', 'hit_heavy', 'explosion', 'missile_launch', 'jet_pass', 'nitro_on', 'nitro_off',
  'heat_up', 'escaped', 'emp_blast', 'warning', 'powerup_end', 'blowoff', 'shift_pop', 'alarm_low',
  'prop_plastic', 'prop_wood', 'prop_metal', 'prop_stone', 'prop_tree',
  'pickup_turbo', 'pickup_shield', 'pickup_repair', 'pickup_emp', 'pickup_invuln',
  'pickup_money', 'pickup_nitro'
];

const MUTE = { level: 0, pan: 0, mute: true };

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.ok = false;
    this.unlocked = false;
    this.failed = 0;
    this.listener = new Listener();
    this.paused = false;
    this.time = 0;
    this.worldLevel = 1;
    this.lim = QUALITY.medium;
    this._pv = null;
    this._offs = [];
    this._preview = null;
    this._lowT = 0;
    this._beepPhase = 0;
    this._beepLv = 0;
    this._tmp = { gain: 0, pan: 0, dist: 0 };
    this._nu = [null, null, null];
    this._nd = [0, 0, 0];
    this._es = { rpm: 0.2, thr: 0, nitro: false, boost: false, level: 1, pan: 0, dop: 1, mute: false };
    this._ts = { level: 1, pan: 0, mute: false };
    this._unlockFn = null;
    this._visFn = null;
  }

  init() {
    const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!AC) {
      console.warn('[Audio] Este navegador no soporta Web Audio.');
      return false;
    }
    try {
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
      } catch (e) {
        this.ctx = new AC();
      }
      this._build();
    } catch (e) {
      console.warn('[Audio] No se pudo iniciar el audio:', e);
      this.ctx = null;
      this.ok = false;
      return false;
    }
    this.ok = true;
    this._bindUnlock();
    this._bindEvents();
    this.applySettings();
    const q = Storage.get().settings.quality;
    this.setQuality(QUALITY[q] ? q : 'medium');
    return true;
  }

  _build() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 20;
    this.comp.ratio.value = 5;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.2;
    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);

    // El mundo se silencia en pausa; los menús no.
    this.world = ctx.createGain();
    this.world.connect(this.master);
    this.bus = { sfx: ctx.createGain(), engine: ctx.createGain(), ui: ctx.createGain() };
    this.bus.sfx.connect(this.world);
    this.bus.engine.connect(this.world);
    this.bus.ui.connect(this.master);

    this.noise = makeNoiseBuffers(ctx);
    this.sfx = new SfxEngine(ctx, this.bus, this.noise, this.listener);

    this.playerEngine = new EngineSynth(ctx, this.bus.engine, this.noise, 'i4', {
      lite: false,
      onBlowoff: () => this.sfx.play('blowoff', { vol: 0.8 })
    });
    this.playerTires = new TireSound(ctx, this.bus.engine, this.noise, { wind: true });
    this.policeEngines = [];
    for (let i = 0; i < 3; i++) this.policeEngines.push(new EngineSynth(ctx, this.bus.engine, this.noise, 'i4', { lite: true }));
    this.policeTires = [];
    for (let i = 0; i < 2; i++) this.policeTires.push(new TireSound(ctx, this.bus.engine, this.noise, { wind: false }));

    this.sirens = new SirenBank(ctx, this.bus.sfx, 4);
    this.helis = new HeliBank(ctx, this.bus.sfx, this.noise, 3);
    this.jets = new JetBank(ctx, this.bus.sfx, this.noise, 2);
    this.missileBank = new MissileBank(ctx, this.bus.sfx, this.noise, 3);

    // Pitido de aviso de misil
    this.beepOsc = ctx.createOscillator();
    this.beepOsc.type = 'sine';
    this.beepOsc.frequency.value = 1400;
    this.beepG = ctx.createGain();
    this.beepG.gain.value = 0;
    this.beepOsc.connect(this.beepG);
    this.beepG.connect(this.bus.sfx);
    this.beepOsc.start();
  }

  // ---------- Desbloqueo y ciclo de vida ----------
  _bindUnlock() {
    this._unlockFn = () => this.unlock();
    for (const ev of ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown', 'click']) {
      window.addEventListener(ev, this._unlockFn, { passive: true });
    }
    this._visFn = () => {
      if (!this.ctx) return;
      if (document.hidden) {
        if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
      } else if (this.unlocked && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', this._visFn);
  }

  unlock() {
    const ctx = this.ctx;
    if (!ctx) return;
    const done = () => {
      if (ctx.state !== 'running') return;
      this.unlocked = true;
      if (this._unlockFn) {
        for (const ev of ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown', 'click']) {
          window.removeEventListener(ev, this._unlockFn);
        }
        this._unlockFn = null;
      }
    };
    if (ctx.state === 'running') {
      done();
      return;
    }
    ctx.resume().then(done).catch(() => {});
  }

  applySettings() {
    if (!this.ok) return;
    const s = Storage.get().settings;
    const v = (x, d) => (typeof x === 'number' && isFinite(x) ? clamp(x, 0, 1) : d);
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v(s.masterVolume, 0.8), t, 0.05);
    this.bus.sfx.gain.setTargetAtTime(v(s.sfxVolume, 1), t, 0.05);
    this.bus.engine.gain.setTargetAtTime(v(s.engineVolume, 1), t, 0.05);
    this.bus.ui.gain.setTargetAtTime(v(s.uiVolume, 1), t, 0.05);
  }

  setQuality(key) {
    const q = QUALITY[key] || QUALITY.medium;
    this.lim = q;
    if (!this.ok) return;
    this.sfx.setMaxVoices(q.voices);
    this.sirens.limit = q.sirens;
    this.helis.limit = q.helis;
    this.jets.limit = q.jets;
    this.missileBank.limit = q.missiles;
  }

  setPaused(p) {
    this.paused = !!p;
  }

  // ---------- API ----------
  play(name, opts) {
    return this.ok ? this.sfx.play(name, opts) : false;
  }

  // Arranque del motor del jugador (al empezar la partida).
  startEngine(vehicle) {
    this.setPlayerVehicle(vehicle, true);
    this.unlock();
  }

  setPlayerVehicle(v, crank) {
    this._pv = v || null;
    if (!this.ok || !v) return;
    const key = v.def && v.def.engine && ENGINE_PROFILES[v.def.engine] ? v.def.engine : 'i4';
    this.playerEngine.setProfile(key);
    if (crank) this.playerEngine.crank();
    this._preview = null;
  }

  // Rugido de prueba (garaje y tienda).
  previewEngine(key) {
    if (!this.ok) return;
    this.unlock();
    const k = ENGINE_PROFILES[key] ? key : 'i4';
    this._preview = { t: 0, key: k };
    this.playerEngine.setProfile(k);
    this.playerEngine.crank();
  }

  stopPreview() {
    this._preview = null;
  }

  // ---------- Eventos ----------
  _bindEvents() {
    const on = (name, fn) => this._offs.push(bus.on(name, fn));

    for (const evName of Object.keys(UI_EVENTS)) {
      const snd = UI_EVENTS[evName];
      on(evName, () => this.play(snd));
    }
    on('garage:preview', (e) => { if (e && e.engine) this.previewEngine(e.engine); });

    on('vehicle:collision', (e) => this._onCollision(e));
    on('vehicle:scrape', (e) => {
      this.play('scrape', { x: e.x, z: e.z, vol: clamp(e.speed / 22, 0.3, 1) });
    });
    on('vehicle:destroyed', (e) => {
      const v = e.vehicle;
      const power = clamp((v.dim ? v.dim.len : 4.5) / 4.5, 0.8, 1.8) * 0.8;
      this.play('explosion', { x: v.x, z: v.z, power });
    });
    on('world:explosion', (e) => this.play('explosion', { x: e.x, z: e.z, power: e.scale || 1 }));
    on('missile:exploded', (e) => {
      if (e.air) this.play('explosion', { x: e.x, z: e.z, power: 0.5 });
    });
    on('missile:launched', (e) => this.play('missile_launch', { x: e.x, z: e.z }));
    on('jet:pass', (e) => {
      this.play('jet_pass', { x: e.x, z: e.z, vol: clamp(1.2 - e.dist / 200, 0.4, 1) });
    });
    on('prop:destroyed', (e) => {
      if (e.explosive) return; // lo cubre world:explosion
      const name = 'prop_' + e.kind;
      this.play(SOUNDS[name] ? name : 'prop_wood', { x: e.x, z: e.z });
    });
    on('vehicle:nitro', (e) => {
      if (e.vehicle === this._pv) this.play(e.on ? 'nitro_on' : 'nitro_off');
    });
    on('vehicle:shift', (e) => {
      if (this.ok && e.vehicle === this._pv && this.playerEngine.onShift(e.dir)) this.play('shift_pop', { vol: 0.7 });
    });
    on('heat:level', (e) => { if (e.up) this.play('heat_up'); });
    on('heat:escaped', () => this.play('escaped'));
    on('emp:fired', (e) => this.play('emp_blast', { x: e.x, z: e.z }));
    on('event:warning', () => this.play('warning'));
    on('pickup:collected', (e) => {
      const t = e && PICKUP_TYPES.includes(e.type) ? e.type : 'money';
      this.play('pickup_' + t);
    });
    on('pickup:expired', () => this.play('powerup_end'));
    on('quality:changed', (e) => this.setQuality(e.key));
  }

  _onCollision(e) {
    const v = e.vehicle;
    const mass = v && v.stats ? v.stats.mass : 1500;
    const rate = clamp(Math.pow(1500 / mass, 0.25), 0.7, 1.4);
    const name = e.impact > 14 ? 'hit_heavy' : e.impact > 6 ? 'hit_medium' : 'hit_light';
    this.play(name, { x: e.x, z: e.z, vol: clamp(0.4 + e.impact / 20, 0.4, 1), rate });
  }

  // ---------- Actualización ----------
  update(dt, c) {
    if (!this.ok || this.failed >= 3) return;
    try {
      this._update(dt, c || {});
    } catch (e) {
      this.failed++;
      console.warn('[Audio] Error en update (' + this.failed + '/3):', e);
    }
  }

  _update(dt, c) {
    this.time += dt;
    if (this.ctx.state !== 'running') return;
    const player = c.player || null;
    const running = !!c.running;
    const L = this.listener;

    if (player) L.set(player.x, player.z, c.cameraYaw || 0, player.vx, player.vz);

    this.worldLevel = damp(this.worldLevel, c.paused || this.paused ? 0 : 1, 10, dt);
    this.world.gain.value = this.worldLevel;

    this._updatePlayer(dt, player, running);
    this._updatePolice(dt, c.police, running);

    const units = c.police && running ? c.police.units : EMPTY;
    this.sirens.update(dt, units, L);
    this.helis.update(dt, c.helis ? c.helis.list : EMPTY, L);
    this.jets.update(dt, c.director ? c.director.jets : EMPTY, L);
    this.missileBank.update(dt, c.missiles ? c.missiles.list : EMPTY, L);

    this._updateThreat(dt, player, c.missiles, running);

    // Alarma de vehículo dañado
    if (player && running && !player.destroyed && player.healthRatio < 0.25) {
      this._lowT -= dt;
      if (this._lowT <= 0) {
        this._lowT = 0.6 + player.healthRatio * 3;
        this.sfx.play('alarm_low', { vol: 0.6 });
      }
    } else {
      this._lowT = 0;
    }
  }

  _updatePlayer(dt, player, running) {
    const eng = this.playerEngine;
    const tir = this.playerTires;
    const es = this._es;
    const ts = this._ts;

    if (!player) {
      this._pv = null;
      if (this._preview) {
        this._runPreview(dt);
      } else {
        es.level = 0; es.mute = true; es.thr = 0; es.nitro = false; es.boost = false;
        eng.update(dt, es);
      }
      tir.update(dt, null, MUTE);
      return;
    }

    this._preview = null;
    if (player !== this._pv) this.setPlayerVehicle(player, false);
    const alive = !player.destroyed;
    es.rpm = player.rpm;
    es.thr = player.nitroActive ? 1 : player.input.throttle;
    es.nitro = player.nitroActive;
    es.boost = player.boostTimer > 0;
    es.level = 1;
    es.pan = 0;
    es.dop = 1;
    es.mute = !running || !alive;
    eng.update(dt, es);

    ts.level = 1;
    ts.pan = 0;
    ts.mute = !running;
    tir.update(dt, alive ? player : null, ts);
  }

  _runPreview(dt) {
    const pv = this._preview;
    pv.t += dt;
    const t = pv.t;
    const es = this._es;
    let rpm = 0.2;
    let thr = 0;
    let mute = false;
    if (t < 1.1) {
      rpm = 0.2;
    } else if (t < 1.7) {
      const k = (t - 1.1) / 0.6;
      rpm = lerp(0.25, 0.95, k * k);
      thr = 1;
    } else if (t < 2.4) {
      const k = (t - 1.7) / 0.7;
      rpm = lerp(0.95, 0.22, k);
    } else if (t < 3.0) {
      rpm = 0.2;
      mute = t > 2.7;
    } else {
      this._preview = null;
      mute = true;
    }
    es.rpm = rpm;
    es.thr = thr;
    es.nitro = false;
    es.boost = false;
    es.level = 1;
    es.pan = 0;
    es.dop = 1;
    es.mute = mute;
    this.playerEngine.update(dt, es);
  }

  // Los 3 vehículos de policía más cercanos tienen motor propio; los 2 primeros, neumáticos.
  _updatePolice(dt, police, running) {
    const units = police && running ? police.units : EMPTY;
    const L = this.listener;
    const nu = this._nu;
    const nd = this._nd;
    let n = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const v = u.v;
      if (v.destroyed) continue;
      const d = Math.hypot(v.x - L.x, v.z - L.z);
      if (d > 110) continue;
      let pos = n;
      while (pos > 0 && nd[pos - 1] > d) pos--;
      if (pos >= 3) continue;
      const end = Math.min(n, 2);
      for (let j = end; j > pos; j--) {
        nu[j] = nu[j - 1];
        nd[j] = nd[j - 1];
      }
      nu[pos] = u;
      nd[pos] = d;
      if (n < 3) n++;
    }

    const es = this._es;
    const tmp = this._tmp;
    for (let i = 0; i < this.policeEngines.length; i++) {
      const eng = this.policeEngines[i];
      if (i < n && i < this.lim.pEngines) {
        const u = nu[i];
        const v = u.v;
        L.spatial(v.x, v.z, 120, tmp);
        eng.setProfile(POLICE_ENGINE[u.kind] || 'i4');
        es.rpm = v.rpm;
        es.thr = v.input.throttle;
        es.nitro = false;
        es.boost = false;
        es.level = tmp.gain * 0.8;
        es.pan = tmp.pan;
        es.dop = L.doppler(v.x, v.z, v.vx, v.vz);
        es.mute = false;
        eng.update(dt, es);
      } else {
        es.level = 0;
        es.mute = true;
        eng.update(dt, es);
      }
    }

    const ts = this._ts;
    for (let i = 0; i < this.policeTires.length; i++) {
      const tir = this.policeTires[i];
      if (i < n && i < this.lim.pTires) {
        const v = nu[i].v;
        L.spatial(v.x, v.z, 120, tmp);
        ts.level = tmp.gain * 0.9;
        ts.pan = tmp.pan;
        ts.mute = false;
        tir.update(dt, v, ts);
      } else {
        tir.update(dt, null, MUTE);
      }
    }
    for (let i = 0; i < 3; i++) nu[i] = null;
  }

  // Pitido de aviso cuando un misil te persigue: más rápido cuanto más cerca.
  _updateThreat(dt, player, missiles, running) {
    let th = null;
    if (running && player && !player.destroyed && missiles) th = missiles.threat(player);
    if (!th || th.dist > 110) {
      this._beepLv = damp(this._beepLv, 0, 40, dt);
      this.beepG.gain.value = this._beepLv;
      return;
    }
    const near = 1 - th.dist / 110;
    const period = 0.72 - 0.6 * near;
    this._beepPhase += dt / period;
    const on = this._beepPhase % 1 < 0.35;
    this._beepLv = damp(this._beepLv, on ? 0.16 : 0, 60, dt);
    this.beepG.gain.value = this._beepLv;
    this.beepOsc.frequency.value = 1400 + 700 * near;
  }

  dispose() {
    for (const off of this._offs) off();
    this._offs.length = 0;
    if (this._unlockFn) {
      for (const ev of ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown', 'click']) {
        window.removeEventListener(ev, this._unlockFn);
      }
    }
    if (this._visFn) document.removeEventListener('visibilitychange', this._visFn);
    if (!this.ctx) return;
    try {
      this.sfx.clear();
      this.playerEngine.dispose();
      this.playerTires.dispose();
      for (const e of this.policeEngines) e.dispose();
      for (const t of this.policeTires) t.dispose();
      this.sirens.dispose();
      this.helis.dispose();
      this.jets.dispose();
      this.missileBank.dispose();
      this.beepOsc.stop();
      this.ctx.close();
    } catch (e) {
      /* ya cerrado */
    }
    this.ctx = null;
    this.ok = false;
  }
}

// Autocomprobación para el arranque. Devuelve una lista de errores (vacía = correcto).
// Construye cada sonido, motor y banco de voces con un contexto sin conexión para detectar
// errores de código. No puede juzgar cómo suena.
export function selfTestAudio() {
  const errors = [];

  for (const k of ENGINE_KEYS) {
    const p = ENGINE_PROFILES[k];
    if (!p) { errors.push('Sin perfil de motor "' + k + '"'); continue; }
    for (const f of ENGINE_FIELDS) {
      if (!Number.isFinite(p[f])) errors.push('Motor "' + k + '": "' + f + '" no es un número válido');
    }
    if (!(p.idle > 0 && p.max > p.idle)) errors.push('Motor "' + k + '": régimen no válido');
  }
  for (const k of Object.keys(ENGINE_PROFILES)) {
    if (!ENGINE_KEYS.includes(k)) errors.push('Perfil de motor "' + k + '" no existe en ENGINE_KEYS');
  }
  for (const v of VEHICLES) {
    if (!ENGINE_PROFILES[v.engine]) errors.push('Vehículo "' + v.name + '": motor "' + v.engine + '" sin perfil de audio');
  }
  for (const k of Object.keys(POLICE_ENGINE)) {
    if (!ENGINE_PROFILES[POLICE_ENGINE[k]]) errors.push('Policía "' + k + '": motor sin perfil');
  }
  for (const n of USED_SOUNDS) {
    if (!SOUNDS[n]) errors.push('Sonido usado pero no definido: "' + n + '"');
  }
  for (const n of Object.keys(SOUNDS)) {
    const d = SOUNDS[n];
    if (typeof d.fn !== 'function') errors.push('Sonido "' + n + '": sin función');
    for (const f of ['prio', 'cd', 'max', 'range']) {
      if (!Number.isFinite(d[f])) errors.push('Sonido "' + n + '": "' + f + '" no válido');
    }
    if (d.bus !== 'sfx' && d.bus !== 'ui') errors.push('Sonido "' + n + '": bus desconocido');
  }

  if (typeof OfflineAudioContext === 'undefined') return errors;
  try {
    const ctx = new OfflineAudioContext(2, 4410, 44100);
    const noise = makeNoiseBuffers(ctx);
    const dest = ctx.createGain();
    dest.connect(ctx.destination);
