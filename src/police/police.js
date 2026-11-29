import { CONFIG } from '../core/config.js';
import { bus } from '../core/events.js';
import { clamp, angleDiff } from '../core/util.js';
import { buildPoliceModel, POLICE_KINDS, updatePoliceLights } from '../vehicles/models.js';
import { Vehicle, collideVehicles } from '../vehicles/vehicle.js';
import { deriveStats } from '../vehicles/stats.js';
import { forceFor, FORCE_KINDS, levelFor, thresholdFor } from './heat.js';

// Policía terrestre. Cada unidad es un Vehicle normal: la IA solo escribe en vehicle.input.
// Estados: 'chase' (persigue), 'block' (bloqueo de carretera), 'retire' (abandona).
// Roles de persecución: 0 directo, 1 interceptor (apunta por delante), 2 flanqueo.

const S = CONFIG.WORLD.CHUNK_SIZE;
const H = S / 2;
const PI = Math.PI;

// rel: velocidad máxima respecto a la del jugador. min/max en km/h del catálogo.
export const POLICE_PROFILES = {
  patrol:  { rel: 0.78, min: 150, max: 300, acc: 6.5, hand: 6.5, drift: 5.0, dur: 5.5, brk: 6.5, mass: 1500, reward: 150, heat: 10, body: 'sedan',   color: '#f1f3f5' },
  fast:    { rel: 0.97, min: 220, max: 400, acc: 8.5, hand: 7.5, drift: 6.0, dur: 5.0, brk: 7.5, mass: 1500, reward: 250, heat: 14, body: 'coupe',   color: '#0f1623' },
  armored: { rel: 0.72, min: 150, max: 280, acc: 5.0, hand: 4.5, drift: 3.0, dur: 9.5, brk: 6.0, mass: 3400, reward: 400, heat: 20, body: 'suv',     color: '#2d3540' },
  swat:    { rel: 0.82, min: 170, max: 320, acc: 6.5, hand: 5.0, drift: 4.0, dur: 8.0, brk: 6.0, mass: 3000, reward: 350, heat: 18, body: 'van',     color: '#14181f' },
  special: { rel: 1.02, min: 250, max: 430, acc: 9.0, hand: 8.5, drift: 6.5, dur: 7.0, brk: 8.0, mass: 1700, reward: 600, heat: 25, body: 'special', color: '#0a0a0f' }
};

const DEFS = {};
for (const k of FORCE_KINDS) {
  DEFS[k] = { id: 'police_' + k, category: 'police', police: k, body: POLICE_PROFILES[k].body, color: POLICE_PROFILES[k].color };
}

export class PoliceSystem {
  constructor({ renderer, world, particles, skidmarks }) {
    this.renderer = renderer;
    this.world = world;
    this.particles = particles;
    this.skidmarks = skidmarks;
    this.units = [];
    this.pool = {};
    for (const k of FORCE_KINDS) this.pool[k] = [];
    this.time = 0;
    this.nearest = Infinity;
    this.force = forceFor(0, 6);
    this._fl = -1;
    this._fc = -1;
    this.spawnT = 0;
    this.blockT = 15;
    this.trimT = 1;
    this.roleN = 0;
    this._off = bus.on('vehicle:destroyed', (e) => this._onDestroyed(e));
  }

  get count() {
    return this.units.length;
  }

  vehicles() {
    return this.units.map((u) => u.v);
  }

  _find(v) {
    for (const u of this.units) if (u.v === v) return u;
    return null;
  }

  _onDestroyed(e) {
    const u = this._find(e.vehicle);
    if (!u) return;
    const p = POLICE_PROFILES[u.kind];
    bus.emit('police:destroyed', { kind: u.kind, reward: p.reward, heat: p.heat, x: u.v.x, z: u.v.z });
  }

  // ---------- Creación ----------
  _statsFor(kind, player, level) {
    const p = POLICE_PROFILES[kind];
    const pk = player ? (player.stats.maxSpeed * 3.6) / CONFIG.SPEED_SCALE : 200;
    const boost = 1 + Math.min(0.15, 0.025 * Math.max(0, level - 1));
    const vmax = clamp(pk * p.rel * boost, p.min, p.max);
    return deriveStats({
      id: 'police_' + kind, wheels: 4, mass: p.mass, vmax,
      acc: p.acc, hand: p.hand, drift: p.drift, dur: p.dur, brk: p.brk
    }, null);
  }

