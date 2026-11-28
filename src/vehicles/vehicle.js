import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { clamp, lerp, damp, wrapAngle } from '../core/util.js';
import { bus } from '../core/events.js';
import { animateWheels, setVehicleBraking, disposeVehicleModel } from './models.js';

// Vehículo con física de arcade. Lo usan el jugador y la policía.
//
// Convención: forward = (sin heading, 0, cos heading). heading AUMENTA al girar a la izquierda.
// input.steer: -1 izquierda, +1 derecha.
//
// Construcción:
//   new Vehicle({ stats, model, def, particles, skidmarks, owner, x, z, heading, color })
//   stats  = deriveStats(...) de stats.js
//   model  = buildVehicleModel(...) / buildPoliceModel(...) de models.js

export const SURFACES = {
  asphalt:  { id: 'asphalt',  grip: 1.00, drag: 1.0, accel: 1.00, marks: true,  dust: false },
  concrete: { id: 'concrete', grip: 1.00, drag: 1.0, accel: 1.00, marks: true,  dust: false },
  dirt:     { id: 'dirt',     grip: 0.78, drag: 1.5, accel: 0.90, marks: false, dust: true },
  grass:    { id: 'grass',    grip: 0.68, drag: 2.0, accel: 0.80, marks: false, dust: true },
  sand:     { id: 'sand',     grip: 0.58, drag: 2.6, accel: 0.75, marks: false, dust: true }
};

export const TUNING = {
  nitroMax: 100,
  nitroStart: 40,
  nitroUse: 34,            // por segundo mientras está activo
  nitroRegen: 4,           // por segundo
  nitroRegenDelay: 3,      // segundos sin usarlo antes de recargar
  nitroSpeedMul: 1.35,
  nitroAccelMul: 2.2,
  turboAccelMul: 1.8,
  shieldPassThrough: 0.08, // fracción del daño que atraviesa el escudo
  fireRatio: 0.30,         // por debajo: humo
  burnRatio: 0.15,         // por debajo: fuego
  damageThreshold: 3.5,    // m/s de impacto que no hacen daño
  damageScale: 0.9,
  restitution: 0.35
};

const _surfCache = new WeakMap();

// Cuánto compensa el vehículo las superficies malas (0..1).
export function offroadAbility(def) {
  if (!def) return 0;
  if (def.category === 'offroad') return 0.85;
  if (def.body === 'buggy') return 0.9;
  if (def.category === 'truck') return 0.5;
  if (def.category === 'police' && def.police === 'armored') return 0.5;
  if (def.category === 'moto_naked' || def.category === 'moto_sport') return 0.25;
  return 0;
}

let NEXT_ID = 1;
const BUBBLE_GEO = new THREE.SphereGeometry(1, 14, 10);

export class Vehicle {
  constructor(opts) {
    this.id = NEXT_ID++;
    this.stats = opts.stats;
    this.def = opts.def || null;
    this.model = opts.model;
    this.owner = opts.owner || 'npc';
    this.particles = opts.particles || null;
    this.skidmarks = opts.skidmarks || null;
    this.color = opts.color || (this.def && this.def.color) || '#888888';
    this.offroad = offroadAbility(this.def);
    this.isBike = !!this.stats.isBike;

    const ud = this.model.userData;
    this.dim = ud.dim;
    this.bodyGroup = ud.bodyGroup;
    this.wheels = ud.wheels;

    this.maxHealth = this.stats.maxHealth;
    this.input = { throttle: 0, brake: 0, steer: 0, nitro: false };

    this._surfByKey = {};
    this.surfaceKey = 'asphalt';
    this._surf = this._effectiveSurface('asphalt');

    this._buildCircles();
    this._steerIn = 0;
    this.bubble = null;
    this.reset(opts.x || 0, opts.z || 0, opts.heading || 0);
    if (opts.nitro !== undefined) this.nitro = clamp(opts.nitro, 0, TUNING.nitroMax);
  }

