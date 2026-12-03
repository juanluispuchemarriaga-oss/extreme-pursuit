import { clamp, damp, lerp } from '../core/util.js';
import { EMPTY, MUTE, POLICE_ENGINE } from './audio-config.js';

// Actualización por frame del audio (motor, neumáticos, policía, alertas).
// audio.js añade estos métodos al prototipo de AudioManager con Object.assign.

export const UpdateMethods = {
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
  },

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
  },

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
  },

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
  },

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
};
// FIN
