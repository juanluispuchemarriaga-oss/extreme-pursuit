import * as THREE from 'three';
import { bus } from '../core/events.js';
import { clamp, damp, angleDiff } from '../core/util.js';
import { updatePoliceLights } from '../vehicles/models.js';

// Helicópteros. Dos tipos:
//   'police': orbita sobre el jugador con foco de luz y se marcha pasado su tiempo.
//   'attack': militar, orbita más ancho y lanza misiles cada pocos segundos.
// Estados: 'arrive' -> 'orbit' -> 'leave'. Siempre desaparecen.
// list[i] = { kind, state, x, y, z, vx, vz, heading, ... } (el audio lo lee cada frame).

const PI = Math.PI;
const BOX = new THREE.BoxGeometry(1, 1, 1);
const DISC = new THREE.CircleGeometry(1, 20).rotateX(-PI / 2);

function buildHeli(kind, M) {
  const root = new THREE.Group();
  const body = kind === 'police' ? M.police : M.military;
  const add = (geo, mat, x, y, z, sx, sy, sz) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    root.add(m);
    return m;
  };
  add(BOX, body, 0, 0, 0.3, 1.9, 1.7, 3.6);
  add(BOX, body, 0, -0.2, 2.3, 1.5, 1.2, 1.4);
  add(BOX, M.glass, 0, 0.3, 2.35, 1.6, 0.85, 1.2);
  add(BOX, body, 0, 0.45, -3.4, 0.45, 0.5, 4.4);
  add(BOX, body, 0, 1.0, -5.4, 0.12, 1.3, 0.9);
  add(BOX, M.dark, 0, 1.0, 0.2, 0.22, 0.5, 0.22);
  for (const s of [-1, 1]) {
    add(BOX, M.dark, s * 0.95, -1.2, 0.4, 0.12, 0.12, 3.4);
    add(BOX, M.dark, s * 0.85, -0.85, 1.4, 0.1, 0.6, 0.1);
    add(BOX, M.dark, s * 0.85, -0.85, -0.7, 0.1, 0.6, 0.1);
  }
  const main = new THREE.Group();
  main.position.set(0, 1.35, 0.2);
  const b1 = new THREE.Mesh(BOX, M.rotor);
  b1.scale.set(9.5, 0.05, 0.35);
  main.add(b1);
  const b2 = new THREE.Mesh(BOX, M.rotor);
  b2.scale.set(0.35, 0.05, 9.5);
  main.add(b2);
  root.add(main);
  const tail = new THREE.Group();
  tail.position.set(0.3, 1.0, -5.4);
  const t1 = new THREE.Mesh(BOX, M.rotor);
  t1.scale.set(0.05, 1.5, 0.18);
  tail.add(t1);
  root.add(tail);
  let siren = null;
  if (kind === 'police') {
    add(BOX, M.sirenR, -0.45, 0.95, 0.9, 0.5, 0.15, 0.3);
    add(BOX, M.sirenB, 0.45, 0.95, 0.9, 0.5, 0.15, 0.3);
    siren = { red: M.sirenR, blue: M.sirenB, phase: 0 };
  }
  root.userData = { main, tail, siren };
  root.scale.setScalar(1.15);
  return root;
}

export class HelicopterSystem {
  // missiles: MissileSystem (para los helicópteros de ataque)
  constructor({ scene, world, particles, missiles }) {
    this.scene = scene;
    this.world = world;
    this.particles = particles;
    this.missiles = missiles;
    this.list = [];
    this.time = 0;
    this.cd = 2;
    this.night = 0;

    this.M = {
      police: new THREE.MeshLambertMaterial({ color: 0x20314f, flatShading: true }),
      military: new THREE.MeshLambertMaterial({ color: 0x4b5a3c, flatShading: true }),
      glass: new THREE.MeshLambertMaterial({ color: 0x1b2a38, flatShading: true }),
      dark: new THREE.MeshLambertMaterial({ color: 0x1a1c20 }),
      rotor: new THREE.MeshBasicMaterial({ color: 0x15171a, transparent: true, opacity: 0.8 }),
      sirenR: new THREE.MeshLambertMaterial({ color: 0x550000, emissive: 0xff1111, emissiveIntensity: 0.1 }),
      sirenB: new THREE.MeshLambertMaterial({ color: 0x000055, emissive: 0x2244ff, emissiveIntensity: 0.1 }),
      shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
      spot: new THREE.MeshBasicMaterial({
        color: 0xfff1c8, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending,
        depthWrite: false, fog: false
      })
    };
  }