  // ---------- Estado ----------
  reset(x, z, heading) {
    this.x = x; this.z = z; this.heading = heading || 0;
    this.vx = 0; this.vz = 0; this.yawVel = 0;
    this.vF = 0; this.vL = 0; this.speed = 0;
    this.maxSpeedNow = this.stats.maxSpeed;

    this.health = this.maxHealth;
    this.destroyed = false;
    this.wreckTime = 0;
    this.time = 0;

    this.shield = 0;
    this.invuln = 0;
    this.disabled = 0;
    this.boostTimer = 0;
    this.boostMul = 1;
    this.nitro = TUNING.nitroStart;
    this.nitroActive = false;
    this._nitroIdle = 0;

    this.sliding = false;
    this.braking = false;
    this.reversing = false;
    this.slip = 0;
    this.skidAmount = 0;
    this.rpm = 0.2;
    this.gear = 0;
    this._shiftCd = 0;

    this.spin = 0;
    this._hitCd = 0;
    this._scrapeCd = 0;
    this._smokeT = 0;
    this._dustT = 0;
    this._fxT = 0;
    this._prevVF = 0;
    this.accLong = 0;
    this.accLat = 0;
    this.steerVis = 0;
    this._steerIn = 0;
    this._bl = null;
    this._skidding = false;

    this.input.throttle = 0; this.input.brake = 0; this.input.steer = 0; this.input.nitro = false;
    this.bodyGroup.rotation.set(0, 0, 0);
    this._endSkids();
    this._updateCircles();
    this._applyTransform();
    if (this.bubble) this.bubble.visible = false;
  }

  attach(scene) {
    scene.add(this.model);
  }

  detach() {
    if (this.model.parent) this.model.parent.remove(this.model);
    this._endSkids();
  }

  dispose() {
    this.detach();
    if (this.bubble) {
      this.bubble.material.dispose();
      this.bubble = null;
    }
    disposeVehicleModel(this.model);
  }

  get kmh() {
    return (this.speed * 3.6) / CONFIG.SPEED_SCALE;
  }

  get healthRatio() {
    return this.maxHealth > 0 ? this.health / this.maxHealth : 0;
  }

  getCameraTarget() {
    return {
      x: this.x, z: this.z, vx: this.vx, vz: this.vz,
      speed: this.speed, maxSpeed: this.stats.maxSpeed, heading: this.heading
    };
  }

  // ---------- Superficie ----------
  _effectiveSurface(key) {
    if (this._surfByKey[key]) return this._surfByKey[key];
    const b = SURFACES[key] || SURFACES.asphalt;
    const o = this.offroad * 0.6;
    const eff = {
      id: b.id,
      grip: lerp(b.grip, 1, o),
      drag: lerp(b.drag, 1, o),
      accel: lerp(b.accel, 1, o),
      marks: b.marks,
      dust: b.dust
    };
    this._surfByKey[key] = eff;
    return eff;
  }

  setSurface(key) {
    if (key === this.surfaceKey) return;
    this.surfaceKey = SURFACES[key] ? key : 'asphalt';
    this._surf = this._effectiveSurface(this.surfaceKey);
  }

  // ---------- Efectos externos ----------
  giveNitro(amount) {
    this.nitro = clamp(this.nitro + amount, 0, TUNING.nitroMax);
  }

  applyTurbo(seconds, mul = 1.6) {
    this.boostTimer = Math.max(this.boostTimer, seconds);
    this.boostMul = mul;
  }

  setShield(seconds) {
    this.shield = Math.max(this.shield, seconds);
  }

  setInvulnerable(seconds) {
    this.invuln = Math.max(this.invuln, seconds);
  }

  // EMP: el vehículo pierde el control durante "seconds".
  disable(seconds) {
    if (this.destroyed) return;
    this.disabled = Math.max(this.disabled, seconds);
  }

  repair(amount) {
    if (this.destroyed || amount <= 0) return 0;
    const before = this.health;
    this.health = Math.min(this.maxHealth, this.health + amount);
    return this.health - before;
  }

  takeDamage(amount, info) {
    if (this.destroyed || amount <= 0) return 0;
    if (this.invuln > 0) return 0;
    if (this.shield > 0) amount *= TUNING.shieldPassThrough;
    this.health -= amount;
    bus.emit('vehicle:damaged', { vehicle: this, amount, health: this.health, info: info || null });
    if (this.health <= 0) {
      this.health = 0;
      this._destroy(info);
    }
    return amount;
  }

