import { CONFIG } from '../core/config.js';
import { clamp, lerp } from '../core/util.js';
import { bus } from '../core/events.js';
import { disposeVehicleModel } from './models.js';
import { TUNING, PhysicsMethods } from './vehicle-physics.js';

// Vehículo con física de arcade. Lo usan el jugador y la policía.
// Este archivo tiene el estado, los daños y las colisiones; la simulación (update, motor,
// derrapes, efectos) está en vehicle-physics.js y se añade al final de este archivo.
//
// Convención: forward = (sin heading, 0, cos heading). heading AUMENTA al girar a la izquierda.
// input.steer: -1 izquierda, +1 derecha.
//
// Construcción:
//   new Vehicle({ stats, model, def, particles, skidmarks, owner, x, z, heading, color })
//   stats  = deriveStats(...) de stats.js
//   model  = buildVehicleModel(...) / buildPoliceModel(...) de models.js

export { TUNING };

export const SURFACES = {
  asphalt:  { id: 'asphalt',  grip: 1.00, drag: 1.0, accel: 1.00, marks: true,  dust: false },
  concrete: { id: 'concrete', grip: 1.00, drag: 1.0, accel: 1.00, marks: true,  dust: false },
  dirt:     { id: 'dirt',     grip: 0.78, drag: 1.5, accel: 0.90, marks: false, dust: true },
  grass:    { id: 'grass',    grip: 0.68, drag: 2.0, accel: 0.80, marks: false, dust: true },
  sand:     { id: 'sand',     grip: 0.58, drag: 2.6, accel: 0.75, marks: false, dust: true }
};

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
}

// Añade update(), _updateEngine(), _updateEffects()... definidos en vehicle-physics.js
Object.assign(Vehicle.prototype, PhysicsMethods);

// Colisión entre dos vehículos usando sus círculos. Devuelve true si hubo contacto.
export function collideVehicles(a, b) {
  if (a === b) return false;
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const bound = a.bound + b.bound;
  if (dx * dx + dz * dz > bound * bound) return false;

  let bestPen = 0;
  let bnx = 0, bnz = 0, bcx = 0, bcz = 0;
  for (let i = 0; i < a.circles.length; i++) {
    const ca = a.circles[i];
    for (let j = 0; j < b.circles.length; j++) {
      const cb = b.circles[j];
      const ddx = ca.x - cb.x;
      const ddz = ca.z - cb.z;
      const min = ca.r + cb.r;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 >= min * min) continue;
      const d = Math.sqrt(d2);
      const pen = min - d;
      if (pen > bestPen) {
        bestPen = pen;
        if (d > 0.001) { bnx = ddx / d; bnz = ddz / d; }
        else { bnx = dx >= 0 ? 1 : -1; bnz = 0; }
        bcx = cb.x + bnx * cb.r;
        bcz = cb.z + bnz * cb.r;
      }
    }
  }
  if (bestPen <= 0) return false;
  a.bumpVehicle(b, bnx, bnz, bestPen, bcx, bcz);
  return true;
}
// FIN
