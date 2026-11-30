import * as THREE from 'three';
import { bus } from '../core/events.js';
import { GeoBuilder } from '../world/props.js';
import { SOUNDS } from '../audio/sfx.js';

// Objetos recogibles con ventaja temporal. Aparecen sobre carreteras, delante del jugador.
// Cada tipo tiene: forma propia, color, haz de luz, animación, partículas, sonido (pickup_<tipo>),
// duración e indicador de tiempo restante (effects()).

const PI = Math.PI;

export const PICKUP_TYPES = ['turbo', 'shield', 'repair', 'emp', 'invuln', 'money', 'nitro'];

export const PICKUP_DEFS = {
  turbo: {
    label: 'TURBO', color: '#ff8a1c', duration: 6, weight: 14,
    build(b) {
      b.cyl('#ff8a1c', 0, 0, 0, 0.6, 0.0, 0.8, 4);
      b.cyl('#ffd08a', 0, 0.7, 0, 0.6, 0.0, 0.8, 4);
    }
  },
  shield: {
    label: 'ESCUDO', color: '#5ff3ff', duration: 8, weight: 10,
    build(b) {
      b.cyl('#5ff3ff', 0, 0, 0, 0.6, 0.6, 0.9, 6, '#c9fbff');
      b.cyl('#9ffaff', 0, 0.9, 0, 0.6, 0.0, 0.45, 6);
    }
  },
  repair: {
    label: 'REPARACIÓN', color: '#4cd964', duration: 5, weight: 12,
    build(b) {
      b.box('#4cd964', 0, 0.5, 0, 1.3, 0.4, 0.4);
      b.box('#7dff90', 0, 0.05, 0, 0.4, 1.3, 0.4);
    }
  },
  emp: {
    label: 'EMP', color: '#8fb8ff', duration: 6, weight: 8,
    build(b) {
      b.cyl('#8fb8ff', 0, 0, 0, 0.0, 0.65, 0.65, 4);
      b.cyl('#dfeaff', 0, 0.65, 0, 0.65, 0.0, 0.65, 4);
    }
  },
  invuln: {
    label: 'INVULNERABLE', color: '#ffd23f', duration: 5, weight: 6,
    build(b) {
      b.box('#ffd23f', 0, 0.2, 0, 0.9, 0.35, 0.9, 0);
      b.box('#ffe58a', 0, 0.22, 0, 0.9, 0.35, 0.9, PI / 4);
      b.cyl('#fff2b8', 0, 0.58, 0, 0.3, 0.0, 0.4, 6);
    }
  },
  money: {
    label: 'DINERO', color: '#ffe066', duration: 0, weight: 28,
    build(b) {
      b.cyl('#ffd23f', 0, 0, 0, 0.5, 0.5, 0.14, 10, '#fff0a0');
      b.cyl('#e5b92a', 0, 0.16, 0, 0.5, 0.5, 0.14, 10, '#fff0a0');
      b.cyl('#ffd23f', 0, 0.32, 0, 0.5, 0.5, 0.14, 10, '#fff0a0');
      b.box('#3ac26d', 0, 0.55, 0, 0.9, 0.06, 0.5, 0.3);
    }
  },
  nitro: {
    label: 'NITRO', color: '#b45cff', duration: 3, weight: 16,
    build(b) {
      b.cyl('#b45cff', 0, 0, 0, 0.38, 0.38, 0.9, 8, '#d9b3ff');
      b.cyl('#ffffff', 0, 0.35, 0, 0.4, 0.4, 0.15, 8);
      b.cyl('#b45cff', 0, 0.9, 0, 0.38, 0.12, 0.25, 8);
      b.cyl('#cccccc', 0, 1.15, 0, 0.1, 0.1, 0.18, 6);
    }
  }
};

const PICKUP_RADIUS = 2.2;
const LIFE_MIN = 45;
const LIFE_RANGE = 10;

function boost(p, secs, mul) {
  if (p.boostTimer > 0) {
    p.boostMul = Math.max(p.boostMul, mul);
    p.boostTimer = Math.max(p.boostTimer, secs);
  } else {
    p.applyTurbo(secs, mul);
  }
}

function moneyValue(ctx) {
  const base = 120 + 40 * (ctx.heatLevel || 0) + (ctx.survival || 0) * 0.4;
  return Math.max(50, Math.round((base * (0.8 + Math.random() * 0.6)) / 10) * 10);
}