  setNight(n) {
    this.night = n;
    this.M.spot.opacity = 0.16 + 0.34 * n;
  }

  spawn(kind, player) {
    if (this.list.length >= 3 || !player) return null;
    const attack = kind === 'attack';
    const a = Math.random() * PI * 2;
    const dist = 235;
    const root = buildHeli(kind, this.M);
    const shadow = new THREE.Mesh(DISC, this.M.shadow);
    shadow.renderOrder = 1;
    const h = {
      kind, state: 'arrive', root, shadow, spot: null,
      x: player.x + Math.cos(a) * dist, z: player.z + Math.sin(a) * dist,
      y: (attack ? 13 : 11) + 6,
      vx: 0, vz: 0, heading: 0, bank: 0, pitch: 0,
      theta: a, dir: Math.random() < 0.5 ? -1 : 1,
      R: attack ? 34 : 24, alt: attack ? 13 : 11,
      life: attack ? 24 : 38 + Math.random() * 16,
      leaveT: 0, awayX: 1, awayZ: 0, fireT: 3,
      sx: player.x, sz: player.z
    };
    h.heading = Math.atan2(player.x - h.x, player.z - h.z);
    if (!attack) {
      const spot = new THREE.Mesh(DISC, this.M.spot);
      spot.renderOrder = 4;
      spot.visible = false;
      this.scene.add(spot);
      h.spot = spot;
    }
    this.scene.add(root);
    this.scene.add(shadow);
    this.list.push(h);
    return h;
  }

  _sync(dt, player, want) {
    let count = 0;
    for (const h of this.list) if (h.kind === 'police' && h.state !== 'leave') count++;
    if (count < want) {
      this.cd -= dt;
      if (this.cd <= 0) {
        this.cd = 8 + Math.random() * 8;
        this.spawn('police', player);
      }
    } else if (count > want) {
      for (const h of this.list) {
        if (h.kind === 'police' && h.state !== 'leave' && count > want) { this._leave(h, player); count--; }
      }
    }
  }

  _leave(h, player) {
    if (h.state === 'leave') return;
    h.state = 'leave';
    h.leaveT = 0;
    const dx = h.x - (player ? player.x : 0);
    const dz = h.z - (player ? player.z : 0);
    const l = Math.hypot(dx, dz) || 1;
    h.awayX = dx / l;
    h.awayZ = dz / l;
    if (h.kind === 'police') this.cd = Math.max(this.cd, 12);
    if (h.spot) h.spot.visible = false;
    bus.emit('heli:leave', { heli: h });
  }

  update(dt, player, wantPolice) {
    this.time += dt;
    const alive = !!player && !player.destroyed;
    if (alive) this._sync(dt, player, wantPolice || 0);
    for (let i = this.list.length - 1; i >= 0; i--) {
      const h = this.list[i];
      if (!alive && h.state !== 'leave') this._leave(h, player);
      this._step(h, dt, player);
      if (h.state === 'leave') {
        const far = player ? Math.hypot(h.x - player.x, h.z - player.z) > 290 : false;
        if (h.leaveT > 14 || far) this._remove(i);
      }
    }
  }

