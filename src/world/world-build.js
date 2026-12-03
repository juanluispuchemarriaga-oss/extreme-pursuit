import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { hrand } from './generator.js';
import { GeoBuilder, PROP_TYPES } from './props.js';
import { makeBox, makeCircle } from './colliders.js';

// Construcción de mallas, colisionadores estáticos y objetos de cada sector.
// world.js añade estos métodos al prototipo de World con Object.assign.

const S = CONFIG.WORLD.CHUNK_SIZE;
const H = S / 2;
const ROAD_COLOR = { asphalt: '#3d4047', dirt: '#a8895e' };
const _mixA = new THREE.Color();
const _mixB = new THREE.Color();

function mixColor(a, b, t) {
  _mixA.set(a);
  _mixB.set(b);
  return _mixA.clone().lerp(_mixB, t);
}

export const BuildMethods = {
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
  },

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
  },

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
  },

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
  },

  _addCollider(ch, col) {
    col.chunk = ch.key;
    this.grid.add(col);
    ch.colliders.push(col);
  },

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
  },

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
};
// FIN
