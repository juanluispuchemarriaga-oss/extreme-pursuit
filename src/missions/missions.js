import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { clamp } from '../core/util.js';

// Sistema de misiones. Una misión activa a la vez, que empieza sola durante la partida.
// Campaña: 12 misiones en orden (cada una una sola vez, se guardan en Storage.missions.completed).
// Aleatorias: 9 tipos, con dificultad según el tiempo de supervivencia.
//
// Tipos: deliver, timed, escape, speed, destroy, police, clean, heatHold, arrive.
// Solo se ofrece una misión si es posible completarla (búsqueda activa, salud suficiente...).

const PI = Math.PI;
const S = CONFIG.WORLD.CHUNK_SIZE;
const ARRIVE_R = 9;

export const TITLES = {
  deliver: 'TRANSPORTE',
  timed: 'ENTREGA URGENTE',
  escape: 'ESCAPE',
  speed: 'VELOCIDAD',
  destroy: 'DESTRUCCIÓN',
  police: 'CAZA',
  clean: 'CONDUCCIÓN LIMPIA',
  heatHold: 'BAJO PRESIÓN',
  arrive: 'LLEGADA SEGURA'
};

export const BASE_REWARD = {
  deliver: 400, timed: 700, escape: 600, speed: 450, destroy: 500,
  police: 800, clean: 600, heatHold: 900, arrive: 700
};

export const RANDOM_WEIGHTS = [
  { type: 'deliver', w: 3 },
  { type: 'timed', w: 2 },
  { type: 'escape', w: 2 },
  { type: 'speed', w: 2 },
  { type: 'destroy', w: 3 },
  { type: 'police', w: 2 },
  { type: 'clean', w: 2 },
  { type: 'heatHold', w: 1.5 },
  { type: 'arrive', w: 1.5 }
];

export const CAMPAIGN = [
  { id: 'c01', type: 'deliver', minT: 25, reward: 450 },
  { id: 'c02', type: 'destroy', minT: 20, reward: 500, n: 8 },
  { id: 'c03', type: 'speed', minT: 20, reward: 600 },
  { id: 'c04', type: 'clean', minT: 30, reward: 750, dist: 500 },
  { id: 'c05', type: 'timed', minT: 30, reward: 1100 },
  { id: 'c06', type: 'police', minT: 40, reward: 1300, n: 2, needHeat: 2 },
  { id: 'c07', type: 'escape', minT: 60, reward: 1500, secs: 30 },
  { id: 'c08', type: 'arrive', minT: 40, reward: 1500 },
  { id: 'c09', type: 'heatHold', minT: 80, reward: 2200, level: 3 },
  { id: 'c10', type: 'clean', minT: 60, reward: 2600, dist: 1200 },
  { id: 'c11', type: 'timed', minT: 90, reward: 3200, far: true },
  { id: 'c12', type: 'police', minT: 120, reward: 3800, n: 5, needHeat: 3 }
];

const manhattan = (ax, az, bx, bz) => Math.abs(ax - bx) + Math.abs(az - bz);

