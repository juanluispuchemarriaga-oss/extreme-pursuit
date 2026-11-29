import { CONFIG } from '../core/config.js';
import { clamp } from '../core/util.js';
import { bus } from '../core/events.js';

// Sistema de búsqueda policial. Sin THREE: solo datos y reglas.
// nivel n empieza en BASE_THRESHOLD * GROWTH^(n-1). No hay nivel máximo.

export const FORCE_KINDS = ['patrol', 'fast', 'armored', 'swat', 'special'];

const HC = CONFIG.HEAT;
const LOG_G = Math.log(HC.GROWTH);

export function thresholdFor(level) {
  return level <= 0 ? 0 : HC.BASE_THRESHOLD * Math.pow(HC.GROWTH, level - 1);
}

export function levelFor(heat) {
  if (!(heat >= HC.BASE_THRESHOLD)) return 0;
  return Math.floor(Math.log(heat / HC.BASE_THRESHOLD) / LOG_G + 1e-9) + 1;
}

// Qué fuerza policial corresponde a un nivel. cap = máximo de unidades (calidad gráfica).
// mix: fracciones que suman 1. helis: helicópteros simultáneos. roadblocks: bloqueos de carretera.
export function forceFor(level, cap) {
  const mix = { patrol: 0, fast: 0, armored: 0, swat: 0, special: 0 };
  if (level <= 0) return { level: 0, total: 0, mix, helis: 0, roadblocks: false, aggression: 1 };
  const n = level;
  const w = {
    patrol: Math.max(0.25, 1.4 - 0.18 * n),
    fast: n >= 3 ? 0.35 + 0.08 * (n - 3) : 0,
    armored: n >= 4 ? 0.3 + 0.06 * (n - 4) : 0,
    swat: n >= 4 ? 0.3 + 0.06 * (n - 4) : 0,
    special: n >= 5 ? 0.25 + 0.06 * (n - 5) : 0
  };
  let sum = 0;
  for (const k of FORCE_KINDS) sum += w[k];
  for (const k of FORCE_KINDS) mix[k] = w[k] / sum;
  return {
    level: n,
    total: Math.min(cap, 2 + 2 * n),
    mix,
    helis: n >= 5 ? Math.min(3, 1 + Math.floor((n - 5) / 3)) : 0,
    roadblocks: n >= 3,
    aggression: Math.min(2, 1 + 0.12 * (n - 1))
  };
}

export class HeatSystem {
  constructor() {
    this.heat = 0;
    this.level = 0;
    this.peak = 0;          // nivel máximo de toda la partida
    this.chasePeak = 0;     // nivel máximo de la persecución actual
    this.chaseTime = 0;     // segundos con nivel >= 1
    this.evadeT = 0;
    this.escapes = 0;
    this.player = null;
    this._offs = [
      bus.on('vehicle:collision', (e) => this._onCollision(e)),
      bus.on('prop:destroyed', (e) => this._onProp(e)),
      bus.on('police:destroyed', () => this.add(18, 'police'))
    ];
  }

  setPlayer(vehicle) {
    this.player = vehicle;
  }

  reset() {
    this.heat = 0;
    this.level = 0;
    this.peak = 0;
    this.chasePeak = 0;
    this.chaseTime = 0;
    this.evadeT = 0;
    this.escapes = 0;
  }

  get progress() {
    const lo = thresholdFor(this.level);
    const hi = thresholdFor(this.level + 1);
    return clamp((this.heat - lo) / Math.max(1, hi - lo), 0, 1);
  }

  add(amount, reason) {
    if (!(amount > 0)) return;
    this.heat += amount;
    this._refresh();
  }

  _onCollision(e) {
    if (!this.player || e.vehicle !== this.player) return;
    if (e.kind !== 'static' || e.impact < 6) return;
    this.add(HC.CHAOS_COLLISION * clamp(e.impact / 12, 0.5, 2.5), 'collision');
  }

  _onProp(e) {
    if (!this.player || e.vehicle !== this.player) return;
    this.add((e.heat || 1) * HC.CHAOS_DESTROY_PROP, 'prop');
  }

  // ctx: { speedRatio, policeDist, spotted }
  update(dt, ctx) {
    const p = this.player;
    if (!p || p.destroyed) return;
    const c = ctx || {};
    if ((c.speedRatio || 0) > 0.7) this.heat += HC.CHAOS_SPEEDING_PER_SECOND * dt;

    if (this.level >= 1) {
      this.chaseTime += dt;
      const seen = !!c.spotted || (c.policeDist !== undefined && c.policeDist < 55);
      if (seen) this.evadeT = 0;
      else this.evadeT += dt;
      if (this.evadeT > 5) this.heat -= HC.DECAY_PER_SECOND * 2 * dt;
      else this.heat += HC.CHAOS_PER_SECOND_SURVIVED * dt;
    } else {
      this.heat += HC.CHAOS_PER_SECOND_SURVIVED * dt;
      this.chaseTime = 0;
      this.evadeT = 0;
    }
    if (this.heat < 0) this.heat = 0;
    this._refresh();
  }

  _refresh() {
    const nl = levelFor(this.heat);
    if (nl === this.level) return;
    const prev = this.level;
    this.level = nl;
    if (nl > this.peak) this.peak = nl;
    if (nl > this.chasePeak) this.chasePeak = nl;
    bus.emit('heat:level', { level: nl, prev, up: nl > prev });
    if (nl === 0 && prev > 0) {
      this.heat = Math.min(this.heat, HC.BASE_THRESHOLD * 0.4);
      this.escapes++;
      bus.emit('heat:escaped', { peak: this.chasePeak, duration: this.chaseTime, escapes: this.escapes });
      this.chasePeak = 0;
      this.chaseTime = 0;
    }
  }

  dispose() {
    for (const off of this._offs) off();
    this._offs.length = 0;
  }
      }
