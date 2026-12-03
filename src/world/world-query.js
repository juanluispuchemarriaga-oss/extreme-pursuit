import { CONFIG } from '../core/config.js';
import { biomeAtChunk } from './generator.js';
import { BIOMES } from './biomes.js';
import { contactCircle } from './colliders.js';

// Consultas del mundo para los demás sistemas (policía, objetos, misiones, IA).
// world.js añade estos métodos al prototipo de World con Object.assign.

const S = CONFIG.WORLD.CHUNK_SIZE;
const PI = Math.PI;
const keyOf = (i, j) => i * 100003 + j;

export const QueryMethods = {
  _chunkAt(x, z) {
    return this.chunks.get(keyOf(Math.round(x / S), Math.round(z / S))) || null;
  },

  chunkLoaded(x, z) {
    return !!this._chunkAt(x, z);
  },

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
  },

  pointOnRoad(x, z) {
    const ch = this._chunkAt(x, z);
    if (!ch) return false;
    const p = ch.plan;
    return Math.abs(x - p.cx) < p.hwV || Math.abs(z - p.cz) < p.hwH;
  },

  getBiomeLabel(x, z) {
    const id = biomeAtChunk(this.seed, Math.round(x / S), Math.round(z / S));
    return BIOMES[id].label;
  },

  isOpen(x, z, r) {
    const q = this._q2;
    const out = this._out;
    this.grid.query(x, z, r + 1, q);
    for (let i = 0; i < q.length; i++) {
      if (contactCircle(x, z, r, q[i], out)) return false;
    }
    return true;
  },

  // Distancia al primer obstáculo sólido en la dirección (dx, dz), o Infinity.
  probe(x, z, dx, dz, dist, r) {
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    for (let t = 2; t <= dist; t += 2) {
      if (!this.isOpen(x + ux * t, z + uz * t, r)) return t;
    }
    return Infinity;
  },

  // Punto sobre una carretera a una distancia [minD, maxD] de (ox, oz).
  // opts: { faceX, faceZ } orienta el vehículo hacia ese punto. Devuelve {x, z, heading} o null.
  randomRoadPoint(rng, ox, oz, minD, maxD, opts) {
    const o = opts || {};
    for (let t = 0; t < 14; t++) {
      const a = rng() * PI * 2;
      const d = minD + (maxD - minD) * rng();
      const px = ox + Math.cos(a) * d;
      const pz = oz + Math.sin(a) * d;
      const ch = this._chunkAt(px, pz);
      if (!ch) continue;
      const p = ch.plan;
      const lx = px - p.cx;
      const lz = pz - p.cz;
      const useV = Math.abs(lx) < Math.abs(lz);
      const sgn = rng() < 0.5 ? -1 : 1;
      let x, z, heading;
      if (useV) {
        x = p.cx + sgn * p.hwV * 0.5;
        z = pz;
        heading = rng() < 0.5 ? 0 : PI;
        if (o.faceX !== undefined) heading = (o.faceZ - z) >= 0 ? 0 : PI;
      } else {
        x = px;
        z = p.cz + sgn * p.hwH * 0.5;
        heading = rng() < 0.5 ? PI / 2 : -PI / 2;
        if (o.faceX !== undefined) heading = (o.faceX - x) >= 0 ? PI / 2 : -PI / 2;
      }
      const dd = Math.hypot(x - ox, z - oz);
      if (dd < minD * 0.8 || dd > maxD * 1.3) continue;
      if (!this.isOpen(x, z, 2.5)) continue;
      return { x, z, heading };
    }
    return null;
  },

  nearestIntersection(x, z) {
    return { x: Math.round(x / S) * S, z: Math.round(z / S) * S };
  },

  // Cruce a una distancia [minD, maxD] de (ox, oz). Siempre existe y siempre está despejado.
  randomIntersection(rng, ox, oz, minD, maxD) {
    for (let t = 0; t < 30; t++) {
      const a = rng() * PI * 2;
      const d = minD + (maxD - minD) * rng();
      const c = this.nearestIntersection(ox + Math.cos(a) * d, oz + Math.sin(a) * d);
      const dd = Math.hypot(c.x - ox, c.z - oz);
      if (dd >= minD * 0.8 && dd <= maxD * 1.2) return c;
    }
    return this.nearestIntersection(ox + maxD, oz);
  },

  getInfo() {
    return { chunks: this.chunks.size, colliders: this.grid.count, flying: this.flying.length, seed: this.seed };
  }
};
// FIN