  _step(h, dt, player) {
    let dvx = 0;
    let dvz = 0;
    if (h.state === 'leave') {
      h.leaveT += dt;
      dvx = h.awayX * 72;
      dvz = h.awayZ * 72;
    } else {
      const px = player.x + player.vx * 0.6;
      const pz = player.z + player.vz * 0.6;
      h.theta += h.dir * 0.42 * dt;
      const gx = px + Math.cos(h.theta) * h.R;
      const gz = pz + Math.sin(h.theta) * h.R;
      const ex = gx - h.x;
      const ez = gz - h.z;
      const d = Math.hypot(ex, ez);
      const cap = h.state === 'arrive' ? 95 : 65;
      const sp = Math.min(cap, d * 2.0);
      if (d > 0.001) { dvx = (ex / d) * sp; dvz = (ez / d) * sp; }

      const dp = Math.hypot(player.x - h.x, player.z - h.z);
      if (h.state === 'arrive' && dp < h.R + 30) {
        h.state = 'orbit';
        bus.emit('heli:arrive', { heli: h });
      } else if (h.state === 'orbit') {
        h.life -= dt;
        if (h.life <= 0) this._leave(h, player);
        else if (h.kind === 'attack') this._fire(h, dt, player, dp);
      }
    }

    const ovx = h.vx;
    const ovz = h.vz;
    h.vx = damp(h.vx, dvx, 1.8, dt);
    h.vz = damp(h.vz, dvz, 1.8, dt);
    h.x += h.vx * dt;
    h.z += h.vz * dt;
    h.y = damp(h.y, h.alt + Math.sin(this.time * 1.7 + h.theta) * 0.3, 1.2, dt);

    // Orientación
    let th = h.heading;
    if (h.state === 'orbit' && player) th = Math.atan2(player.x - h.x, player.z - h.z);
    else if (Math.hypot(h.vx, h.vz) > 3) th = Math.atan2(h.vx, h.vz);
    h.heading += angleDiff(h.heading, th) * (1 - Math.exp(-2.5 * dt));

    const sin = Math.sin(h.heading);
    const cos = Math.cos(h.heading);
    const fwd = h.vx * sin + h.vz * cos;
    const side = h.vx * cos - h.vz * sin;
    h.bank = damp(h.bank, clamp(-side * 0.015, -0.35, 0.35), 3, dt);
    h.pitch = damp(h.pitch, clamp(fwd * 0.006, -0.1, 0.25), 3, dt);

    const r = h.root;
    r.position.set(h.x, h.y, h.z);
    r.rotation.set(h.pitch, h.heading, h.bank, 'YXZ');
    r.userData.main.rotation.y += 28 * dt;
    r.userData.tail.rotation.x += 40 * dt;
    if (r.userData.siren) updatePoliceLights(r, this.time);

    const sc = 1 - clamp(h.y / 60, 0, 0.5);
    h.shadow.position.set(h.x, 0.05, h.z);
    h.shadow.rotation.y = h.heading;
    h.shadow.scale.set(3.2 * sc, 1, 4.6 * sc);

    if (h.spot) {
      h.spot.visible = h.state === 'orbit';
      if (h.spot.visible && player) {
        h.sx = damp(h.sx, player.x, 4, dt);
        h.sz = damp(h.sz, player.z, 4, dt);
        h.spot.position.set(h.sx, 0.07, h.sz);
        h.spot.scale.set(6, 1, 6);
      }
    }
  }

  _fire(h, dt, player, dp) {
    h.fireT -= dt;
    if (h.fireT > 0 || dp > 110 || !this.missiles) return;
    if (this.missiles.activeCount >= 3) { h.fireT = 0.5; return; }
    const sx = Math.sin(h.heading);
    const sz = Math.cos(h.heading);
    const m = this.missiles.launch({
      x: h.x + sx * 2.5, y: h.y - 0.8, z: h.z + sz * 2.5,
      dx: player.x - h.x, dy: 0.9 - h.y, dz: player.z - h.z,
      target: player, speed: 58, turn: 1.3, damage: 40, radius: 10
    });
    h.fireT = 3.6 + Math.random() * 1.2;
    if (m) bus.emit('heli:fire', { heli: h, missile: m });
  }

  // ¿Algún helicóptero policial tiene al jugador a la vista?
  hasEyes(player) {
    if (!player) return false;
    for (const h of this.list) {
      if (h.kind !== 'police' || h.state !== 'orbit') continue;
      if (Math.hypot(h.x - player.x, h.z - player.z) < 90) return true;
    }
    return false;
  }

  _remove(i) {
    const h = this.list[i];
    this.scene.remove(h.root);
    this.scene.remove(h.shadow);
    if (h.spot) this.scene.remove(h.spot);
    this.list.splice(i, 1);
    bus.emit('heli:removed', { heli: h });
  }

  clear() {
    for (let i = this.list.length - 1; i >= 0; i--) this._remove(i);
    this.cd = 2;
  }

  dispose() {
    this.clear();
    for (const k of Object.keys(this.M)) this.M[k].dispose();
  }
    }