// ---------- Marcador 3D (haz de luz + anillo) ----------
class Marker {
  constructor(scene, color, withBox) {
    this.root = new THREE.Group();
    this.beamMat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, fog: false
    });
    this.ringMat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide, fog: false
    });
    this.beamGeo = new THREE.CylinderGeometry(4.5, 4.5, 70, 16, 1, true).translate(0, 35, 0);
    this.ringGeo = new THREE.RingGeometry(0.8, 1, 32).rotateX(-PI / 2);
    this.beam = new THREE.Mesh(this.beamGeo, this.beamMat);
    this.beam.renderOrder = 4;
    this.ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    this.ring.position.y = 0.1;
    this.ring.scale.set(9, 1, 9);
    this.ring.renderOrder = 4;
    this.root.add(this.beam);
    this.root.add(this.ring);
    this.box = null;
    if (withBox) {
      this.boxGeo = new THREE.BoxGeometry(1.6, 1.6, 1.6);
      this.boxMat = new THREE.MeshLambertMaterial({ color: 0xb98a4e });
      this.box = new THREE.Mesh(this.boxGeo, this.boxMat);
      this.box.position.y = 2.2;
      this.root.add(this.box);
    }
    this.root.visible = false;
    scene.add(this.root);
    this.scene = scene;
  }

  show(x, z) {
    this.root.position.set(x, 0, z);
    this.root.visible = true;
  }

  hide() {
    this.root.visible = false;
  }

  update(t) {
    if (!this.root.visible) return;
    const k = 1 + 0.08 * Math.sin(t * 5);
    this.ring.scale.set(9 * k, 1, 9 * k);
    this.beamMat.opacity = 0.2 + 0.1 * Math.sin(t * 4);
    if (this.box) {
      this.box.rotation.y = t * 1.5;
      this.box.position.y = 2.2 + Math.sin(t * 3) * 0.35;
    }
  }

  dispose() {
    this.scene.remove(this.root);
    this.beamMat.dispose();
    this.ringMat.dispose();
    this.beamGeo.dispose();
    this.ringGeo.dispose();
    if (this.box) {
      this.boxGeo.dispose();
      this.boxMat.dispose();
    }
  }
}

export class MissionSystem {
  // economy: Economy
  constructor({ scene, world, economy }) {
    this.scene = scene;
    this.world = world;
    this.economy = economy;
    this.current = null;
    this.player = null;
    this.seq = 0;
    this.idleT = 12;
    this.lastCampaign = false;
    this.time = 0;
    this.markers = {
      pickup: new Marker(scene, 0xffd23f, true),
      dropoff: new Marker(scene, 0x4cd964, false)
    };
    this._offs = [
      bus.on('prop:destroyed', (e) => {
        const m = this.current;
        if (m && m.type === 'destroy' && this.player && e.vehicle === this.player) m.data.c++;
      }),
      bus.on('police:destroyed', () => {
        const m = this.current;
        if (m && m.type === 'police') m.data.c++;
      }),
      bus.on('vehicle:collision', (e) => {
        const m = this.current;
        if (!m || m.type !== 'clean' || !this.player || e.vehicle !== this.player) return;
        if (e.impact >= 6 && m.data.d > 20) {
          m.data.d = 0;
          bus.emit('hud:toast', { text: '¡Choque! Distancia reiniciada', kind: 'danger' });
        }
      })
    ];
  }

  // Nueva partida.
  start() {
    this.clear();
    this.idleT = 12;
    this.lastCampaign = false;
  }

  clear() {
    this.current = null;
    this.markers.pickup.hide();
    this.markers.dropoff.hide();
  }

  // ---------- Selección ----------
  _eligible(type, ctx, o) {
    const p = ctx.player;
    const L = ctx.heatLevel || 0;
    switch (type) {
      case 'escape': return L >= 1;
      case 'police': return L >= ((o && o.needHeat) || 2);
      case 'arrive': return p.healthRatio >= 0.75;
      default: return true;
    }
  }

  _offer(ctx) {
    const done = Storage.get().missions.completed;
    const next = CAMPAIGN.find((c) => done.indexOf(c.id) < 0);
    let spec = null;
    if (next && !this.lastCampaign && ctx.survival >= next.minT && this._eligible(next.type, ctx, next)) {
      spec = { type: next.type, camp: next };
    }
    if (!spec) {
      const ok = RANDOM_WEIGHTS.filter((w) => this._eligible(w.type, ctx, null));
      let total = 0;
      for (const w of ok) total += w.w;
      if (total > 0) {
        let r = Math.random() * total;
        let pick = ok[0];
        for (const w of ok) {
          r -= w.w;
          if (r < 0) { pick = w; break; }
        }
        spec = { type: pick.type, camp: null };
      }
    }
    if (!spec) { this.idleT = 8; return; }
    const m = this._create(spec.type, ctx, spec.camp);
    if (!m) { this.idleT = 8; return; }
    this.current = m;
    this.lastCampaign = !!spec.camp;
    this._markers(m);
    bus.emit('mission:started', { mission: m });
  }

