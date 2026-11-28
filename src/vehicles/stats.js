import { CONFIG } from '../core/config.js';
import { lerp } from '../core/util.js';

// Convierte los datos del catálogo + mejoras compradas en parámetros físicos reales.
// vehicle.js (Entrega 3) consumirá exactamente este objeto.
export function deriveStats(vehicle, upgrades) {
  const up = upgrades || {};
  const lv = (k) => up[k] || 0;

  const speedMul = 1 + 0.04 * lv('engine');
  const accelMul = 1 + 0.06 * lv('engine');
  const gripMul = 1 + 0.05 * lv('grip');
  const armorMul = 1 + 0.10 * lv('armor');
  const brakeMul = 1 + 0.06 * lv('brakes');

  const isBike = vehicle.wheels === 2;

  return {
    id: vehicle.id,
    isBike,
    wheels: vehicle.wheels,
    mass: vehicle.mass,

    maxSpeed: (vehicle.vmax / 3.6) * CONFIG.SPEED_SCALE * speedMul,  // m/s
    accel: lerp(4, 16, vehicle.acc / 10) * accelMul,                 // m/s²
    brake: lerp(10, 30, vehicle.brk / 10) * brakeMul,                // m/s²
    reverseMaxSpeed: (vehicle.vmax / 3.6) * CONFIG.SPEED_SCALE * 0.25,

    turnRate: lerp(1.6, 3.2, vehicle.hand / 10) * (isBike ? 1.15 : 1),  // rad/s
    gripLateral: lerp(0.5, 1.0, vehicle.hand / 10) * gripMul,           // 0..~1.3
    driftBias: vehicle.drift / 10,                                       // 0..1
    // A mayor peso, más inercia y más daño causado.
    inertia: vehicle.mass / 1500,

    maxHealth: (30 + vehicle.dur * 14) * armorMul
  };
}

// Valores normalizados 0-100 para barras del garaje.
export function uiStats(vehicle, upgrades) {
  const s = deriveStats(vehicle, upgrades);
  const pct = (v, max) => Math.round(Math.min(100, Math.max(0, (v / max) * 100)));
  return {
    speed: pct(s.maxSpeed, (480 / 3.6) * CONFIG.SPEED_SCALE * 1.2),
    accel: pct(s.accel, 16 * 1.36),
    handling: pct(vehicle.hand * 10, 100),
    drift: pct(vehicle.drift * 10, 100),
    durability: pct(s.maxHealth, (30 + 10 * 14) * 1.5),
    braking: pct(s.brake, 30 * 1.3),
    weight: vehicle.mass
  };
}

export function upgradeCost(vehicle, key, currentLevel) {
  const base = Math.max(500, Math.round(vehicle.price * 0.08));
  return Math.round(base * (currentLevel + 1) * Math.pow(1.6, currentLevel));
                                  }