  _destroy(info) {
    this.destroyed = true;
    this.wreckTime = 0;
    this.nitroActive = false;
    this.input.throttle = 0; this.input.brake = 0; this.input.steer = 0; this.input.nitro = false;
    if (this.particles) {
      const s = clamp(this.dim.len / 4.5, 0.8, 1.8);
      this.particles.explosion(this.x, 0, this.z, s);
    }
    this._endSkids();
    bus.emit('vehicle:destroyed', { vehicle: this, info: info || null });
  }

  // Onda expansiva (misiles, bombas). Devuelve el daño aplicado.
  blast(x, z, radius, damage, push = 18) {
    const dx = this.x - x;
    const dz = this.z - z;
    const d = Math.hypot(dx, dz);
    if (d > radius) return 0;
    const f = clamp(1 - d / radius, 0.1, 1);
    const nx = d > 0.01 ? dx / d : 1;
    const nz = d > 0.01 ? dz / d : 0;
    const k = (push * f) / Math.sqrt(Math.max(0.5, this.stats.inertia));
    this.vx += nx * k;
    this.vz += nz * k;
    this.spin = 0.6;
    this.yawVel += (Math.random() - 0.5) * 4 * f;
    return this.takeDamage(damage * f, { kind: 'blast' });
  }

  // ---------- Colisiones ----------
  _buildCircles() {
    const L = this.dim.len;
    const W = this.dim.wid;
    const r = Math.max(0.35, W * 0.5 * 0.92);
    const n = clamp(Math.round(L / (r * 1.8)), 2, 6);
    const span = Math.max(0, L - 2 * r);
    this.circles = [];
    for (let i = 0; i < n; i++) {
      this.circles.push({ off: -span / 2 + (span * i) / (n - 1), x: 0, z: 0, r });
    }
    this.bound = Math.hypot(L, W) / 2;
  }

  _updateCircles() {
    const s = Math.sin(this.heading);
    const c = Math.cos(this.heading);
    for (let i = 0; i < this.circles.length; i++) {
      const ci = this.circles[i];
      ci.x = this.x + ci.off * s;
      ci.z = this.z + ci.off * c;
    }
  }

  syncCollision() {
    this._updateCircles();
  }

  // Registra un impacto: daño, chispas, evento y giro por el golpe.
  registerHit(impact, cx, cz, nx, nz, other, hardness = 1) {
    if (impact < 0.4) return;
    const dmg = Math.max(0, impact - TUNING.damageThreshold) * TUNING.damageScale * hardness;
    if (dmg > 0) this.takeDamage(dmg, { kind: other ? 'vehicle' : 'static', impact, other: other || null });

    if (impact > 1.2 && this._hitCd <= 0) {
      this._hitCd = 0.12;
      if (this.particles) {
        this.particles.sparks(cx, 0.5, cz, nx, nz, Math.min(14, 3 + impact * 0.6));
        if (impact > 8) this.particles.debris(cx, 0.3, cz, this.color, 4);
      }
      bus.emit('vehicle:collision', {
        vehicle: this, other: other || null, impact, x: cx, z: cz, nx, nz,
        kind: other ? 'vehicle' : 'static', heavy: impact > 12
      });
    }

    const rx = cx - this.x;
    const rz = cz - this.z;
    const torque = rz * nx - rx * nz;
    const kick = clamp((torque * impact * 0.05) / Math.max(0.3, this.stats.inertia), -2.5, 2.5);
    this.yawVel += kick;
    if (Math.abs(kick) > 0.3) this.spin = 0.5;
  }