  // ---------- Creación ----------
  _create(type, ctx, camp) {
    const p = ctx.player;
    const rng = Math.random;
    const diff = camp ? 1 : clamp(1 + (ctx.survival || 0) / 240, 1, 4);
    const reward = camp ? camp.reward : Math.round((BASE_REWARD[type] * diff) / 10) * 10;
    const m = {
      id: camp ? camp.id : 'r' + (++this.seq),
      campaign: !!camp,
      type, title: TITLES[type], reward,
      desc: '', text: '', progress: 0,
      timeLimit: null, timeLeft: null, elapsed: 0, _lastTick: -1,
      objective: null, phase: 0, data: {}
    };
    const o = camp || {};
    const w = this.world;

    switch (type) {
      case 'deliver':
      case 'timed': {
        const far = !!o.far;
        const A = w.randomIntersection(rng, p.x, p.z, 70, 130);
        let B = w.randomIntersection(rng, A.x, A.z, far ? 380 : 220, far ? 560 : 380);
        if (Math.hypot(B.x - A.x, B.z - A.z) < 150) B = { x: A.x + S * 3, z: A.z };
        m.data = { A, B, d0A: Math.hypot(p.x - A.x, p.z - A.z), d1: 1 };
        m.objective = { x: A.x, z: A.z, kind: 'pickup' };
        if (type === 'timed') {
          const route = (manhattan(p.x, p.z, A.x, A.z) + manhattan(A.x, A.z, B.x, B.z)) * 1.1;
          const sp = clamp(p.stats.maxSpeed * 0.55, 10, 40);
          m.timeLimit = Math.max(35, route / sp + 15);
          m.desc = 'Entrega el paquete antes de que acabe el tiempo';
        } else {
          m.desc = 'Recoge el paquete y llévalo al destino';
        }
        break;
      }
      case 'escape': {
        const secs = o.secs || Math.round((20 + 10 * diff) / 5) * 5;
        m.data = { secs, t: 0 };
        m.timeLimit = secs * 2.5 + 20;
        m.desc = 'Sobrevive a la persecución';
        break;
      }
      case 'speed': {
        const vmax = p.def && p.def.vmax ? p.def.vmax : (p.stats.maxSpeed * 3.6) / CONFIG.SPEED_SCALE;
        const frac = camp ? 0.7 : clamp(0.65 + 0.06 * diff, 0.7, 0.88);
        const target = Math.max(70, Math.round((vmax * frac) / 10) * 10);
        m.data = { target };
        m.timeLimit = 45;
        m.desc = 'Alcanza ' + target + ' km/h';
        break;
      }
      case 'destroy': {
        const n = o.n || clamp(Math.round(7 * Math.sqrt(diff) + 1), 8, 22);
        m.data = { n, c: 0 };
        m.timeLimit = 60 + n * 3;
        m.desc = 'Destruye ' + n + ' objetos';
        break;
      }
      case 'police': {
        const n = o.n || clamp(Math.round(1 + diff), 2, 5);
        m.data = { n, c: 0 };
        m.timeLimit = 90 + n * 25;
        m.desc = 'Derriba ' + n + ' vehículos de policía';
        break;
      }
      case 'clean': {
        const dist = o.dist || clamp(Math.round((450 * diff) / 50) * 50, 500, 1500);
        m.data = { dist, d: 0 };
        m.timeLimit = dist / clamp(p.stats.maxSpeed * 0.35, 8, 30) + 30;
        m.desc = 'Recorre ' + dist + ' m sin chocar';
        break;
      }
      case 'heatHold': {
        const L = o.level || clamp(Math.max(2, (ctx.heatLevel || 0) + 1), 2, 5);
        m.data = { L, hold: 0, need: 20, reached: false };
        m.timeLimit = 160;
        m.desc = 'Alcanza el nivel de búsqueda ' + L;
        break;
      }
      case 'arrive': {
        const B = w.randomIntersection(rng, p.x, p.z, 200, 340);
        const d0 = Math.max(1, Math.hypot(B.x - p.x, B.z - p.z));
        m.data = { B, d0, minHealth: 0.5 };
        m.objective = { x: B.x, z: B.z, kind: 'dropoff' };
        const route = manhattan(p.x, p.z, B.x, B.z) * 1.1;
        m.timeLimit = route / clamp(p.stats.maxSpeed * 0.55, 10, 40) + 25;
        m.desc = 'Llega al destino sin bajar del 50% de resistencia';
        break;
      }
      default:
        return null;
    }
    if (m.timeLimit !== null) m.timeLeft = m.timeLimit;
    return m;
  }