  _makeUnit(kind, x, z, heading, player, level, state) {
    const stats = this._statsFor(kind, player, level);
    let v = this.pool[kind].pop();
    if (v) {
      v.stats = stats;
      v.maxHealth = stats.maxHealth;
      v.reset(x, z, heading);
    } else {
      v = new Vehicle({
        stats, model: buildPoliceModel(kind), def: DEFS[kind],
        particles: this.particles, skidmarks: this.skidmarks,
        owner: 'police', x, z, heading
      });
    }
    v.policeKind = kind;
    v.attach(this.renderer.scene);
    const u = {
      v, kind, role: 0, state,
      stuckT: 0, reverseT: 0, revSteer: 1,
      probeT: Math.random() * 0.15, avoidSteer: 0, avoidSlow: false,
      wp: null, wpT: 0, blockT: 0, retireT: 0, wreckT: 0,
      side: Math.random() < 0.5 ? -1 : 1
    };
    this.units.push(u);
    return u;
  }

  _release(i) {
    const u = this.units[i];
    u.v.detach();
    if (this.pool[u.kind].length < 8) this.pool[u.kind].push(u.v);
    else u.v.dispose();
    this.units.splice(i, 1);
  }

  _count(state) {
    let n = 0;
    for (const u of this.units) if (u.state === state && !u.v.destroyed) n++;
    return n;
  }

  _countKind(kind) {
    let n = 0;
    for (const u of this.units) if (u.kind === kind && u.state === 'chase' && !u.v.destroyed) n++;
    return n;
  }

  _pickKind(force) {
    let best = null;
    let bestD = 0.001;
    for (const k of FORCE_KINDS) {
      const d = force.mix[k] * force.total - this._countKind(k);
      if (d > bestD) { best = k; bestD = d; }
    }
    return best || 'patrol';
  }

  _spawnPoint(player, ahead) {
    let ox = player.x;
    let oz = player.z;
    let minD = 90;
    let maxD = 135;
    if (ahead && player.speed > 6) {
      ox += (player.vx / player.speed) * 70;
      oz += (player.vz / player.speed) * 70;
      minD = 25;
      maxD = 65;
    }
    const pt = this.world.randomRoadPoint(Math.random, ox, oz, minD, maxD, { faceX: player.x, faceZ: player.z });
    if (!pt) return null;
    if (Math.hypot(pt.x - player.x, pt.z - player.z) < 75) return null;
    for (const u of this.units) if (Math.hypot(u.v.x - pt.x, u.v.z - pt.z) < 7) return null;
    return pt;
  }

  _spawnUnit(player, force, level) {
    const kind = this._pickKind(force);
    const role = level >= 2 ? this.roleN++ % 3 : 0;
    const pt = this._spawnPoint(player, role === 1);
    if (!pt) return false;
    const u = this._makeUnit(kind, pt.x, pt.z, pt.heading, player, level, 'chase');
    u.role = role;
    u.v.vx = Math.sin(pt.heading) * 12;
    u.v.vz = Math.cos(pt.heading) * 12;
    bus.emit('police:spawned', { kind, unit: u });
    return true;
  }

  // ---------- Bloqueos de carretera ----------
  _roadSpot(x, z) {
    const ch = this.world._chunkAt(x, z);
    if (!ch) return null;
    const p = ch.plan;
    if (p.river || p.tunnel) return null;
    const lx = x - p.cx;
    const lz = z - p.cz;
    const sz = lz >= 0 ? 1 : -1;
    const sx = lx >= 0 ? 1 : -1;
    const zV = sz * clamp(Math.abs(lz), p.hwH + 12, 50);
    const xH = sx * clamp(Math.abs(lx), p.hwV + 12, 50);
    const costV = Math.abs(lx) + Math.abs(zV - lz);
    const costH = Math.abs(lz) + Math.abs(xH - lx);
    if (costV <= costH) return { axis: 'v', x: p.cx, z: p.cz + zV, hw: p.hwV };
    return { axis: 'h', x: p.cx + xH, z: p.cz, hw: p.hwH };
  }

