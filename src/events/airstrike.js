import * as THREE from 'three';
import { bus } from '../core/events.js';

// Director de eventos militares. Esporádicos: ninguno antes de los 100 s de supervivencia.
//   flyby       jet que cruza a gran velocidad (tensión, sin daño)
//   strike      jet que lanza misiles teledirigidos
//   bomb        bombardeo en línea con zonas rojas marcadas 2,5 s antes
//   attackheli  helicóptero militar que lanza misiles
// jets[i] = { x, y, z, dx, dz, speed, kind } (el audio lo lee cada frame).

const PI = Math.PI;
export const JET_ALT = 15;

const EVENTS = [
  { id: 'flyby', minTime: 90, weight: 3 },
  { id: 'strike', minTime: 150, weight: 3 },
  { id: 'bomb', minTime: 240, weight: 2 },
  { id: 'attackheli', minTime: 330, weight: 2 }
];

const WARN_TEXT = {
  flyby: '¡JET MILITAR CRUZANDO!',
  strike: '¡AVIÓN CON MISILES!',
  bomb: '¡BOMBARDEO! SAL DE LA ZONA ROJA',
  attackheli: '¡HELICÓPTERO DE ATAQUE!'
};

const BOX = new THREE.BoxGeometry(1, 1, 1);
const NOSE = new THREE.ConeGeometry(0.65, 3, 6).rotateX(PI / 2);
const GLOW = new THREE.ConeGeometry(0.55, 2.6, 8).rotateX(-PI / 2);
const DISC = new THREE.CircleGeometry(1, 20).rotateX(-PI / 2);
const RING = new THREE.RingGeometry(0.72, 1, 28).rotateX(-PI / 2);

function buildJet(M) {
  const root = new THREE.Group();
  const add = (geo, mat, x, y, z, sx, sy, sz, ry, rz) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(0, ry || 0, rz || 0);
    root.add(m);
    return m;
  };
  add(BOX, M.body, 0, 0, 0, 1.3, 1.2, 10);
  const nose = new THREE.Mesh(NOSE, M.body);
  nose.position.set(0, 0, 6.5);
  root.add(nose);
  add(BOX, M.glass, 0, 0.75, 2.0, 0.9, 0.5, 2.2);
  for (const s of [-1, 1]) {
    add(BOX, M.wing, s * 3.4, -0.15, -0.6, 6.4, 0.14, 3.2, s * 0.45);
    add(BOX, M.body, s * 0.7, 1.3, -4.4, 0.14, 2.2, 1.8, 0, s * -0.25);
  }
  add(BOX, M.wing, 0, 0.1, -4.6, 4.4, 0.12, 1.4);
  const glow = new THREE.Mesh(GLOW, M.glow);
  glow.position.set(0, 0, -6.4);
  root.add(glow);
  root.scale.setScalar(1.15);
  root.visible = false;
  return root;
}

