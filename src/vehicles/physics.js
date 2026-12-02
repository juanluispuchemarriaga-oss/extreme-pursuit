import * as THREE from 'three';
import { clamp, lerp, damp, wrapAngle } from '../core/util.js';
import { bus } from '../core/events.js';
import { animateWheels, setVehicleBraking } from './models.js';

// Parte 2 de Vehicle: ajustes (TUNING) y métodos de simulación y efectos.
// vehicle.js los añade al prototipo de Vehicle con Object.assign.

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

const BUBBLE_GEO = new THREE.SphereGeometry(1, 14, 10);

export const PhysicsMethods = {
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
  },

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
  },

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
  },

  _updateSkidState(dt, thr, brake, braking, slipRatio, sp, spd01, vF, accMul, sin, cos) {
    const lockSkid = braking && brake > 0.85 ? brake * clamp((sp - 10) / 12, 0, 1) : 0;
    const slideSkid = this.sliding ? clamp(slipRatio * 2, 0.4, 1) : 0;
    const wheelspin = thr > 0.9 && vF < 6 && this.stats.accel * accMul * this._surf.accel > 11 ? 0.5 : 0;
    this.skidAmount = Math.max(lockSkid > 0.55 ? lockSkid : 0, slideSkid, wheelspin);
    this.slip = clamp(Math.max(slideSkid, lockSkid * 0.8, wheelspin), 0, 1);
    this._lockOrSlide = lockSkid > 0.55 || slideSkid > 0;
  },

  _updateEffects(dt, sin, cos) {
    const p = this.particles;
    const sm = this.skidmarks;
    const surf = this._surf;

    // Marcas y humo de neumáticos
    const skidding = this.skidAmount > 0.3 && this.speed > 2 && !this.destroyed;
    if (skidding) {
      this._smokeT -= dt;
      const doSmoke = this._smokeT <= 0;
      if (doSmoke) this._smokeT = 0.05;
      const ww = clamp(this.dim.wid * 0.12, 0.12, 0.4);
      for (let i = 0; i < this.wheels.length; i++) {
        const w = this.wheels[i];
        if (w.front && !this._lockOrSlide) continue;
        const wx = this.x + w.x * cos + w.z * sin;
        const wz = this.z - w.x * sin + w.z * cos;
        if (sm && surf.marks) sm.add(this.id * 10 + i, wx, wz, ww, this.skidAmount);
        if (p && doSmoke && surf.marks) p.tireSmoke(wx, 0, wz, this.vx, this.vz, 1);
      }
      this._skidding = true;
    } else if (this._skidding) {
      this._endSkids();
      this._skidding = false;
    }

    // Polvo en superficies sueltas
    if (p && surf.dust && this.speed > 6 && !this.destroyed) {
      this._dustT -= dt;
      if (this._dustT <= 0) {
        this._dustT = 0.06;
        const back = this.dim.len * 0.4;
        p.dust(this.x - sin * back, 0, this.z - cos * back, this.vx, this.vz, 1);
      }
    }

    if (!p) return;

    // Llama del nitro
    if (this.nitroActive) {
      const back = this.dim.len * 0.5;
      p.nitro(this.x - sin * back, 0.4, this.z - cos * back, sin, cos, 2);
    }

    // Daño visible: humo y fuego
    const ratio = this.healthRatio;
    if (this.destroyed || ratio < TUNING.fireRatio) {
      this._fxT -= dt;
      if (this._fxT <= 0) {
        this._fxT = 0.1;
        const fx = this.x + sin * this.dim.len * 0.3;
        const fz = this.z + cos * this.dim.len * 0.3;
        if (this.destroyed || ratio < TUNING.burnRatio) p.fire(fx, 0.6, fz, 2, 1);
        else p.smoke(fx, 0.9, fz, 1, 0.8, true);
      }
    }

    // EMP: chispas eléctricas ocasionales
    if (this.disabled > 0 && !this.destroyed && Math.random() < dt * 4) {
      p.sparks(this.x, 0.8, this.z, 0, 0, 4);
    }
  },

  _endSkids() {
    if (!this.skidmarks) return;
    for (let i = 0; i < this.wheels.length; i++) this.skidmarks.end(this.id * 10 + i);
  },

  _applyTransform() {
    this.model.position.set(this.x, 0, this.z);
    this.model.rotation.y = this.heading;
  },

  _syncModel(dt, vF, brakeLight) {
    this._applyTransform();
    const bg = this.bodyGroup;
    if (this.destroyed) {
      bg.rotation.z = damp(bg.rotation.z, 0.22, 3, dt);
      bg.rotation.x = damp(bg.rotation.x, 0.06, 3, dt);
    } else {
      const roll = this.isBike
        ? clamp(-this.accLat * 0.02, -0.55, 0.55)
        : clamp(this.accLat * 0.0012, -0.1, 0.1);
      const pitch = clamp(-this.accLong * 0.004, -0.07, 0.07);
      bg.rotation.z = damp(bg.rotation.z, roll, 10, dt);
      bg.rotation.x = damp(bg.rotation.x, pitch, 10, dt);
    }
    this.steerVis = damp(this.steerVis, -this._steerIn * 0.5, 12, dt);
    animateWheels(this.model, vF, this.steerVis, dt);
    if (brakeLight !== this._bl) {
      this._bl = brakeLight;
      setVehicleBraking(this.model, brakeLight);
    }
  },

  _syncBubble() {
    const on = this.shield > 0 || this.invuln > 0;
    if (!on) {
      if (this.bubble) this.bubble.visible = false;
      return;
    }
    if (!this.bubble) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x5ff3ff, transparent: true, opacity: 0.22, depthWrite: false, fog: false
      });
      this.bubble = new THREE.Mesh(BUBBLE_GEO, mat);
      this.bubble.position.y = Math.max(this.dim.hei, 1.1) * 0.5;
      this.bubble.scale.set(
        Math.max(this.dim.wid * 0.85, 0.9),
        Math.max(this.dim.hei, 1.2) * 0.8,
        this.dim.len * 0.65
      );
      this.bubble.renderOrder = 5;
      this.model.add(this.bubble);
    }
    const inv = this.invuln > 0;
    const remaining = inv ? this.invuln : this.shield;
    this.bubble.material.color.setHex(inv ? 0xffd23f : 0x5ff3ff);
    this.bubble.material.opacity = 0.18 + 0.1 * Math.sin(this.time * 8);
    // Parpadea cuando quedan menos de 1,5 s.
    this.bubble.visible = remaining > 1.5 || Math.sin(this.time * 24) > 0;
  }
};
// FIN