  _spawnRoadblock(player, level) {
    const sp = player.speed;
    if (sp < 1) return false;
    const spot = this._roadSpot(player.x + (player.vx / sp) * 125, player.z + (player.vz / sp) * 125);
    if (!spot) return false;
    const dd = Math.hypot(spot.x - player.x, spot.z - player.z);
    if (dd < 70 || dd > 190) return false;
    const n = Math.max(2, Math.floor((2 * spot.hw - 3.6) / 4.9));
    const side = Math.random() < 0.5 ? -1 : 1;
    const heading = spot.axis === 'v' ? PI / 2 : 0;
    let made = 0;
    for (let i = 0; i < n; i++) {
      const lat = -side * (spot.hw - 2.45 - 4.9 * i);
      const x = spot.axis === 'v' ? spot.x + lat : spot.x;
      const z = spot.axis === 'v' ? spot.z : spot.z + lat;
      if (!this.world.isOpen(x, z, 2.4)) continue;
      const kind = level >= 4 && i === 0 ? 'armored' : (i % 2 ? 'fast' : 'patrol');
      this._makeUnit(kind, x, z, heading, player, level, 'block');
      made++;
    }
    return made > 0;
  }

  // ---------- Actualización ----------
  update(dt, player, level) {
    this.time += dt;
    const cap = this.renderer.gfx.maxPolice;
    if (level !== this._fl || cap !== this._fc) {
      this._fl = level;
      this._fc = cap;
      this.force = forceFor(level, cap);
    }
    const force = this.force;
    const active = level > 0 && !!player && !player.destroyed;

    if (active) {
      this.spawnT -= dt;
      if (this._count('chase') < force.total && this.spawnT <= 0) {
        this.spawnT = Math.max(0.35, 1.3 - level * 0.12);
        this._spawnUnit(player, force, level);
      }
      this.blockT -= dt;
      if (force.roadblocks && this.blockT <= 0 && !this._hasBlock() && player.speed > 12) {
        const ok = this._spawnRoadblock(player, level);
        this.blockT = ok ? Math.max(18, 40 - level * 3) + Math.random() * 10 : 3;
      }
      this.trimT -= dt;
      if (this.trimT <= 0) {
        this.trimT = 1.2;
        if (this._count('chase') > force.total) this._retireFarthest(player);
      }
    } else {
      for (const u of this.units) if (u.state === 'chase') this._retire(u);
    }

    let nearest = Infinity;
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      const v = u.v;
      if (v.destroyed) {
        u.wreckT += dt;
        if (u.wreckT > 6) { this._release(i); continue; }
      } else {
        this._think(u, dt, player, level);
      }
      v.setSurface(this.world.surfaceAt(v.x, v.z));
      v.update(dt);
      this.world.collideVehicle(v);
      if (!v.destroyed) updatePoliceLights(v.model, this.time);

      const d = player ? Math.hypot(v.x - player.x, v.z - player.z) : 0;
      if (u.state === 'chase' && !v.destroyed && d < nearest) nearest = d;
      if (u.state === 'chase' && d > 200) { this._release(i); continue; }
      if (u.state === 'retire' && ((u.retireT > 20 && d > 70) || d > 95 || u.retireT > 40)) { this._release(i); continue; }
    }
    this.nearest = nearest;