  // Obstáculo inmóvil. n apunta del obstáculo hacia el vehículo. Devuelve la velocidad de impacto.
  bumpStatic(nx, nz, pen, cx, cz, hardness = 1, restitution = TUNING.restitution) {
    if (cx === undefined) { cx = this.x; cz = this.z; }
    this.x += nx * pen;
    this.z += nz * pen;
    let impact = 0;
    const vn = this.vx * nx + this.vz * nz;
    if (vn < 0) {
      impact = -vn;
      this.vx -= (1 + restitution) * vn * nx;
      this.vz -= (1 + restitution) * vn * nz;
      const vn2 = this.vx * nx + this.vz * nz;
      const tx = this.vx - vn2 * nx;
      const tz = this.vz - vn2 * nz;
      const f = Math.min(0.35, 0.05 + impact * 0.012);
      this.vx -= tx * f;
      this.vz -= tz * f;
    }
    if (impact > 0.4) {
      this.registerHit(impact, cx, cz, nx, nz, null, hardness);
    } else {
      // Roce continuo contra el muro.
      const vn2 = this.vx * nx + this.vz * nz;
      const tsp = Math.hypot(this.vx - vn2 * nx, this.vz - vn2 * nz);
      if (tsp > 8 && this._scrapeCd <= 0) {
        this._scrapeCd = 0.08;
        if (this.particles) this.particles.sparks(cx, 0.4, cz, nx, nz, 3);
        bus.emit('vehicle:scrape', { vehicle: this, speed: tsp, x: cx, z: cz });
      }
      if (tsp > 8) {
        const k = 1 - 0.9 * this._dt;
        this.vx *= k;
        this.vz *= k;
      }
    }
    this._updateCircles();
    return impact;
  }

  // Objeto blando/destruible (cajas, conos, vallas): frena al vehículo según la masa del objeto.
  hitSoft(propMass, cx, cz, nx, nz) {
    const sp = this.speed;
    if (sp < 2) return 0;
    const frac = propMass / (propMass + this.stats.mass);
    const loss = clamp(frac * 1.2, 0.02, 0.5);
    this.vx *= 1 - loss;
    this.vz *= 1 - loss;
    this.registerHit(sp * frac * 2.5, cx, cz, nx || 0, nz || 0, null, 0.5);
    return loss;
  }

  // Choque con otro vehículo. n apunta de "other" hacia este vehículo.
  bumpVehicle(other, nx, nz, pen, cx, cz) {
    const ma = this.stats.mass;
    const mb = other.stats.mass;
    const tot = ma + mb;
    this.x += nx * pen * (mb / tot);
    this.z += nz * pen * (mb / tot);
    other.x -= nx * pen * (ma / tot);
    other.z -= nz * pen * (ma / tot);

    const rvn = (this.vx - other.vx) * nx + (this.vz - other.vz) * nz;
    if (rvn < 0) {
      const e = 0.3;
      const j = (-(1 + e) * rvn) / (1 / ma + 1 / mb);
      this.vx += (j / ma) * nx;
      this.vz += (j / ma) * nz;
      other.vx -= (j / mb) * nx;
      other.vz -= (j / mb) * nz;
      const impact = -rvn;
      const fa = clamp((2 * mb) / tot, 0.25, 1.75);
      const fb = clamp((2 * ma) / tot, 0.25, 1.75);
      this.registerHit(impact * fa, cx, cz, nx, nz, other, 1);
      other.registerHit(impact * fb, cx, cz, -nx, -nz, this, 1);
    }
    this._updateCircles();
    other._updateCircles();
  }

