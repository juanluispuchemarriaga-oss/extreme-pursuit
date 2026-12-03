import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { bus } from '../core/events.js';
import { generateChunk, validatePlans } from './generator.js';
import { GeoBuilder, PropSystem, PROP_TYPES } from './props.js';
import { ColliderGrid, contactCircle } from './colliders.js';
import { BuildMethods } from './world-build.js';
import { QueryMethods } from './world-query.js';

// Mundo procedural: carga y descarga sectores alrededor del foco, registra colisiones,
// destruye objetos y ofrece consultas a los demás sistemas.
// Las mallas se construyen en world-build.js y las consultas están en world-query.js.

const S = CONFIG.WORLD.CHUNK_SIZE;
const keyOf = (i, j) => i * 100003 + j;

const DAY_WIN = new THREE.Color('#2e3d4f');
const NIGHT_WIN = new THREE.Color('#ffd98a');

export class World {
  constructor(renderer, particles, opts = {}) {
    this.renderer = renderer;
    this.scene = renderer.scene;
    this.particles = particles;
    this.R = 2;
    this.seed = opts.seed || 1;
    this.detail = 1;
    this.night = 0;
    this.chunks = new Map();
    this.grid = new ColliderGrid(16);
    this.props = new PropSystem(this.scene);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.flying = [];
    this.pending = [];
    this.destroyed = new Set();
    this.getVehicles = () => [];
    this._q = [];
    this._q2 = [];
    this._out = { nx: 0, nz: 0, pen: 0, px: 0, pz: 0 };
    this._unloadTimer = 0;

    this.matGround = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.matBuild = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.matWin = new THREE.MeshBasicMaterial({ vertexColors: true, color: DAY_WIN.clone() });
    this.matWin.polygonOffset = true;
    this.matWin.polygonOffsetFactor = -1;
    this.matWin.polygonOffsetUnits = -1;
    this.matWater = new THREE.MeshLambertMaterial({ color: 0x2f7fb8, transparent: true, opacity: 0.9 });
    this.matGlass = new THREE.MeshLambertMaterial({
      color: 0x9fb0c0, transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide
    });

    this.applyQuality(renderer.gfx, renderer.qualityKey);
    this.offQuality = bus.on('quality:changed', ({ key, gfx }) => {
      this.applyQuality(gfx, key);
      this._unloadAll();
    });
  }

  applyQuality(gfx, key) {
    this.detail = key === 'low' ? 0.55 : key === 'medium' ? 0.85 : 1;
    const fog = this.scene.fog;
    if (fog) {
      fog.far = this.R * S - 15;
      fog.near = fog.far * 0.5;
    }
  }

  // ---------- Partida ----------
  newGame(seed) {
    this._unloadAll();
    this.seed = (seed !== undefined ? seed : Math.floor(Math.random() * 2147483647)) >>> 0;
    this.destroyed.clear();
    this.flying.length = 0;
    this.pending.length = 0;
    return this.seed;
  }

  getSpawnPoint() {
    return { x: 0, z: -30, heading: 0 };
  }

  prewarm(x, z) {
    this._chunkTick(x, z, true);
    this.props.flush();
  }

  setNight(n) {
    if (Math.abs(n - this.night) < 0.005) return;
    this.night = n;
    this.matWin.color.copy(DAY_WIN).lerp(NIGHT_WIN, n);
    this.props.setNight(n);
  }

  // ---------- Actualización ----------
  update(dt, focus) {
    this._chunkTick(focus.x, focus.z, false, dt);
    this._updatePending(dt);
    this._updateFlying(dt);
    this.props.flush();
  }

  _chunkTick(x, z, all, dt) {
    const ci = Math.round(x / S);
    const cj = Math.round(z / S);
    const R = this.R;
    const missing = [];
    for (let di = -R; di <= R; di++) {
      for (let dj = -R; dj <= R; dj++) {
        if (!this.chunks.has(keyOf(ci + di, cj + dj))) missing.push({ i: ci + di, j: cj + dj, d: di * di + dj * dj });
      }
    }
    if (missing.length > 0) {
      missing.sort((a, b) => a.d - b.d);
      const t0 = performance.now();
      for (let k = 0; k < missing.length; k++) {
        this._loadChunk(missing[k].i, missing[k].j);
        if (!all && performance.now() - t0 > 5) break;
      }
    }
    this._unloadTimer -= dt || 1;
    if (all || this._unloadTimer <= 0) {
      this._unloadTimer = 0.3;
      for (const ch of Array.from(this.chunks.values())) {
        if (Math.abs(ch.i - ci) > R + 1 || Math.abs(ch.j - cj) > R + 1) this._unloadChunk(ch);
      }
    }
  }