export class PickupSystem {
  // police: PoliceSystem (para el EMP). economy: Economy.
  constructor({ scene, world, particles, police, economy }) {
    this.scene = scene;
    this.world = world;
    this.particles = particles;
    this.police = police;
    this.economy = economy;
    this.root = new THREE.Group();
    scene.add(this.root);

    this.items = [];
    this.pool = {};
    this.fx = {};
    this.time = 0;
    this.spawnT = 4;
    this.max = 6;
    this._eff = [];
    this._effObj = {};

    this.symMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.beamGeo = new THREE.CylinderGeometry(0.9, 0.9, 7, 12, 1, true).translate(0, 3.5, 0);
    this.ringGeo = new THREE.RingGeometry(0.75, 1, 24).rotateX(-PI / 2);
    this.geo = {};
    this.mats = {};
    for (const t of PICKUP_TYPES) {
      const def = PICKUP_DEFS[t];
      const b = new GeoBuilder();
      def.build(b);
      this.geo[t] = b.geometry();
      this.mats[t] = {
        beam: new THREE.MeshBasicMaterial({
          color: def.color, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending,
          depthWrite: false, side: THREE.DoubleSide, fog: false
        }),
        ring: new THREE.MeshBasicMaterial({
          color: def.color, transparent: true, opacity: 0.55, depthWrite: false,
          side: THREE.DoubleSide, fog: false
        })
      };
      this._effObj[t] = { type: t, label: def.label, color: def.color, remaining: 0, duration: def.duration };
      this.pool[t] = [];
    }
  }

  setQuality(key) {
    this.max = key === 'low' ? 4 : 6;
  }

  // ---------- Objetos en el mundo ----------
  _make(type) {
    const root = new THREE.Group();
    const sym = new THREE.Mesh(this.geo[type], this.symMat);
    sym.position.y = 0.9;
    sym.scale.setScalar(1.15);
    const ring = new THREE.Mesh(this.ringGeo, this.mats[type].ring);
    ring.position.y = 0.08;
    ring.scale.set(1.9, 1, 1.9);
    ring.renderOrder = 4;
    const beam = new THREE.Mesh(this.beamGeo, this.mats[type].beam);
    beam.renderOrder = 4;
    root.add(sym);
    root.add(ring);
    root.add(beam);
    return { type, root, sym, ring, beam, x: 0, z: 0, age: 0, life: 0, phase: 0 };
  }

  spawn(type, x, z) {
    const it = this.pool[type].pop() || this._make(type);
    it.x = x;
    it.z = z;
    it.age = 0;
    it.life = LIFE_MIN + Math.random() * LIFE_RANGE;
    it.phase = Math.random() * PI * 2;
    it.root.position.set(x, 0, z);
    it.root.visible = true;
    this.root.add(it.root);
    this.items.push(it);
    return it;
  }

  _release(index) {
    const it = this.items[index];
    this.root.remove(it.root);
    if (this.pool[it.type].length < 4) this.pool[it.type].push(it);
    this.items.splice(index, 1);
  }

  _pickType(ctx) {
    const p = ctx.player;
    const heat = ctx.heatLevel || 0;
    const w = {};
    let total = 0;
    for (const t of PICKUP_TYPES) {
      let x = PICKUP_DEFS[t].weight;
      if (t === 'repair') x *= p.healthRatio < 0.5 ? 3 : p.healthRatio > 0.9 ? 0.3 : 1;
      if (t === 'emp') x *= heat >= 2 ? 2.5 : heat === 0 ? 0.3 : 1;
      if (t === 'shield' && heat >= 2) x *= 1.5;
      w[t] = x;
      total += x;
    }
    let r = Math.random() * total;
    for (const t of PICKUP_TYPES) {
      r -= w[t];
      if (r < 0) return t;
    }
    return 'money';
  }

  _spawnPoint(p) {
    let ox = p.x;
    let oz = p.z;
    if (p.speed > 6) {
      ox += (p.vx / p.speed) * 55;
      oz += (p.vz / p.speed) * 55;
    }
    const pt = this.world.randomRoadPoint(Math.random, ox, oz, 20, 95);
    if (!pt) return null;
    const d = Math.hypot(pt.x - p.x, pt.z - p.z);
    if (d < 40 || d > 170) return null;
    for (const it of this.items) {
      if (Math.hypot(it.x - pt.x, it.z - pt.z) < 30) return null;
    }
    return pt;
  }

  // ---------- Efectos ----------
  _apply(type, p, ctx) {
    const def = PICKUP_DEFS[type];
    switch (type) {
      case 'turbo':
        boost(p, def.duration, 1.6);
        break;
      case 'shield':
        p.setShield(def.duration);
        break;
      case 'repair':
        p.repair(p.maxHealth * 0.1);
        break;
      case 'emp':
        if (this.police) this.police.emp(p.x, p.z, 55, def.duration);
        break;
      case 'invuln':
        p.setInvulnerable(def.duration);
        break;
      case 'money':
        if (this.economy) this.economy.earn(moneyValue(ctx), 'pickup');
        break;
      case 'nitro':
        p.giveNitro(60);
        boost(p, def.duration, 1.4);
        break;
      default:
        break;
    }
    if (def.duration > 0) this.fx[type] = { t: def.duration, dur: def.duration };
  }