  // ---------- Actualización ----------
  update(dt) {
    this._dt = dt;
    this.time += dt;
    this._tickTimers(dt);

    const st = this.stats;
    const inp = this.input;
    const alive = !this.destroyed;
    const ctrl = alive && this.disabled <= 0;
    const throttleIn = ctrl ? clamp(inp.throttle, 0, 1) : 0;
    const brake = ctrl ? clamp(inp.brake, 0, 1) : 0;
    const steer = ctrl ? clamp(inp.steer, -1, 1) : 0;
    const forcedSlow = ctrl ? 0 : (alive ? 3 : 6);

    // Nitro
    const wantNitro = ctrl && !!inp.nitro && this.nitro > 0.5;
    if (wantNitro !== this.nitroActive) {
      this.nitroActive = wantNitro;
      bus.emit('vehicle:nitro', { vehicle: this, on: wantNitro });
    }
    if (this.nitroActive) {
      this.nitro = Math.max(0, this.nitro - TUNING.nitroUse * dt);
      this._nitroIdle = 0;
    } else {
      this._nitroIdle += dt;
      if (this._nitroIdle > TUNING.nitroRegenDelay) {
        this.nitro = Math.min(TUNING.nitroMax, this.nitro + TUNING.nitroRegen * dt);
      }
    }

    let spdMul = 1;
    let accMul = 1;
    if (this.boostTimer > 0) { spdMul = this.boostMul; accMul = TUNING.turboAccelMul; }
    if (this.nitroActive) {
      spdMul = Math.max(spdMul, TUNING.nitroSpeedMul);
      accMul = Math.max(accMul, TUNING.nitroAccelMul);
    }
    const thr = this.nitroActive ? 1 : throttleIn;
    const maxSp = st.maxSpeed * spdMul;
    this.maxSpeedNow = maxSp;

    // Descomposición de la velocidad en ejes del vehículo.
    let sin = Math.sin(this.heading);
    let cos = Math.cos(this.heading);
    let vF = this.vx * sin + this.vz * cos;
    let vL = this.vx * cos - this.vz * sin;
    const sp = Math.hypot(this.vx, this.vz);
    const surf = this._surf;

    // Longitudinal
    let drive = 0;
    let slow = 0;
    let braking = false;
    let reversing = false;

    if (thr > 0) {
      if (vF > -0.6) {
        const r = clamp(vF / maxSp, 0, 1.2);
        drive += st.accel * accMul * surf.accel * thr * Math.max(0, 1 - r * r);
      } else {
        slow += st.brake * thr;
      }
    }
    if (brake > 0) {
      if (vF > 0.6) {
        slow += st.brake * brake * Math.sqrt(surf.grip);
        braking = true;
      } else {
        const r = clamp(-vF / Math.max(1, st.reverseMaxSpeed), 0, 1.2);
        drive -= st.accel * 0.55 * brake * surf.accel * Math.max(0, 1 - r * r);
        reversing = true;
      }
    }
    const spAbs = Math.abs(vF);
    slow += (1.0 + spAbs * 0.05) * surf.drag;
    if (spAbs > maxSp) slow += (spAbs - maxSp) * 1.5;
    slow += forcedSlow;

    vF += drive * dt;
    const dec = slow * dt;
    if (Math.abs(vF) <= dec) vF = 0;
    else vF -= Math.sign(vF) * dec;

    // Lateral: agarre y pérdida de tracción
    const slipRatio = sp > 2 ? Math.abs(vL) / sp : 0;
    if (!this.sliding && slipRatio > 0.30) this.sliding = true;
    else if (this.sliding && slipRatio < 0.14) this.sliding = false;

    const spd01 = clamp(sp / maxSp, 0, 1);
    let gripRate = (3 + 6 * (1 - st.driftBias * 0.7)) * st.gripLateral * surf.grip;
    if (braking) gripRate *= 1 - 0.5 * brake * clamp((sp - 8) / 15, 0, 1);
    if (thr > 0.8 && Math.abs(steer) > 0.45 && spd01 > 0.4) gripRate *= lerp(1, 0.55, st.driftBias);
    if (this.sliding) gripRate *= 0.7;
    if (this.isBike) gripRate *= 1.25;
    gripRate = Math.max(1.2, gripRate);
    vL *= Math.exp(-gripRate * dt);
    if (this.sliding) vF *= Math.exp(-0.5 * slipRatio * dt);

    // Dirección
    const lowSpeed = clamp(sp / 3.5, 0, 1);
    const gain = (st.turnRate * lowSpeed) / (1 + spd01 * (this.isBike ? 0.9 : 1.3));
    const dirSign = vF >= -0.2 ? 1 : -1;
    let target = -steer * gain * dirSign;
    if (this.sliding) target *= 1 + 0.35 * st.driftBias;
    const inertiaF = clamp(st.inertia, 0.15, 6);
    let lam = lerp(14, 5, clamp((inertiaF - 0.5) / 4, 0, 1));
    if (this.spin > 0) lam = 2.2;
    if (this.sliding) lam *= 0.75;
    this.yawVel = damp(this.yawVel, target, lam, dt);

    // Recomposición e integración
    this.vx = vF * sin + vL * cos;
    this.vz = vF * cos - vL * sin;
    const s2 = Math.hypot(this.vx, this.vz);
    const cap = maxSp * 1.5;
    if (s2 > cap) {
      this.vx *= cap / s2;
      this.vz *= cap / s2;
    }
    this.heading += this.yawVel * dt;
    if (Math.abs(this.heading) > 125) this.heading = wrapAngle(this.heading);
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    this.vF = vF;
    this.vL = vL;
    this.speed = Math.hypot(this.vx, this.vz);
    this.braking = braking;
    this.reversing = reversing;

    // Aceleraciones suavizadas para la inclinación visual
    const aF = (vF - this._prevVF) / Math.max(dt, 1e-4);
    this._prevVF = vF;
    this.accLong = damp(this.accLong, clamp(aF, -60, 60), 8, dt);
    this.accLat = damp(this.accLat, clamp(this.yawVel * vF, -150, 150), 8, dt);

    // Datos para audio y efectos
    this._updateEngine(dt, thr, Math.abs(vF));
    sin = Math.sin(this.heading);
    cos = Math.cos(this.heading);
    this._updateSkidState(dt, thr, brake, braking, slipRatio, sp, spd01, vF, accMul, sin, cos);
    this._updateEffects(dt, sin, cos);

    this._steerIn = damp(this._steerIn, steer, 14, dt);
    this._updateCircles();
    this._syncModel(dt, vF, braking || reversing);
    this._syncBubble();

    if (this.destroyed) this.wreckTime += dt;
  }

