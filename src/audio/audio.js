import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { clamp } from '../core/util.js';
import { Listener, SfxEngine, SOUNDS, makeNoiseBuffers } from './sfx.js';
import { EngineSynth, TireSound, ENGINE_PROFILES } from './engine-synth.js';
import { SirenBank, HeliBank, JetBank, MissileBank } from './siren.js';
import { QUALITY, UI_EVENTS, PICKUP_TYPES } from './audio-config.js';
import { UpdateMethods } from './audio-update.js';

// Gestor de audio: crea el contexto, los buses de volumen, los sintetizadores y
// conecta los eventos del juego con sus sonidos. La actualización por frame está en audio-update.js.
//
// Uso desde game.js:
//   const audio = new AudioManager(); audio.init();
//   audio.startEngine(player);
//   audio.update(dt, { player, police, helis, director, missiles, running, paused, cameraYaw });

export { selfTestAudio } from './audio-test.js';
export { USED_SOUNDS } from './audio-config.js';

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

// Añade _update, _updatePlayer, _updatePolice... definidos en audio-update.js
Object.assign(AudioManager.prototype, UpdateMethods);
// FIN
