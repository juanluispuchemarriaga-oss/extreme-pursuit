import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { bus } from '../core/events.js';
import { clamp, mulberry32 } from '../core/util.js';
import { generateChunk, biomeAtChunk, validatePlans, hrand } from './generator.js';
import { BIOMES } from './biomes.js';
import { GeoBuilder, PropSystem, PROP_TYPES } from './props.js';
import { ColliderGrid, makeBox, makeCircle, contactCircle } from './colliders.js';

// Mundo procedural: carga y descarga sectores alrededor del foco, construye sus mallas,
// registra colisiones, destruye objetos y ofrece consultas a los demás sistemas.

const S = CONFIG.WORLD.CHUNK_SIZE;
const H = S / 2;
const PI = Math.PI;
const keyOf = (i, j) => i * 100003 + j;

const ROAD_COLOR = { asphalt: '#3d4047', dirt: '#a8895e' };
const DAY_WIN = new THREE.Color('#2e3d4f');
const NIGHT_WIN = new THREE.Color('#ffd98a');
const _mixA = new THREE.Color();
const _mixB = new THREE.Color();

function mixColor(a, b, t) {
  _mixA.set(a);
  _mixB.set(b);
  return _mixA.clone().lerp(_mixB, t);
}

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

  // ---------- Construcción de sectores ----------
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

  _fillGround(b, p, x0, x1, z0, z1) {
    const nx = Math.max(1, Math.round((x1 - x0) / 30));
    const nz = Math.max(1, Math.round((z1 - z0) / 30));
    const dx = (x1 - x0) / nx;
    const dz = (z1 - z0) / nz;
    for (let a = 0; a < nx; a++) {
      for (let c = 0; c < nz; c++) {
        const r = hrand(p.seed, p.i * 97 + a + Math.round(x0), p.j * 89 + c + Math.round(z0), 5);
        b.flat(mixColor(p.ground.color, p.ground.alt, r), x0 + a * dx, x0 + (a + 1) * dx, z0 + c * dz, z0 + (c + 1) * dz, 0);
      }
    }
  }

  // Líneas de una carretera. lat = eje transversal, lon = eje de marcha.
  _roadLines(b, axis, hw, ho, highway, surf) {
    if (surf !== 'asphalt') return;
    const Y = 0.035;
    const rect = (lat0, lat1, lon0, lon1) => {
      if (axis === 'v') b.flat('#dcdcdc', lat0, lat1, lon0, lon1, Y);
      else b.flat('#dcdcdc', lon0, lon1, lat0, lat1, Y);
    };
    const rectC = (col, lat0, lat1, lon0, lon1) => {
      if (axis === 'v') b.flat(col, lat0, lat1, lon0, lon1, Y);
      else b.flat(col, lon0, lon1, lat0, lat1, Y);
    };
    for (const sg of [-1, 1]) {
      const a = sg > 0 ? ho : -H;
      const z = sg > 0 ? H : -ho;
      // Bordes
      rect(-hw + 0.3, -hw + 0.5, a, z);
      rect(hw - 0.5, hw - 0.3, a, z);
      if (highway) {
        rectC('#e0b400', -0.35, -0.2, a, z);
        rectC('#e0b400', 0.2, 0.35, a, z);
        for (let t = ho + 2; t + 3 <= H - 1; t += 8) {
          const l0 = sg > 0 ? t : -(t + 3);
          const l1 = sg > 0 ? t + 3 : -t;
          rect(-hw / 2 - 0.1, -hw / 2 + 0.1, l0, l1);
          rect(hw / 2 - 0.1, hw / 2 + 0.1, l0, l1);
        }
      } else {
        for (let t = ho + 2; t + 3 <= H - 1; t += 8) {
          const l0 = sg > 0 ? t : -(t + 3);
          const l1 = sg > 0 ? t + 3 : -t;
          rectC('#e0b400', -0.12, 0.12, l0, l1);
        }
        // Paso de cebra
        const c0 = ho + 1.2;
        for (let k = -hw + 1.2; k < hw - 1; k += 1.3) {
          const l0 = sg > 0 ? c0 : -(c0 + 2.4);
          const l1 = sg > 0 ? c0 + 2.4 : -c0;
          rect(k, k + 0.6, l0, l1);
        }
      }
    }
  }

  _windows(gW, p, b) {
    const y0 = b.y0 || 0;
    const e = 0.03;
    const hw = b.w / 2 - 1;
    const hd = b.d / 2 - 1;
    if (hw <= 0 || hd <= 0) return;
    let k = 0;
    for (let y = y0 + 1.1; y + 1.5 <= y0 + b.h - 0.6; y += 3.1, k++) {
      const y1 = y + 1.5;
      const L = (s) => {
        const v = 0.3 + 0.7 * hrand(p.seed, Math.round(b.x * 7) + k * 13 + p.i * 31, Math.round(b.z * 7) + s + p.j * 17, 9 + s);
        return new THREE.Color(v, v, v);
      };
      gW.vquad(L(0), b.x - hw, b.z + b.d / 2 + e, b.x + hw, b.z + b.d / 2 + e, y, y1);
      gW.vquad(L(1), b.x + b.w / 2 + e, b.z + hd, b.x + b.w / 2 + e, b.z - hd, y, y1);
      gW.vquad(L(2), b.x + hw, b.z - b.d / 2 - e, b.x - hw, b.z - b.d / 2 - e, y, y1);
      gW.vquad(L(3), b.x - b.w / 2 - e, b.z - hd, b.x - b.w / 2 - e, b.z + hd, y, y1);
    }
  }

  _buildMeshes(ch) {
    const p = ch.plan;
    const gG = new GeoBuilder();
    const gB = new GeoBuilder();
    const gW = new GeoBuilder();
    const gA = new GeoBuilder();
    const gL = new GeoBuilder();
    for (const g of [gG, gB, gW, gA, gL]) g.setOffset(p.cx, p.cz);
    const { hwV, hwH, river, tunnel } = p;

    // Suelo (con hueco para el río)
    if (river) {
      this._fillGround(gG, p, -H, H, -H, river.z0);
      this._fillGround(gG, p, -H, H, river.z1, H);
      gA.flat('#2f7fb8', -H, H, river.z0, river.z1, -0.3);
      gG.vquad('#5e5040', H, river.z1, -H, river.z1, -0.3, 0);
    } else {
      this._fillGround(gG, p, -H, H, -H, H);
    }

    for (const pad of p.pads) {
      gG.flat(pad.color, pad.x - pad.w / 2, pad.x + pad.w / 2, pad.z - pad.d / 2, pad.z + pad.d / 2, 0.012);
    }

    // Carreteras (la horizontal completa; la vertical en dos tramos para no solapar)
    gG.flat(ROAD_COLOR[p.surfH], -H, H, -hwH, hwH, 0.02);
    gG.flat(ROAD_COLOR[p.surfV], -hwV, hwV, -H, -hwH, 0.02);
    gG.flat(ROAD_COLOR[p.surfV], -hwV, hwV, hwH, H, 0.02);
    this._roadLines(gG, 'v', hwV, hwH, p.highV, p.surfV);
    this._roadLines(gG, 'h', hwH, hwV, p.highH, p.surfH);
    for (const m of p.marks) {
      gG.flat(m.color, m.x - m.w / 2, m.x + m.w / 2, m.z - m.d / 2, m.z + m.d / 2, 0.03);
    }

    // Puente
    if (river) {
      const zc = (river.z0 + river.z1) / 2;
      const len = river.z1 - river.z0;
      gB.box('#8d9299', 0, -0.6, zc, 2 * hwV + 0.8, 0.6, len);
      for (const sx of [-1, 1]) {
        gB.box('#cfd3d8', sx * (hwV + 0.25), 0, zc, 0.5, 0.9, len + 4);
        gB.box('#aeb3b9', sx * (hwV + 0.25), 0.9, zc, 0.62, 0.12, len + 4);
      }
    }

    // Túnel
    if (tunnel) {
      const zc = (tunnel.z0 + tunnel.z1) / 2;
      const len = tunnel.z1 - tunnel.z0;
      for (const sx of [-1, 1]) gB.box('#8e949b', sx * (hwV + 0.6), 0, zc, 1.2, 6.5, len);
      gL.flat('#9fb0c0', -(hwV + 1.2), hwV + 1.2, tunnel.z0, tunnel.z1, 6.5);
      gB.box('#767c84', 0, 5.2, tunnel.z0, 2 * (hwV + 1.2), 1.3, 1.0);
      gB.box('#767c84', 0, 5.2, tunnel.z1, 2 * (hwV + 1.2), 1.3, 1.0);
      for (let z = tunnel.z0 + 6; z < tunnel.z1 - 2; z += 12) {
        const g = this.props.allocGlow(p.cx, p.cz + z, 5);
        if (g >= 0) ch.glows.push(g);
      }
    }

    // Edificios
    for (const b of p.buildings) {
      const y0 = b.y0 || 0;
      gB.box(b.color, b.x, y0, b.z, b.w, b.h, b.d);
      if (b.roof === 'gable') {
        gB.gable(b.roofColor, b.x, y0 + b.h, b.z, b.w + 0.6, b.d + 0.6, Math.min(b.w, b.d) * 0.32, b.w >= b.d);
      } else {
        gB.box(b.roofColor, b.x, y0 + b.h, b.z, b.w + 0.4, 0.25, b.d + 0.4);
      }
      if (b.windows) this._windows(gW, p, b);
    }

    const add = (g, mat, cast, recv) => {
      const geo = g.geometry();
      if (!geo) return;
      const m = new THREE.Mesh(geo, mat);
      m.matrixAutoUpdate = false;
      m.castShadow = cast;
      m.receiveShadow = recv;
      ch.group.add(m);
      ch.geos.push(geo);
    };
    add(gG, this.matGround, false, true);
    add(gB, this.matBuild, true, true);
    add(gW, this.matWin, false, false);
    add(gA, this.matWater, false, false);
    add(gL, this.matGlass, false, false);
  }

  _addCollider(ch, col) {
    col.chunk = ch.key;
    this.grid.add(col);
    ch.colliders.push(col);
  }

  _buildStatics(ch) {
    const p = ch.plan;
    for (const b of p.buildings) {
      if ((b.y0 || 0) !== 0) continue;
      this._addCollider(ch, makeBox(p.cx + b.x, p.cz + b.z, b.w / 2, b.d / 2, 0, { hardness: 1.1 }));
    }
    if (p.tunnel) {
      const zc = p.cz + (p.tunnel.z0 + p.tunnel.z1) / 2;
      const hz = (p.tunnel.z1 - p.tunnel.z0) / 2;
      for (const sx of [-1, 1]) {
        this._addCollider(ch, makeBox(p.cx + sx * (p.hwV + 0.6), zc, 0.6, hz, 0, { hardness: 1.0 }));
      }
    }
    if (p.river) {
      const zc = p.cz + (p.river.z0 + p.river.z1) / 2;
      const hz = (p.river.z1 - p.river.z0) / 2;
      const inner = p.hwV + 0.5;
      const wHalf = (H - inner) / 2;
      for (const sx of [-1, 1]) {
        this._addCollider(ch, makeBox(p.cx + sx * (inner + wHalf), zc, wHalf, hz, 0, { hardness: 0.6 }));
        this._addCollider(ch, makeBox(p.cx + sx * (p.hwV + 0.25), zc, 0.25, hz + 2, 0, { hardness: 0.8 }));
      }
    }
  }

  _buildProps(ch) {
    const p = ch.plan;
    for (let idx = 0; idx < p.props.length; idx++) {
      const pr = p.props[idx];
      if (!pr.road && pr.q > this.detail) continue;
      const id = ch.key + ':' + idx;
      if (this.destroyed.has(id)) continue;
      const def = PROP_TYPES[pr.type];
      if (!def) continue;
      const wx = p.cx + pr.x;
      const wz = p.cz + pr.z;
      const slot = this.props.alloc(pr.type, wx, wz, pr.rot, pr.scale, pr.color);
      if (slot < 0) continue;
      const extra = {
        def, typeId: pr.type, slot, id, hardness: def.hardness, mass: def.mass,
        breakSpeed: def.breakSpeed
      };
      const col = def.shape === 'circle'
        ? makeCircle(wx, wz, def.r * pr.scale, extra)
        : makeBox(wx, wz, def.hx * pr.scale, def.hz * pr.scale, pr.rot, extra);
      if (def.glow) col.glow = this.props.allocGlow(wx, wz, def.glow);
      this._addCollider(ch, col);
    }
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

  // ---------- Consultas ----------
  _chunkAt(x, z) {
    return this.chunks.get(keyOf(Math.round(x / S), Math.round(z / S))) || null;
  }

  chunkLoaded(x, z) {
    return !!this._chunkAt(x, z);
  }

  surfaceAt(x, z) {
    const ch = this._chunkAt(x, z);
    if (!ch) return 'asphalt';
    const p = ch.plan;
    const lx = x - p.cx;
    const lz = z - p.cz;
    if (Math.abs(lz) < p.hwH) return p.surfH;
    if (Math.abs(lx) < p.hwV) return p.surfV;
    for (let i = 0; i < p.pads.length; i++) {
      const pd = p.pads[i];
      if (Math.abs(lx - pd.x) < pd.w / 2 && Math.abs(lz - pd.z) < pd.d / 2) return pd.surface;
    }
    return p.ground.surface;
  }

  pointOnRoad(x, z) {
    const ch = this._chunkAt(x, z);
    if (!ch) return false;
    const p = ch.plan;
    return Math.abs(x - p.cx) < p.hwV || Math.abs(z - p.cz) < p.hwH;
  }

  getBiomeLabel(x, z) {
    const id = biomeAtChunk(this.seed, Math.round(x / S), Math.round(z / S));
    return BIOMES[id].label;
  }

  isOpen(x, z, r) {
    const q = this._q2;
    const out = this._out;
    this.grid.query(x, z, r + 1, q);
    for (let i = 0; i < q.length; i++) {
      if (contactCircle(x, z, r, q[i], out)) return false;
    }
    return true;
  }

  // Distancia al primer obstáculo sólido en la dirección (dx, dz), o Infinity.
  probe(x, z, dx, dz, dist, r) {
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    for (let t = 2; t <= dist; t += 2) {
      if (!this.isOpen(x + ux * t, z + uz * t, r)) return t;
    }
    return Infinity;
  }

  // Punto sobre una carretera a una distancia [minD, maxD] de (ox, oz).
  // opts: { faceX, faceZ } orienta el vehículo hacia ese punto. Devuelve {x, z, heading} o null.
  randomRoadPoint(rng, ox, o