  _tickTimers(dt) {
    if (this.boostTimer > 0) {
      this.boostTimer -= dt;
      if (this.boostTimer <= 0) { this.boostTimer = 0; this.boostMul = 1; }
    }
    if (this.shield > 0) this.shield = Math.max(0, this.shield - dt);
    if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt);
    if (this.disabled > 0) this.disabled = Math.max(0, this.disabled - dt);
    if (this.spin > 0) this.spin = Math.max(0, this.spin - dt);
    if (this._hitCd > 0) this._hitCd -= dt;
    if (this._scrapeCd > 0) this._scrapeCd -= dt;
    if (this._shiftCd > 0) this._shiftCd -= dt;
  }

  _updateEngine(dt, thr, spAbs) {
    const G = 6;
    const ratio = clamp(spAbs / Math.max(1, this.stats.maxSpeed), 0, 1);
    const pos = Math.min(G - 0.001, ratio * G * 0.98);
    const g = Math.floor(pos);
    if (g !== this.gear && this._shiftCd <= 0) {
      const dir = g > this.gear ? 1 : -1;
      if (dir > 0 && thr > 0.3) this.rpm = Math.max(0.2, this.rpm - 0.28);
      this.gear = g;
      this._shiftCd = 0.25;
      bus.emit('vehicle:shift', { vehicle: this, gear: g + 1, dir });
    }
    const within = clamp(pos - this.gear, 0, 1);
    const target = 0.18 + 0.82 * clamp(within * 0.8 + thr * 0.28 + (this.nitroActive ? 0.1 : 0), 0, 1);
    this.rpm = damp(this.rpm, target, thr > 0 ? 9 : 5, dt);
  }

  _updateSkidState(dt, thr, brake, braking, slipRatio, sp, spd01, vF, accMul, sin, cos) {
    const lockSkid = braking && brake > 0.85 ? brake * clamp((sp - 10) / 12, 0, 1) : 0;
    const slideSkid = this.sliding ? clamp(slipRatio * 2, 0.4, 1) : 0;
    const wheelspin = thr > 0.9 && vF < 6 && this.stats.accel * accMul * this._surf.accel > 11 ? 0.5 : 0;
    this.skidAmount = Math.max(lockSkid > 0.55 ? lockSkid : 0, slideSkid, wheelspin);
    this.slip = clamp(Math.max(slideSkid, lockSkid * 0.8, wheelspin), 0, 1);
    this._lockOrSlide = lockSkid > 0.55 || slideSkid > 0