  _markers(m) {
    this.markers.pickup.hide();
    this.markers.dropoff.hide();
    if (!m || !m.objective) return;
    const mk = m.objective.kind === 'pickup' ? this.markers.pickup : this.markers.dropoff;
    mk.show(m.objective.x, m.objective.z);
  }

  // ---------- Actualización ----------
  // ctx: { player, heatLevel, running, survival }
  update(dt, ctx) {
    this.time += dt;
    this.markers.pickup.update(this.time);
    this.markers.dropoff.update(this.time);
    const p = ctx.player;
    this.player = p;
    if (!ctx.running || !p || p.destroyed) return;

    if (!this.current) {
      this.idleT -= dt;
      if (this.idleT <= 0 && ctx.survival >= 12) this._offer(ctx);
      return;
    }

    const m = this.current;
    m.elapsed += dt;
    let res = this._step(m, dt, ctx);
    if (!res && m.timeLimit !== null) {
      m.timeLeft = Math.max(0, m.timeLimit - m.elapsed);
      const sec = Math.ceil(m.timeLeft);
      if (m.timeLeft <= 5 && sec > 0 && sec !== m._lastTick) {
        m._lastTick = sec;
        bus.emit('mission:tick', { mission: m, seconds: sec });
      }
      if (m.timeLeft <= 0) res = 'Tiempo agotado';
    }
    if (res === 'done') this._complete(m);
    else if (res) this._fail(m, res);
  }