export class EventDirector {
  // missiles: MissileSystem, helicopters: HelicopterSystem
  constructor({ scene, world, particles, missiles, helicopters }) {
    this.scene = scene;
    this.world = world;
    this.particles = particles;
    this.missiles = missiles;
    this.helicopters = helicopters;
    this.time = 0;
    this.jets = [];
    this.pending = [];
    this.ev = null;
    this.lastId = '';
    this.nextAt = 100 + Math.random() * 25;

    this.M = {
      body: new THREE.MeshLambertMaterial({ color: 0x7b8794, flatShading: true }),
      wing: new THREE.MeshLambertMaterial({ color: 0x5c6670, flatShading: true }),
      glass: new THREE.MeshLambertMaterial({ color: 0x1b2a38, flatShading: true }),
      glow: new THREE.MeshBasicMaterial({
        color: 0xff8a1c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending,
        depthWrite: false, fog: false
      }),
      shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
      mark: new THREE.MeshBasicMaterial({
        color: 0xff2a1a, transparent: true, opacity: 0.6, depthWrite: false, fog: false, side: THREE.DoubleSide
      })
    };

    this.slots = [];
    for (let i = 0; i < 2; i++) {
      const root = buildJet(this.M);
      const shadow = new THREE.Mesh(DISC, this.M.shadow);
      shadow.visible = false;
      shadow.renderOrder = 1;
      shadow.scale.set(5, 1, 7);
      this.scene.add(root);
      this.scene.add(shadow);
      this.slots.push({ root, shadow, inUse: false });
    }

    this.markers = [];
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(RING, this.M.mark);
      m.scale.set(8, 1, 8);
      m.position.y = 0.12;
      m.renderOrder = 6;
      m.visible = false;
      this.scene.add(m);
      this.markers.push(m);
    }
  }

  reset() {
    for (let i = this.jets.length - 1; i >= 0; i--) this._releaseJet(i);
    this.pending.length = 0;
    for (const m of this.markers) m.visible = false;
    this.ev = null;
    this.lastId = '';
    this.nextAt = 100 + Math.random() * 25;
  }

  // ctx: { player, survival (segundos), running }
  update(dt, ctx) {
    this.time += dt;
    const player = ctx.player;
    this._animate(dt, player);
    if (!ctx.running || !player || player.destroyed) return;

    if (!this.ev) {
      if (ctx.survival >= this.nextAt) this._start(player, ctx.survival);
    } else if (this._finished()) {
      bus.emit('event:ended', { id: this.ev.id });
      this.nextAt = ctx.survival + clamp2(70 - ctx.survival / 10, 28, 70) + Math.random() * 20;
      this.ev = null;
    }
  }

  _finished() {
    if (this.jets.length > 0 || this.pending.length > 0) return false;
    const h = this.ev.heli;
    if (h && this.helicopters.list.includes(h)) return false;
    return true;
  }

  _start(player, survival) {
    const ok = EVENTS.filter((e) => survival >= e.minTime);
    let pool = ok.filter((e) => e.id !== this.lastId);
    if (pool.length === 0) pool = ok;
    let total = 0;
    for (const e of pool) total += e.weight;
    let r = Math.random() * total;
    let pick = pool[0];
    for (const e of pool) { r -= e.weight; if (r < 0) { pick = e; break; } }

    const tier = 1 + Math.floor(survival / 240);
    let ev = { id: pick.id, heli: null };
    let started = true;

    if (pick.id === 'flyby') {
      started = !!this._launchJet(player, { kind: 'flyby', lateral: (Math.random() < 0.5 ? -1 : 1) * (18 + Math.random() * 17) });
    } else if (pick.id === 'strike') {
      started = !!this._launchJet(player, {
        kind: 'strike', missiles: Math.min(4, tier),
        lateral: (Math.random() < 0.5 ? -1 : 1) * (20 + Math.random() * 25)
      });
    } else if (pick.id === 'bomb') {
      started = !!this._launchJet(player, { kind: 'bomb', T: 2.5, bombRun: true });
    } else {
      ev.heli = this.helicopters.spawn('attack', player);
      started = !!ev.heli;
    }

    if (!started) {
      this.nextAt = survival + 10;
      return;
    }
    this.ev = ev;
    this.lastId = pick.id;
    bus.emit('event:started', { id: pick.id });
    bus.emit('event:warning', { kind: pick.id, text: WARN_TEXT[pick.id], seconds: pick.id === 'bomb' ? 2.5 : 3 });
  }

  _launchJet(player, o) {
    const slot = this.slots.find((s) => !s.inUse);
    if (!slot) return null;
    const T = o.T || 3.0;
    const speed = 150;
    const sp = player.speed;
    let ang = Math.random() * PI * 2;
    if (sp > 8) ang = Math.atan2(player.vx, player.vz) + (Math.random() < 0.5 ? 1 : -1) * (PI / 2) + (Math.random() - 0.5) * 0.7;
    const dx = Math.sin(ang);
    const dz = Math.cos(ang);
    const cx = player.x + player.vx * T;
    const cz = player.z + player.vz * T;
    const lat = o.lateral || 0;
    const ax = cx + dz * lat;
    const az = cz - dx * lat;

    const jet = {
      slot, kind: o.kind,
      x: ax - dx * speed * T, y: JET_ALT, z: az - dz * speed * T,
      dx, dz, speed, heading: ang, traveled: 0, total: speed * T * 2.2,
      missilesLeft: o.missiles || 0, fireT: 0, minDist: Infinity, passed: false,
      bombs: null, cx, cz
    };

    if (o.bombRun) {
      jet.bombs = [];
      for (let k = -4; k <= 4; k++) {
        const b = { x: cx + dx * k * 11, z: cz + dz * k * 11, s: k * 11, done: false, marker: this.markers[k + 4] };
        b.marker.position.set(b.x, 0.12, b.z);
        b.marker.visible = true;
        jet.bombs.push(b);
      }
    }

    slot.inUse = true;
    slot.root.visible = true;
    slot.shadow.visible = true;
    this.jets.push(jet);
    bus.emit('jet:spawned', { jet });
    return jet;
  }

  _animate(dt, player) {
    // Marcadores de bombardeo: pulsan
    this.M.mark.opacity = 0.45 + 0.3 * Math.sin(this.time * 14);

    for (let i = this.jets.length - 1; i >= 0; i--) {
      const j = this.jets[i];
      j.x += j.dx * j.speed * dt;
      j.z += j.dz * j.speed * dt;
      j.traveled += j.speed * dt;
      const s = j.slot;
      s.root.position.set(j.x, j.y, j.z);
      s.root.rotation.y = j.heading;
      s.shadow.position.set(j.x, 0.06, j.z);
      s.shadow.rotation.y = j.heading;

      let d = Infinity;
      if (player) {
        d = Math.hypot(player.x - j.x, player.z - j.z);
        if (d < j.minDist) j.minDist = d;
        else if (!j.passed && j.minDist < 140 && d > j.minDist + 15) {
          j.passed = true;
          bus.emit('jet:pass', { x: j.x, z: j.z, dist: j.minDist, jet: j });
        }

        // Misiles
        if (j.missilesLeft > 0 && !player.destroyed) {
          j.fireT -= dt;
          const along = (player.x - j.x) * j.dx + (player.z - j.z) * j.dz;
          if (j.fireT <= 0 && along < 175 && along > 60) {
            const m = this.missiles.launch({
              x: j.x + j.dx * 5, y: j.y - 1, z: j.z + j.dz * 5,
              dx: j.dx * 0.9, dy: -0.25, dz: j.dz * 0.9,
              target: player, speed: 66, turn: 1.5
            });
            if (m) {
              j.missilesLeft--;
              bus.emit('jet:fire', { jet: j, missile: m });
            }
            j.fireT = 0.5;
          }
        }
      }

      // Bombas: caen cuando el jet pasa sobre cada punto marcado
      if (j.bombs) {
        const sCoord = (j.x - j.cx) * j.dx + (j.z - j.cz) * j.dz;
        for (const b of j.bombs) {
          if (!b.done && sCoord >= b.s) {
            b.done = true;
            this.pending.push({ t: 0.2, x: b.x, z: b.z, marker: b.marker });
          }
        }
      }

      if (j.traveled > j.total || (j.passed && d > 330) || d > 700) this._releaseJet(i);
    }

    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.t -= dt;
      if (p.t > 0) continue;
      this.pending.splice(i, 1);
      if (p.marker) p.marker.visible = false;
      this.world.explode(p.x, p.z, { radius: 9, damage: 36, scale: 0.85, source: null });
    }
  }

  _releaseJet(i) {
    const j = this.jets[i];
    j.slot.inUse = false;
    j.slot.root.visible = false;
    j.slot.shadow.visible = false;
    if (j.bombs) for (const b of j.bombs) if (!b.done) b.marker.visible = false;
    this.jets.splice(i, 1);
    bus.emit('jet:removed', { jet: j });
  }

  dispose() {
    this.reset();
    for (const s of this.slots) {
      this.scene.remove(s.root);
      this.scene.remove(s.shadow);
    }
    for (const m of this.markers) this.scene.remove(m);
    for (const k of Object.keys(this.M)) this.M[k].dispose();
  }
}

function clamp2(v, a, b) {
  return v < a ? a : v > b ? b : v;
}