    // Colisiones entre vehículos
    for (let i = 0; i < this.units.length; i++) {
      for (let j = i + 1; j < this.units.length; j++) collideVehicles(this.units[i].v, this.units[j].v);
    }
    if (player) for (const u of this.units) collideVehicles(player, u.v);
  }

  _hasBlock() {
    for (const u of this.units) if (u.state === 'block') return true;
    return false;
  }

  _retire(u) {
    if (u.state === 'chase') { u.state = 'retire'; u.retireT = 0; }
  }

  _retireFarthest(player) {
    let best = null;
    let bd = -1;
    for (const u of this.units) {
      if (u.state !== 'chase' || u.v.destroyed) continue;
      const d = Math.hypot(u.v.x - player.x, u.v.z - player.z);
      if (d > bd) { bd = d; best = u; }
    }
    if (best) this._retire(best);
  }

  // ---------- IA ----------
  _think(u, dt, player, level) {
    const v = u.v;
    const inp = v.input;
    const dx = player.x - v.x;
    const dz = player.z - v.z;
    const dist = Math.hypot(dx, dz);

    if (u.state === 'block') {
      inp.throttle = 0; inp.brake = 0; inp.steer = 0; inp.nitro = false;
      u.blockT += dt;
      let go = u.blockT > 30 || v.healthRatio < 0.9;
      if (!go && player.speed > 3) {
        const pr = (dx * player.vx + dz * player.vz) / player.speed;
        if (pr > 14) go = true;
      }
      if (go) {
        if (level > 0) { u.state = 'chase'; u.role = 0; } else { u.state = 'retire'; u.retireT = 0; }
      }
      return;
    }

    if (u.state === 'retire') {
      u.retireT += dt;
      inp.throttle = 0.45; inp.brake = 0; inp.steer = 0; inp.nitro = false;
      return;
    }

    // Marcha atrás tras un atasco
    if (u.reverseT > 0) {
      u.reverseT -= dt;
      inp.throttle = 0; inp.brake = 1; inp.steer = u.revSteer; inp.nitro = false;
      return;
    }
    if (v.speed < 2.2 && v.disabled <= 0 && dist > 8) u.stuckT += dt;
    else u.stuckT = Math.max(0, u.stuckT - 2 * dt);
    if (u.stuckT > 1.1) {
      u.stuckT = 0;
      u.reverseT = 1.0 + Math.random() * 0.6;
      u.revSteer = Math.random() < 0.5 ? -1 : 1;
      u.wp = null;
      return;
    }

    // Objetivo según el rol
    let tx = player.x;
    let tz = player.z;
    const psp = player.speed;
    if (dist > 16 && psp > 3) {
      if (u.role === 1) {
        const t = clamp(dist / Math.max(18, v.speed + 6), 0, 2.4);
        tx += player.vx * t;
        tz += player.vz * t;
      } else if (u.role === 2) {
        const k = clamp(dist / 45, 0.3, 1) * 11 * u.side;
        tx += (-player.vz / psp) * k;
        tz += (player.vx / psp) * k;
      }
    }

    u.probeT -= dt;
    if (u.probeT <= 0) {
      u.probeT = 0.16 + Math.random() * 0.06;
      this._probe(u, tx, tz, dist);
    }
    const gx = u.wp ? u.wp.x : tx;
    const gz = u.wp ? u.wp.z : tz;

    const aim = Math.atan2(gx - v.x, gz - v.z);
    const e = angleDiff(v.heading, aim);
    let steer = -clamp(e * 2.1, -1, 1);
    if (u.avoidSteer !== 0) steer = clamp(u.avoidSteer + steer * 0.2, -1, 1);

    const ae = Math.abs(e);
    let thr = 1;
    let brk = 0;
    if (ae > 1.15 && v.speed > 14) { thr = 0; brk = clamp((v.speed - 14) / 24, 0.2, 0.8); }
    else if (ae > 0.6 && v.speed > 26) thr = 0.55;
    if (u.avoidSlow && v.speed > 10) { thr = 0; brk = Math.max(brk, 0.5); }

    inp.throttle = thr;
    inp.brake = brk;
    inp.steer = steer;
    inp.nitro = false;

    // Si se queda atrás, acelera un poco más
    const c = clamp((dist - 45) / 90, 0, 1);
    if (c > 0.04) v.applyTurbo(0.12, 1 + 0.22 * c);
  }

  _probe(u, tx, tz, dist) {
    const v = u.v;
    const w = this.world;

    // Ruta intermedia por carretera si el camino directo está bloqueado
    if (u.wp) {
      u.wpT -= 0.18;
      if (u.wpT <= 0 || Math.hypot(u.wp.x - v.x, u.wp.z - v.z) < 9) u.wp = null;
    }
    if (!u.wp) {
      const lim = Math.min(dist, 60);
      if (lim > 10) {
        const d = w.probe(v.x, v.z, tx - v.x, tz - v.z, lim, 1.6);
        if (d < lim - 3) {
          u.wp = this._waypoint(v, tx, tz);
          u.wpT = 2.4;
        }
      }
    }

    // Esquivar lo que hay justo delante
    const look = clamp(v.speed * 0.8, 10, 34);
    const h = v.heading;
    const d0 = w.probe(v.x, v.z, Math.sin(h), Math.cos(h), look, 1.4);
    if (d0 === Infinity) {
      u.avoidSteer = 0;
      u.avoidSlow = false;
    } else {
      const a = 0.75;
      const dl = w.probe(v.x, v.z, Math.sin(h + a), Math.cos(h + a), look, 1.4);
      const dr = w.probe(v.x, v.z, Math.sin(h - a), Math.cos(h - a), look, 1.4);
      u.avoidSteer = (dl > dr ? -1 : 1) * clamp(1 - d0 / look, 0.4, 1);
      u.avoidSlow = d0 < look * 0.45;
    }
  }

  // Las carreteras están en las líneas x = i*S y z = j*S.
  _waypoint(v, tx, tz) {
    const ux = Math.round(v.x / S) * S;
    const uz = Math.round(v.z / S) * S;
    const dxr = Math.abs(v.x - ux);
    const dzr = Math.abs(v.z - uz);
    const viaV = { x: ux, z: clamp(Math.round(tz / S) * S, v.z - 48, v.z + 48) };
    const viaH = { x: clamp(Math.round(tx / S) * S, v.x - 48, v.x + 48), z: uz };
    if (dxr < 6 && dzr >= 6) return viaV;
    if (dzr < 6 && dxr >= 6) return viaH;
    if (dxr < 6 && dzr < 6) return Math.abs(tz - v.z) > Math.abs(tx - v.x) ? viaV : viaH;
    return dxr < dzr ? viaV : viaH;
  }

  // ---------- Ventajas y utilidades ----------
  // EMP: desactiva las unidades cercanas durante "seconds". Devuelve cuántas afectó.
  emp(x, z, radius = 40, seconds = 5) {
    let n = 0;
    for (const u of this.units) {
      const v = u.v;
      if (v.destroyed) continue;
      if (Math.hypot(v.x - x, v.z - z) <= radius) { v.disable(seconds); n++; }
    }
    if (this.particles) this.particles.empWave(x, 0, z);
    bus.emit('emp:fired', { x, z, radius, affected: n });
    return n;
  }

  clear() {
    for (let i = this.units.length - 1; i >= 0; i--) this._release(i);
    this.nearest = Infinity;
    this.spawnT = 0;
    this.blockT = 15;
    this.trimT = 1;
    this.roleN = 0;
  }

  dispose() {
    this._off();
    this.clear();
    for (const k of FORCE_KINDS) {
      for (const v of this.pool[k]) v.dispose();
      this.pool[k].length = 0;
    }
  }
}