  // Devuelve 'done', null (sigue) o un texto con el motivo del fallo.
  _step(m, dt, ctx) {
    const p = ctx.player;
    const d = m.data;
    const L = ctx.heatLevel || 0;
    switch (m.type) {
      case 'deliver':
      case 'timed': {
        const tgt = m.phase === 0 ? d.A : d.B;
        const dist = Math.hypot(p.x - tgt.x, p.z - tgt.z);
        if (dist < ARRIVE_R) {
          if (m.phase === 0) {
            m.phase = 1;
            m.objective = { x: d.B.x, z: d.B.z, kind: 'dropoff' };
            d.d1 = Math.max(1, Math.hypot(p.x - d.B.x, p.z - d.B.z));
            m.desc = 'Entrega el paquete en el destino';
            this._markers(m);
            bus.emit('hud:toast', { text: 'Paquete recogido', kind: 'mission' });
            bus.emit('reward:small');
            return null;
          }
          return 'done';
        }
        const base = m.phase === 0 ? d.d0A : d.d1;
        const frac = clamp(1 - dist / Math.max(1, base), 0, 1);
        m.progress = m.phase * 0.5 + 0.5 * frac;
        m.text = (m.phase === 0 ? 'Recoger paquete: ' : 'Entregar: ') + Math.round(dist) + ' m';
        return null;
      }
      case 'escape': {
        if (L >= 1) d.t += dt;
        m.progress = clamp(d.t / d.secs, 0, 1);
        m.text = Math.floor(d.t) + ' / ' + d.secs + ' s' + (L < 1 ? ' · ¡provoca a la policía!' : '');
        return d.t >= d.secs ? 'done' : null;
      }
      case 'speed': {
        const kmh = p.kmh;
        m.progress = clamp(kmh / d.target, 0, 1);
        m.text = Math.round(kmh) + ' / ' + d.target + ' km/h';
        return kmh >= d.target ? 'done' : null;
      }
      case 'destroy':
      case 'police': {
        m.progress = clamp(d.c / d.n, 0, 1);
        m.text = d.c + ' / ' + d.n + (m.type === 'destroy' ? ' objetos' : ' policías');
        return d.c >= d.n ? 'done' : null;
      }
      case 'clean': {
        d.d += p.speed * dt;
        m.progress = clamp(d.d / d.dist, 0, 1);
        m.text = Math.floor(d.d) + ' / ' + d.dist + ' m sin chocar';
        return d.d >= d.dist ? 'done' : null;
      }
      case 'heatHold': {
        if (!d.reached) {
          if (L >= d.L) {
            d.reached = true;
            m.desc = 'Mantén la búsqueda en nivel ' + d.L + ' o más';
            bus.emit('hud:toast', { text: '¡Nivel alcanzado! Aguanta', kind: 'mission' });
          }
          m.progress = clamp(L / d.L, 0, 1) * 0.5;
          m.text = 'Búsqueda actual ' + L + ' / ' + d.L;
        } else {
          if (L >= d.L) d.hold += dt;
          m.progress = 0.5 + 0.5 * clamp(d.hold / d.need, 0, 1);
          m.text = 'Aguanta: ' + Math.floor(d.hold) + ' / ' + d.need + ' s' + (L < d.L ? ' · ¡nivel perdido!' : '');
          if (d.hold >= d.need) return 'done';
        }
        return null;
      }
      case 'arrive': {
        const dist = Math.hypot(p.x - d.B.x, p.z - d.B.z);
        const hp = p.healthRatio;
        m.progress = clamp(1 - dist / d.d0, 0, 1);
        m.text = Math.round(dist) + ' m · Resistencia ' + Math.round(hp * 100) + '%';
        if (hp < d.minHealth) return 'Resistencia por debajo del ' + Math.round(d.minHealth * 100) + '%';
        return dist < ARRIVE_R ? 'done' : null;
      }
      default:
        return 'Misión desconocida';
    }
  }

  _complete(m) {
    this.economy.earn(m.reward, 'mission', true);
    this.economy.note('missions');
    const st = Storage.get();
    st.stats.missionsCompleted++;
    if (m.campaign && st.missions.completed.indexOf(m.id) < 0) st.missions.completed.push(m.id);
    Storage.save();
    this.clear();
    this.idleT = 18 + Math.random() * 14;
    bus.emit('mission:completed', { mission: m, reward: m.reward });
  }

  _fail(m, reason) {
    this.clear();
    this.idleT = 20 + Math.random() * 15;
    bus.emit('mission:failed', { mission: m, reason });
  }

  dispose() {
    for (const off of this._offs) off();
    this._offs.length = 0;
    this.markers.pickup.dispose();
    this.markers.dropoff.dispose();
  }
}

// Devuelve una lista de errores (vacía = correcto).
export function selfTestMissions() {
  const errors = [];
  const ids = new Set();
  for (const c of CAMPAIGN) {
    if (ids.has(c.id)) errors.push('Misión de campaña repetida: ' + c.id);
    ids.add(c.id);
    if (!TITLES[c.type]) errors.push('Misión ' + c.id + ': tipo desconocido "' + c.type + '"');
    if (!(c.reward > 0)) errors.push('Misión ' + c.id + ': recompensa no válida');
    if (!(c.minT >= 0)) errors.push('Misión ' + c.id + ': minT no válido');
  }
  for (const t of Object.keys(TITLES)) {
    if (!(BASE_REWARD[t] > 0)) errors.push('Tipo "' + t + '": sin recompensa base');
  }
  for (const w of RANDOM_WEIGHTS) {
    if (!TITLES[w.type]) errors.push('Peso para un tipo desconocido: "' + w.type + '"');
    if (!(w.w > 0)) errors.push('Peso no válido para "' + w.type + '"');
  }
  return errors;
  }