  _tickFx(dt, p, alive) {
    for (const t of Object.keys(this.fx)) {
      const f = this.fx[t];
      if (!alive) { delete this.fx[t]; continue; }
      f.t -= dt;
      if (t === 'repair') p.repair(p.maxHealth * 0.09 * dt);
      if (f.t <= 0) {
        delete this.fx[t];
        bus.emit('pickup:expired', { type: t });
      }
    }
  }

  // Ventajas activas para el HUD: [{type, label, color, remaining, duration}]
  effects() {
    const out = this._eff;
    out.length = 0;
    for (const t of PICKUP_TYPES) {
      const f = this.fx[t];
      if (!f) continue;
      const o = this._effObj[t];
      o.remaining = Math.max(0, f.t);
      o.duration = f.dur;
      out.push(o);
    }
    return out;
  }

  _collect(index, p, ctx) {
    const it = this.items[index];
    const def = PICKUP_DEFS[it.type];
    this._apply(it.type, p, ctx);
    if (this.particles) this.particles.pickupBurst(it.x, 0, it.z, def.color);
    bus.emit('pickup:collected', { type: it.type, x: it.x, z: it.z });
    if (it.type !== 'money') bus.emit('hud:toast', { text: def.label, kind: 'pickup', color: def.color });
    if (this.economy) this.economy.note('pickups');
    this._release(index);
  }

  // ctx: { player, running, survival, heatLevel }
  update(dt, ctx) {
    this.time += dt;
    const p = ctx.player;
    const alive = !!p && !p.destroyed && !!ctx.running;
    this._tickFx(dt, p, alive);

    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.age += dt;
      const rem = it.life - it.age;
      if (rem <= 0 || (p && Math.hypot(it.x - p.x, it.z - p.z) > 260)) {
        this._release(i);
        continue;
      }
      it.sym.position.y = 0.9 + Math.sin(this.time * 3 + it.phase) * 0.22;
      it.sym.rotation.y += dt * 2.2;
      const pulse = 1 + 0.12 * Math.sin(this.time * 5 + it.phase);
      it.ring.scale.set(1.9 * pulse, 1, 1.9 * pulse);
      it.root.visible = rem > 4 || Math.sin(this.time * 20) > 0;

      if (alive) {
        const r = PICKUP_RADIUS + p.dim.wid * 0.6;
        const dx = it.x - p.x;
        const dz = it.z - p.z;
        if (dx * dx + dz * dz < r * r) this._collect(i, p, ctx);
      }
    }

    if (!alive) return;
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.items.length < this.max) {
      this.spawnT = 5 + Math.random() * 3;
      const pt = this._spawnPoint(p);
      if (pt) this.spawn(this._pickType(ctx), pt.x, pt.z);
      else this.spawnT = 1.5;
    }
  }

  clear() {
    for (let i = this.items.length - 1; i >= 0; i--) this._release(i);
    this.fx = {};
    this.spawnT = 4;
  }

  dispose() {
    this.clear();
    this.scene.remove(this.root);
    for (const t of PICKUP_TYPES) {
      if (this.geo[t]) this.geo[t].dispose();
      this.mats[t].beam.dispose();
      this.mats[t].ring.dispose();
    }
    this.symMat.dispose();
    this.beamGeo.dispose();
    this.ringGeo.dispose();
  }
}

// Devuelve una lista de errores (vacía = correcto).
export function selfTestPickups() {
  const errors = [];
  for (const t of PICKUP_TYPES) {
    const def = PICKUP_DEFS[t];
    if (!def) { errors.push('Falta la definición del objeto "' + t + '"'); continue; }
    for (const f of ['label', 'color', 'duration', 'weight', 'build']) {
      if (def[f] === undefined) errors.push('Objeto "' + t + '": falta "' + f + '"');
    }
    if (!(def.weight > 0)) errors.push('Objeto "' + t + '": peso no válido');
    if (!(def.duration >= 0)) errors.push('Objeto "' + t + '": duración no válida');
    if (!SOUNDS['pickup_' + t]) errors.push('Objeto "' + t + '": falta el sonido "pickup_' + t + '"');
    try {
      const b = new GeoBuilder();
      def.build(b);
      if (b.p.length === 0) errors.push('Objeto "' + t + '": geometría vacía');
      for (let i = 0; i < b.p.length; i++) {
        if (!Number.isFinite(b.p[i])) { errors.push('Objeto "' + t + '": geometría con valores no válidos'); break; }
      }
    } catch (e) {
      errors.push('Objeto "' + t + '": ' + e.message);
    }
  }
  return errors;
            }
