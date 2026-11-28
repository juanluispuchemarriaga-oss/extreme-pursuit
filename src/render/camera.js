import * as THREE from 'three';
import { clamp, lerp, damp, angleDiff } from '../core/util.js';

// Cámara aérea inclinada que sigue al vehículo con suavizado independiente del framerate.
// Sin vibración continua: el temblor solo existe tras impactos (trauma) y decae rápido.

export const CAMERA_DEFAULTS = {
  pitch: 55 * Math.PI / 180, // inclinación sobre el horizonte
  distance: 28,              // metros al punto enfocado
  minZoom: 1.0,              // a velocidad 0
  maxZoom: 1.4,              // a velocidad máxima
  lookAhead: 0.3,            // segundos de adelanto según velocidad
  lookAheadMax: 18,          // metros
  smooth: 4.5,               // más alto = cámara más pegada
  baseYaw: 0,                // orientación fija de la cámara (rad)
  followHeading: 0.0,        // 0 = orientación fija, 1 = gira con el vehículo
  fov: 50,
  boostFov: 9                // grados extra con nitro/turbo
};

export class ChaseCamera {
  constructor(camera, options = {}) {
    this.cam = camera;
    this.o = Object.assign({}, CAMERA_DEFAULTS, options);
    this.focus = new THREE.Vector3();
    this.ahead = new THREE.Vector3();
    this.yaw = this.o.baseYaw;
    this.zoom = 1;
    this.boost = 0;
    this.boostTarget = 0;
    this.trauma = 0;
    this.time = 0;
    this.cam.fov = this.o.fov;
    this.cam.updateProjectionMatrix();
  }

  // Posiciona la cámara de golpe (inicio de partida).
  snap(t) {
    this.focus.set(t.x, 0, t.z);
    this.ahead.set(0, 0, 0);
    this.yaw = this.o.baseYaw + (t.heading || 0) * this.o.followHeading;
    this.zoom = 1;
    this.trauma = 0;
    this._place(0);
  }

  // Impacto: amount 0..1 (0.3 = golpe leve, 1 = explosión cercana).
  shake(amount) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  setBoost(on) {
    this.boostTarget = on ? 1 : 0;
  }

  // t = { x, z, vx, vz, speed, maxSpeed, heading }
  update(dt, t) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const o = this.o;

    const la = o.lookAhead;
    const lim = o.lookAheadMax;
    this.ahead.x = damp(this.ahead.x, clamp((t.vx || 0) * la, -lim, lim), 2, dt);
    this.ahead.z = damp(this.ahead.z, clamp((t.vz || 0) * la, -lim, lim), 2, dt);

    this.focus.x = damp(this.focus.x, t.x + this.ahead.x, o.smooth, dt);
    this.focus.z = damp(this.focus.z, t.z + this.ahead.z, o.smooth, dt);

    const sp = clamp((t.speed || 0) / Math.max(1, t.maxSpeed || 50), 0, 1);
    this.zoom = damp(this.zoom, lerp(o.minZoom, o.maxZoom, sp), 1.5, dt);

    const yawTarget = o.baseYaw + (t.heading || 0) * o.followHeading;
    this.yaw += angleDiff(this.yaw, yawTarget) * (1 - Math.exp(-1.2 * dt));

    this.boost = damp(this.boost, this.boostTarget, 4, dt);
    const fov = o.fov + o.boostFov * this.boost;
    if (Math.abs(this.cam.fov - fov) > 0.02) {
      this.cam.fov = fov;
      this.cam.updateProjectionMatrix();
    }

    this._place(dt);
  }

  _place(dt) {
    const o = this.o;
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const mag = this.trauma * this.trauma * 0.9;
    const tm = this.time;
    const sx = (Math.sin(tm * 23.1) + Math.sin(tm * 37.7 + 1.3)) * 0.5 * mag;
    const sy = (Math.sin(tm * 19.3 + 2.1) + Math.sin(tm * 41.9)) * 0.5 * mag * 0.6;
    const sz = (Math.sin(tm * 27.7 + 0.7) + Math.sin(tm * 33.3 + 3.1)) * 0.5 * mag;

    const d = o.distance * this.zoom;
    const horiz = d * Math.cos(o.pitch);
    const vert = d * Math.sin(o.pitch);

    this.cam.position.set(
      this.focus.x - Math.sin(this.yaw) * horiz + sx,
      vert + sy,
      this.focus.z - Math.cos(this.yaw) * horiz + sz
    );
    this.cam.lookAt(this.focus.x + sx * 0.5, 0.5, this.focus.z + sz * 0.5);
  }
                        }
