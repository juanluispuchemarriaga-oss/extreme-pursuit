import * as THREE from 'three';
import { bus } from '../core/events.js';
import { clamp } from '../core/util.js';

// Misiles guiados. Giro limitado (se pueden esquivar) que se reduce con el tiempo.
// launch({x,y,z, dx,dy,dz, target, speed, turn, life, damage, radius, owner}) -> misil | null

const MAX_MISSILES = 8;
const PI = Math.PI;

export class MissileSystem {
  constructor({ scene, world, particles }) {
    this.scene = scene;
    this.world = world;
    this.particles = particles;
    this.list = [];
    this.pool = [];

    this.geoBody = new THREE.CylinderGeometry(0.16, 0.16, 1.8, 8).rotateX(PI / 2);
    this.geoNose = new THREE.ConeGeometry(0.16, 0.6, 8).rotateX(PI / 2);
    this.geoFin = new THREE.BoxGeometry(1, 1, 1);
    this.geoFlame = new THREE.ConeGeometry(0.14, 0.9, 6).rotateX(-PI / 2);
    this.matBody = new THREE.MeshLambertMaterial({ color: 0xd8dbe0 });
    this.matNose = new THREE.MeshLambertMaterial({ color: 0xc1121f });
    this.matFin = new THREE.MeshLambertMaterial({ color: 0x555a62 });
    this.matFlame = new THREE.MeshBasicMaterial({
      color: 0xff8a1c, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false
    });

    for (let i = 0; i < MAX_MISSILES; i++) this.pool.push(this._makeGroup());
  }

  _makeGroup() {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(this.geoBody, this.matBody));
    const nose = new THREE.Mesh(this.geoNose, this.matNose);
    nose.position.z = 1.2;
    g.add(nose);
    const f1 = new THREE.Mesh(this.geoFin, this.matFin);
    f1.scale.set(0.9, 0.04, 0.3);
    f1.position.z = -0.7;
    g.add(f1);
    const f2 = new THREE.Mesh(this.geoFin, this.matFin);
    f2.scale.set(0.04, 0.9, 0.3);
    f2.position.z = -0.7;
    g.add(f2);
    const flame = new THREE.Mesh(this.geoFlame, this.matFlame);
    flame.position.z = -1.35;
    g.add(flame);
    g.visible = false;
    g.scale.setScalar(1.3);
    this.scene.add(g);
    return g;
  }

  get activeCount() {
    return this.list.length;
  }

  launch(o) {
    if (this.list.length >= MAX_MISSILES) return null;
    const g = this.pool.pop();
    if (!g) return null;
    let dx = o.dx, dy = o.dy, dz = o.dz;
    const l = Math.hypot(dx, dy, dz) || 1;
    dx /= l; dy /= l; dz /= l;
    const life = o.life || 7;
    const m = {
      g, x: o.x, y: o.y, z: o.z, dx, dy, dz,
      speed: 0, maxSpeed: o.speed || 62, turn: o.turn || 1.5,
      life, maxLife: life, age: 0,
      target: o.target || null, damage: o.damage || 42, radius: o.radius || 11,
      owner: o.owner || null, trailT: 0
    };
    g.visible = true;
    g.position.set(m.x, m.y, m.z);
    g.lookAt(m.x + dx, m.y + dy, m.z + dz);
    this.list.push(m);
    bus.emit('missile:launched', { missile: m, x: m.x, y: m.y, z: m.z });
    return m;
  }

  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      m.age += dt;
      m.life -= dt;

      // Guiado
      const t = m.target;
      if (t && !t.destroyed && m.age > 0.2) {
        let ex = t.x + (t.vx || 0) * 0.25 - m.x;
        let ey = 0.9 - m.y;
        let ez = t.z + (t.vz || 0) * 0.25 - m.z;
        const el = Math.hypot(ex, ey, ez) || 1;
        ex /= el; ey /= el; ez /= el;
        const dot = clamp(m.dx * ex + m.dy * ey + m.dz * ez, -1, 1);
        const ang = Math.acos(dot);
        if (ang > 1e-4) {
          const maxTurn = m.turn * (1 - 0.45 * clamp(m.age / m.maxLife, 0, 1)) * dt;
          const f = Math.min(1, maxTurn / ang);
          let nx = m.dx + (ex - m.dx) * f;
          let ny = m.dy + (ey - m.dy) * f;
          let nz = m.dz + (ez - m.dz) * f;
          const nl = Math.hypot(nx, ny, nz) || 1;
          m.dx = nx / nl; m.dy = ny / nl; m.dz = nz / nl;
        }
      }

      m.speed = m.maxSpeed * clamp(0.55 + m.age * 0.6, 0.55, 1);
      m.x += m.dx * m.speed * dt;
      m.y += m.dy * m.speed * dt;
      m.z += m.dz * m.speed * dt;

      m.g.position.set(m.x, m.y, m.z);
      m.g.lookAt(m.x + m.dx, m.y + m.dy, m.z + m.dz);

      m.trailT -= dt;
      if (m.trailT <= 0 && this.particles) {
        m.trailT = 0.045;
        this.particles.missileTrail(m.x - m.dx, m.y - m.dy, m.z - m.dz, 1);
      }

      // Impactos
      let hit = m.y <= 0.35;
      if (!hit && m.y < 3.4) {
        const vs = this.world.getVehicles();
        for (let k = 0; k < vs.length; k++) {
          const v = vs[k];
          if (!v || v.destroyed) continue;
          const dx = v.x - m.x;
          const dz = v.z - m.z;
          const r = v.bound * 0.55 + 1.0;
          if (dx * dx + dz * dz < r * r) { hit = true; break; }
        }
        if (!hit && !this.world.isOpen(m.x, m.z, 0.5)) hit = true;
      }
      if (hit) {
        this._detonate(m, i, false);
      } else if (m.life <= 0) {
        this._detonate(m, i, true);
      }
    }
  }

  _detonate(m, index, air) {
    if (air) {
      if (this.particles) this.particles.explosion(m.x, Math.max(0, m.y), m.z, 0.5);
    } else {
      this.world.explode(m.x, m.z, { radius: m.radius, damage: m.damage, scale: 1.3, source: m.owner });
    }
    bus.emit('missile:exploded', { x: m.x, y: m.y, z: m.z, air, missile: m });
    this._release(index);
  }

  _release(index) {
    const m = this.list[index];
    m.g.visible = false;
    this.pool.push(m.g);
    this.list.splice(index, 1);
  }

  // Misil más cercano que persigue a "player": {dist, dx, dz, missile} o null.
  threat(player) {
    let best = null;
    for (const m of this.list) {
      if (m.target !== player) continue;
      const dx = m.x - player.x;
      const dz = m.z - player.z;
      const d = Math.hypot(dx, dz);
      if (!best || d < best.dist) best = { dist: d, dx, dz, missile: m };
    }
    return best;
  }

  clear() {
    for (let i = this.list.length - 1; i >= 0; i--) this._release(i);
  }

  dispose() {
    this.clear();
    for (const g of this.pool) this.scene.remove(g);
    this.pool.length = 0;
    this.geoBody.dispose();
    this.geoNose.dispose();
    this.geoFin.dispose();
    this.geoFlame.dispose();
    this.matBody.dispose();
    this.matNose.dispose();
    this.matFin.dispose();
    this.matFlame.dispose();
  }
      }