// Autocomprobación para el arranque. Devuelve una lista de errores (vacía = correcto).
export function selfTestPolice() {
  const errors = [];
  if (POLICE_KINDS.join() !== FORCE_KINDS.join()) {
    errors.push('Los tipos de policía de models.js (' + POLICE_KINDS.join() + ') no coinciden con heat.js (' + FORCE_KINDS.join() + ')');
  }
  for (const k of FORCE_KINDS) {
    const p = POLICE_PROFILES[k];
    if (!p) { errors.push('Falta el perfil de policía "' + k + '"'); continue; }
    for (const f of ['rel', 'min', 'max', 'acc', 'hand', 'drift', 'dur', 'brk', 'mass', 'reward', 'heat', 'body', 'color']) {
      if (p[f] === undefined) errors.push('Perfil "' + k + '": falta "' + f + '"');
    }
    const st = deriveStats({
      id: 't', wheels: 4, mass: p.mass, vmax: p.min, acc: p.acc, hand: p.hand, drift: p.drift, dur: p.dur, brk: p.brk
    }, null);
    for (const key of ['maxSpeed', 'accel', 'brake', 'turnRate', 'maxHealth']) {
      if (!Number.isFinite(st[key])) errors.push('Perfil "' + k + '": estadística "' + key + '" no válida');
    }
  }
  for (let lv = 0; lv <= 14; lv++) {
    if (levelFor(thresholdFor(lv)) !== lv) errors.push('Nivel ' + lv + ': umbral y cálculo de nivel no coinciden');
    const f = forceFor(lv, 14);
    if (f.total > 14) errors.push('Nivel ' + lv + ': supera el límite de unidades');
    if (lv > 0) {
      let sum = 0;
      for (const k of FORCE_KINDS) sum += f.mix[k];
      if (Math.abs(sum - 1) > 1e-6) errors.push('Nivel ' + lv + ': la mezcla no suma 1');
    }
  }
  return errors;
  }