  _unloadAll() {
    for (const ch of Array.from(this.chunks.values())) this._unloadChunk(ch);
    this.props.clear();
    this.grid.clear();
    this.flying.length = 0;
  }

  _loadChunk(i, j) {
    const key = keyOf(i, j);
    if (this.chunks.has(key)) return;
    const plan = generateChunk(this.seed, i, j);
    const ch = { key, i, j, plan, group: new THREE.Group(), geos: [], colliders: [], glows: [] };
    this._buildMeshes(ch);
    this._buildStatics(ch);
    this._buildProps(ch);
    this.root.add(ch.group);
    this.chunks.set(key, ch);
  }

  _unloadChunk(ch) {
    for (const col of ch.colliders) {
      if (!col.dead) this.grid.remove(col);
      if (col.def && !col.dead) this.props.free(col.typeId, col.slot);
      if (col.glow >= 0) this.props.freeGlow(col.glow);
    }
    for (const g of ch.glows) this.props.freeGlow(g);
    this.root.remove(ch.group);
    for (const g of ch.geos) g.dispose();
    this.chunks.delete(ch.key);
  }

  // ---------- Colisiones ----------
  // Llamar después de vehicle.update(dt). Maneja muros, edificios, agua y objetos destruibles.
  collideVehicle(v) {
    const out = this._out;
    const q = this._q;
    for (let pass = 0; pass < 2; pass++) {
      let any = false;
      for (let k = 0; k < v.circles.length; k++) {
        const ci = v.circles[k];
        this.grid.query(ci.x, ci.z, ci.r, q);
        for (let n = 0; n < q.length; n++) {
          const col = q[n];
          if (col.dead) continue;
          if (!contactCircle(ci.x, ci.z, ci.r, col, out)) continue;
          any = true;
          const def = col.def;
          if (def && def.destroyable) {
            const power = v.speed * (0.6 + 0.4 * Math.sqrt(v.stats.mass / 1500));
            if (power >= col.breakSpeed) {
              v.hitSoft(col.mass, out.px, out.pz, out.nx, out.nz);
              this._breakProp(col, v, v.vx, v.vz);
              continue;
            }
          }
          v.bumpStatic(out.nx, out.nz, out.pen, out.px, out.pz, col.hardness);
        }
      }
      if (!any) break;
    }
  }

  _breakProp(col, v, vx, vz) {
    if (col.dead) return;
    col.dead = true;
    this.grid.remove(col);
    this.destroyed.add(col.id);
    const def = col.def;
    const sp = Math.hypot(vx || 0, vz || 0);
    const k = def.mass < 100 ? 1 : 0.5;
    if (col.slot >= 0) {
      this.flying.push({
        id: col.typeId, slot: col.slot,
        x: col.x, y: 0, z: col.z,
        vx: (vx || 0) * 0.9 * k + (Math.random() - 0.5) * 3,
        vy: 4 + sp * 0.25 * k,
        vz: (vz || 0) * 0.9 * k + (Math.random() - 0.5) * 3,
        rx: 0, ry: 0, rz: 0,
        wx: (Math.random() - 0.5) * 12, wy: (Math.random() - 0.5) * 8, wz: (Math.random() - 0.5) * 12,
        scale: col.kind === 0 ? col.r / def.r : col.hx / def.hx,
        life: 1.4
      });
      col.slot = -1;
    }
    if (col.glow >= 0) { this.props.freeGlow(col.glow); col.glow = -1; }
    if (this.particles) {
      this.particles.debris(col.x, 0.3, col.z, def.debris, 5);
      this.particles.dust(col.x, 0, col.z, vx || 0, vz || 0, 2);
    }
    bus.emit('prop:destroyed', {
      type: col.typeId, kind: def.sound, x: col.x, z: col.z,
      reward: def.reward, heat: def.heat, vehicle: v || null, explosive: !!def.explosive, mass: def.mass
    });
    if (def.explosive) {
      this.pending.push({ t: 0.08, x: col.x, z: col.z, opts: { radius: 9, damage: 38, scale: 0.8, source: v || null } });
    }
  }

  _updateFlying(dt) {
    const f = this.flying;
    while (f.length > 40) {
      const e = f.shift();
      this.props.free(e.id, e.slot);
    }
    for (let i = f.length - 1; i >= 0; i--) {
      const e = f[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.props.free(e.id, e.slot);
        f.splice(i, 1);
        continue;
      }
      e.vy -= 20 * dt;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      e.z += e.vz * dt;
      if (e.y <= 0.1 && e.vy < 0) {
        e.y = 0.1;
        e.vy *= -0.35;
        e.vx *= 0.7;
        e.vz *= 0.7;
      }
      e.rx += e.wx * dt; e.ry += e.wy * dt; e.rz += e.wz * dt;
      const s = e.scale * Math.min(1, e.life / 0.3);
      this.props.setTransform(e.id, e.slot, e.x, e.y, e.z, e.rx, e.ry, e.rz, s);
    }
  }

  _updatePending(dt) {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const e = this.pending[i];
      e.t -= dt;
      if (e.t <= 0) {
        this.pending.splice(i, 1);
        this.explode(e.x, e.z, e.opts);
      }
    }
  }

  // Explosión: partículas, daño a vehículos y destrucción de objetos cercanos.
  // opts: { radius, damage, scale, push, source }
  explode(x, z, opts) {
    const o = opts || {};
    const radius = o.radius || 10;
    const damage = o.damage || 50;
    const scale = o.scale || 1;
    if (this.particles) this.particles.explosion(x, 0, z, scale);
    bus.emit('world:explosion', { x, z, radius, damage, scale, source: o.source || null });
    const vs = this.getVehicles();
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i];
      if (v && !v.destroyed) v.blast(x, z, radius, damage, o.push);
    }
    const q = this._q2;
    this.grid.query(x, z, radius, q);
    for (let n = 0; n < q.length; n++) {
      const col = q[n];
      if (col.dead || !col.def || !col.def.destroyable) continue;
      const dx = col.x - x;
      const dz = col.z - z;
      const d = Math.hypot(dx, dz);
      if (d > radius) continue;
      const f = 12 * (1 - d / radius) + 4;
      const inv = d > 0.01 ? 1 / d : 0;
      this._breakProp(col, o.source || null, dx * inv * f, dz * inv * f);
    }
  }

  dispose() {
    this.offQuality();
    this._unloadAll();
    this.props.dispose();
    this.scene.remove(this.root);
    this.matGround.dispose();
    this.matBuild.dispose();
    this.matWin.dispose();
    this.matWater.dispose();
    this.matGlass.dispose();
  }
}

// Añade las construcciones de mallas (world-build.js) y las consultas (world-query.js)
Object.assign(World.prototype, BuildMethods, QueryMethods);

// Autocomprobación para el arranque. Devuelve una lista de errores (vacía = correcto).
export function selfTestWorld() {
  const errors = [];
  for (const seed of [1, 987654, 20260101]) {
    for (const e of validatePlans(seed, PROP_TYPES, 5)) errors.push(e);
  }
  for (const id of Object.keys(PROP_TYPES)) {
    const def = PROP_TYPES[id];
    try {
      const b = new GeoBuilder();
      def.build(b);
      if (b.p.length === 0) errors.push('Objeto "' + id + '": geometría vacía');
      for (let i = 0; i < b.p.length; i++) {
        if (!Number.isFinite(b.p[i])) { errors.push('Objeto "' + id + '": geometría con valores no válidos'); break; }
      }
      if (def.shape === 'circle' && !(def.r > 0)) errors.push('Objeto "' + id + '": radio no válido');
      if (def.shape === 'box' && !(def.hx > 0 && def.hz > 0)) errors.push('Objeto "' + id + '": medidas no válidas');
      if (def.tint && (!def.tints || def.tints.length === 0)) errors.push('Objeto "' + id + '": tint sin colores');
      if (!(def.cap > 0)) errors.push('Objeto "' + id + '": capacidad no válida');
    } catch (e) {
      errors.push('Objeto "' + id + '": ' + e.message);
    }
  }
  return errors;
}
// FIN
