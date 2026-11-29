import { CONFIG } from '../core/config.js';
import { mulberry32, rand, pick } from '../core/util.js';
import { BIOMES, pickBiome } from './biomes.js';

// Generador de sectores. PURO: no usa THREE ni el DOM. Misma semilla = mismo sector.
// Todas las coordenadas del plan son LOCALES al centro del sector (cx, cz = i*S, j*S).
//
// plan = {
//   seed, i, j, cx, cz, biome, hwV, hwH, highV, highH, surfV, surfH,
//   ground: {color, alt, surface}, river: {z0,z1}|null, tunnel: {z0,z1}|null,
//   pads:[{x,z,w,d,color,surface}], marks:[{x,z,w,d,color}],
//   buildings:[{x,z,w,d,h,y0,color,roof,roofColor,windows}],
//   props:[{type,x,z,rot,scale,color,q,road}]
// }
// Carretera vertical = a lo largo de Z en x=0. Horizontal = a lo largo de X en z=0.

const S = CONFIG.WORLD.CHUNK_SIZE;
const H = S / 2;
const PI = Math.PI;
const CAR_COLORS = ['#d62828', '#f77f00', '#2a9d8f', '#1d70b8', '#e5e5e5', '#2b2d42', '#6a994e', '#c9c9c9', '#ffd60a'];
const CROPS = ['#c9b458', '#7fa650', '#5f8f3f', '#a8b84a'];

export function hrand(seed, a, b, salt) {
  let x = (seed ^ Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(salt | 0, 1274126177)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 2246822519) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 3266489917) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967296;
}

export function lineSpec(seed, axis, idx) {
  const salt = axis === 'v' ? 1 : 2;
  const highway = idx !== 0 && hrand(seed, idx, 0, salt * 101 + 7) < 0.22;
  return { highway, width: highway ? 22 : CONFIG.WORLD.ROAD_WIDTH };
}

export function biomeAtChunk(seed, i, j) {
  if (Math.abs(i) <= 1 && Math.abs(j) <= 1) return 'residential';
  const ri = Math.floor(i / 3);
  const rj = Math.floor(j / 3);
  return pickBiome(hrand(seed, ri, rj, 11));
}

// Los ríos recorren toda una fila j, así son continuos entre sectores.
export function riverRow(seed, j) {
  if (Math.abs(j) <= 1) return null;
  if (hrand(seed, j, 0, 21) >= 0.12) return null;
  const c = 30 + 6 * hrand(seed, j, 1, 22);
  return { z0: c - 11, z1: c + 11 };
}

export function generateChunk(seed, i, j) {
  const rng = mulberry32((seed ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0);
  const biomeId = biomeAtChunk(seed, i, j);
  const biome = BIOMES[biomeId];
  const lv = lineSpec(seed, 'v', i);
  const lh = lineSpec(seed, 'h', j);
  const hwV = lv.width / 2;
  const hwH = lh.width / 2;
  const near = Math.abs(i) <= 1 && Math.abs(j) <= 1;
  const river = riverRow(seed, j);
  const tunnel = !river && !near && hrand(seed, i, j, 31) < 0.08 ? { z0: hwH + 8, z1: H - 3 } : null;

  const plan = {
    seed, i, j, cx: i * S, cz: j * S, biome: biomeId,
    hwV, hwH, highV: lv.highway, highH: lh.highway,
    surfV: biome.dirtRoads && !lv.highway ? 'dirt' : 'asphalt',
    surfH: biome.dirtRoads && !lh.highway ? 'dirt' : 'asphalt',
    ground: { color: biome.ground, alt: biome.groundAlt, surface: biome.surface },
    river, tunnel, pads: [], marks: [], buildings: [], props: []
  };

  const palette = biome.palette;
  const roofs = biome.roofs;

  const addProp = (type, x, z, rot, o) => {
    const op = o || {};
    plan.props.push({ type, x, z, rot: rot || 0, scale: op.scale || 1, color: op.color || null, q: rng(), road: !!op.road });
  };

  // --- Reserva de espacio (evita solapes) ---
  const placed = [];
  if (river) placed.push({ x0: -H, x1: H, z0: river.z0 - 3, z1: river.z1 + 3 });
  const overlaps = (x0, x1, z0, z1) => placed.some((p) => x0 < p.x1 && x1 > p.x0 && z0 < p.z1 && z1 > p.z0);
  const claim = (x, z, hx, hz, m) => {
    const mm = m || 0;
    placed.push({ x0: x - hx - mm, x1: x + hx + mm, z0: z - hz - mm, z1: z + hz + mm });
  };
  const findSpot = (r, hx, hz, m) => {
    for (let k = 0; k < 16; k++) {
      const minX = r.x0 + hx + m, maxX = r.x1 - hx - m;
      const minZ = r.z0 + hz + m, maxZ = r.z1 - hz - m;
      if (maxX < minX || maxZ < minZ) return null;
      const x = minX + rng() * (maxX - minX);
      const z = minZ + rng() * (maxZ - minZ);
      if (!overlaps(x - hx - m, x + hx + m, z - hz - m, z + hz + m)) {
        claim(x, z, hx, hz, m);
        return { x, z };
      }
    }
    return null;
  };

  // --- Cuadrantes (las cuatro manzanas de este sector) ---
  const quads = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x0 = sx > 0 ? hwV + 4 : -(H - 1.5);
      const x1 = sx > 0 ? H - 1.5 : -(hwV + 4);
      const z0 = sz > 0 ? hwH + 4 : -(H - 1.5);
      const z1 = sz > 0 ? H - 1.5 : -(hwH + 4);
      quads.push({ sx, sz, x0, x1, z0, z1, w: x1 - x0, d: z1 - z0, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 });
    }
  }

  const treeAt = (s, sc) => addProp(rng() < 0.6 ? 'tree' : 'pine', s.x, s.z, rng() * 6.28, { scale: sc || 0.85 + rng() * 0.5 });

  const park = (q) => {
    const n = 5 + Math.floor(rng() * 4);
    for (let k = 0; k < n; k++) {
      const s = findSpot(q, 0.9, 0.9, 1.0);
      if (!s) break;
      treeAt(s);
    }
  };

  // ---------- Biomas ----------
  const residential = (q) => {
    const lw = q.w / 2, ld = q.d / 2;
    for (let a = 0; a < 2; a++) {
      for (let b = 0; b < 2; b++) {
        const L = { x0: q.x0 + a * lw, x1: q.x0 + (a + 1) * lw, z0: q.z0 + b * ld, z1: q.z0 + (b + 1) * ld };
        const roadX = q.sx > 0 ? a === 0 : a === 1;
        const roadZ = q.sz > 0 ? b === 0 : b === 1;
        if (rng() < 0.15) {
          for (let k = 0; k < 2; k++) { const s = findSpot(L, 0.9, 0.9, 1); if (s) treeAt(s); }
          continue;
        }
        const w = rand(rng, 7.5, 11), d = rand(rng, 7.5, 10);
        const hx = L.x0 + 1.6 + w / 2 + rng() * Math.max(0, lw - 3.2 - w);
        const hz = L.z0 + 1.6 + d / 2 + rng() * Math.max(0, ld - 3.2 - d);
        plan.buildings.push({
          x: hx, z: hz, w, d, h: rand(rng, 3.4, 4.6), y0: 0,
          color: pick(rng, palette), roof: 'gable', roofColor: pick(rng, roofs), windows: true
        });
        claim(hx, hz, w / 2, d / 2, 1.2);
        if (rng() < 0.5) {
          if (roadX) {
            const fx = q.sx > 0 ? L.x0 + 0.5 : L.x1 - 0.5;
            const mid = (L.z0 + L.z1) / 2;
            claim(fx, mid, 0.6, ld / 2, 0);
            for (let t = L.z0 + 1.5; t < L.z1 - 0.5; t += 3) {
              if (Math.abs(t - mid) < 4.5) continue;
              addProp('fence', fx, t, 0);
            }
          }
          if (roadZ) {
            const fz = q.sz > 0 ? L.z0 + 0.5 : L.z1 - 0.5;
            const mid = (L.x0 + L.x1) / 2;
            claim(mid, fz, lw / 2, 0.6, 0);
            for (let t = L.x0 + 1.5; t < L.x1 - 0.5; t += 3) {
              if (Math.abs(t - mid) < 4.5) continue;
              addProp('fence', t, fz, PI / 2);
            }
          }
        }
        const nt = 1 + Math.floor(rng() * 2);
        for (let k = 0; k < nt; k++) { const s = findSpot(L, 0.9, 0.9, 1.2); if (s) treeAt(s); }
        if (rng() < biome.parkedP * 2) {
          const s = findSpot(L, 0.95, 2.2, 0.6);
          if (s) addProp('parked', s.x, s.z, rng() < 0.5 ? 0 : PI, { color: pick(rng, CAR_COLORS) });
        }
      }
    }
  };

  const commercial = (q) => {
    if (rng() < 0.7) {
      const bd = rand(rng, 11, 14);
      const bw = Math.min(q.w - 2, rand(rng, 26, 34));
      const bz = q.sz > 0 ? q.z1 - 1 - bd / 2 : q.z0 + 1 + bd / 2;
      plan.buildings.push({
        x: q.cx, z: bz, w: bw, d: bd, h: rand(rng, 5, 7.5), y0: 0,
        color: pick(rng, palette), roof: 'flat', roofColor: '#666a72', windows: true
      });
      claim(q.cx, bz, bw / 2, bd / 2, 0.5);
      const dir = q.sz > 0 ? 1 : -1;
      const zNear = q.sz > 0 ? q.z0 : q.z1;
      const zFar = bz - dir * (bd / 2 + 1.5);
      const padD = Math.abs(zFar - zNear);
      plan.pads.push({ x: q.cx, z: (zNear + zFar) / 2, w: q.w, d: padD, surface: 'asphalt', color: '#43464d' });
      const gapX = q.x0 + rng() * q.w;
      for (let zr = zNear + dir * 2.6; Math.abs(zr - zNear) + 2.4 < padD; zr += dir * 11) {
        for (let x = q.x0 + 2; x < q.x1 - 1.5; x += 3.3) {
          if (Math.abs(x - gapX) < 3.5) continue;
          plan.marks.push({ x: x - 1.65, z: zr, w: 0.12, d: 4.6, color: '#dcdcdc' });
          if (rng() < 0.55) addProp('parked', x, zr, rng() < 0.5 ? 0 : PI, { color: pick(rng, CAR_COLORS) });
        }
      }
      if (padD > 10) {
        const az = zNear + dir * 8.1;
        addProp('pole', q.cx - 12, az, 0);
        addProp('pole', q.cx + 12, az, PI);
      }
    } else {
      for (let k = 0; k < 2; k++) {
        const w = rand(rng, 9, 13), d = rand(rng, 8, 11);
        const s = findSpot(q, w / 2, d / 2, 3);
        if (s) plan.buildings.push({
          x: s.x, z: s.z, w, d, h: rand(rng, 4, 6), y0: 0,
          color: pick(rng, palette), roof: 'flat', roofColor: '#666a72', windows: true
        });
      }
      for (let k = 0; k < 4; k++) { const s = findSpot(q, 0.9, 0.9, 1); if (s) treeAt(s); }
      for (let k = 0; k < 2; k++) { const s = findSpot(q, 0.3, 0.3, 4); if (s) addProp('pole', s.x, s.z, 0); }
    }
  };

  const downtown = (q) => {
    if (rng() < 0.5) {
      const w = Math.min(q.w - 5, rand(rng, 24, 38));
      const d = Math.min(q.d - 5, rand(rng, 24, 38));
      const h = rand(rng, 28, 76);
      const x = q.cx + rand(rng, -1.5, 1.5);
      const z = q.cz + rand(rng, -1.5, 1.5);
      plan.buildings.push({ x, z, w, d, h, y0: 0, color: pick(rng, palette), roof: 'flat', roofColor: '#59606a', windows: true });
      if (rng() < 0.7) {
        plan.buildings.push({
          x, z, w: w * 0.62, d: d * 0.62, h: rand(rng, 8, 18), y0: h,
          color: pick(rng, palette), roof: 'flat', roofColor: '#59606a', windows: true
        });
      }
      claim(x, z, w / 2, d / 2, 1);
    } else {
      for (let k = 0; k < 2; k++) {
        const w = rand(rng, 16, 22), d = rand(rng, 16, 22);
        const s = findSpot(q, w / 2, d / 2, 2.5);
        if (s) plan.buildings.push({
          x: s.x, z: s.z, w, d, h: rand(rng, 18, 48), y0: 0,
          color: pick(rng, palette), roof: 'flat', roofColor: '#59606a', windows: true
        });
      }
    }
    for (let k = 0; k < 3; k++) { const s = findSpot(q, 0.9, 0.9, 1); if (s) treeAt(s); }
  };

  const industrial = (q) => {
    // Muro perimetral con portón (a veces).
    if (rng() < 0.5) {
      const wx = q.sx > 0 ? q.x0 + 0.5 : q.x1 - 0.5;
      claim(wx, q.cz, 0.6, q.d / 2, 0);
      for (let t = q.z0 + 2; t < q.z1 - 1; t += 4) {
        if (Math.abs(t - q.cz) < 5.5) continue;
        addProp('wall', wx, t, 0);
      }
    }
    const v = rng();
    if (v < 0.4) {
      const w = Math.min(q.w - 4, rand(rng, 26, 34));
      const d = Math.min(q.d - 8, rand(rng, 16, 21));
      const z = q.sz > 0 ? q.z1 - 1.5 - d / 2 : q.z0 + 1.5 + d / 2;
      plan.buildings.push({
        x: q.cx, z, w, d, h: rand(rng, 8, 11), y0: 0,
        color: pick(rng, palette), roof: 'flat', roofColor: '#5b5f66', windows: true
      });
      claim(q.cx, z, w / 2, d / 2, 1.5);
      for (let k = 0; k < 6; k++) { const s = findSpot(q, 0.6, 0.6, 0.8); if (s) addProp('crate', s.x, s.z, rng() * 1.5); }
      for (let k = 0; k < 4; k++) { const s = findSpot(q, 0.5, 0.5, 0.8); if (s) addProp(rng() < 0.35 ? 'barrelx' : 'barrel', s.x, s.z, 0); }
      const dm = findSpot(q, 0.9, 0.6, 1); if (dm) addProp('dumpster', dm.x, dm.z, rng() * 3);
    } else if (v < 0.75) {
      const rows = Math.floor(q.d / 9);
      for (let r = 0; r < rows; r++) {
        if (rng() < 0.3) continue;
        const zz = q.z0 + 4.5 + r * 9;
        const n = 2 + Math.floor(rng() * 3);
        let xx = q.x0 + 4 + rng() * Math.max(0, q.w - n * 6.8 - 8);
        for (let k = 0; k < n; k++) {
          if (xx + 3 > q.x1 - 0.5) break;
          addProp('container', xx + 3, zz, PI / 2);
          xx += 6.8;
        }
      }
      for (let k = 0; k < 3; k++) { const s = findSpot(q, 0.5, 0.5, 0.5); if (s) addProp('barrel', s.x, s.z, 0); }
    } else {
      const w = Math.min(q.w - 6, 20), d = Math.min(q.d - 10, 16);
      const z = q.sz > 0 ? q.z1 - 1.5 - d / 2 : q.z0 + 1.5 + d / 2;
      plan.buildings.push({ x: q.cx, z, w, d, h: 9, y0: 0, color: pick(rng, palette), roof: 'flat', roofColor: '#5b5f66', windows: true });
      claim(q.cx, z, w / 2, d / 2, 1.5);
      const c = findSpot(q, 2.2, 2.2, 1); if (c) addProp('chimney', c.x, c.z, 0);
      const s1 = findSpot(q, 2.4, 2.4, 1.5); if (s1) addProp('silo', s1.x, s1.z, 0);
      for (let k = 0; k < 4; k++) { const s = findSpot(q, 0.6, 0.6, 0.8); if (s) addProp('crate', s.x, s.z, rng() * 1.5); }
      for (let k = 0; k < 2; k++) { const s = findSpot(q, 0.5, 0.5, 0.8); if (s) addProp('barrelx', s.x, s.z, 0); }
    }
  };

  const rural = (q) => {
    const v = rng();
    if (v < 0.35) {
      const bw = rand(rng, 12, 16), bd = rand(rng, 9, 12);
      const s = findSpot(q, bw / 2, bd / 2, 2);
      if (s) plan.buildings.push({ x: s.x, z: s.z, w: bw, d: bd, h: 5, y0: 0, color: '#a5352c', roof: 'gable', roofColor: '#6b6f76', windows: false });
      const hw = rand(rng, 8, 10), hd = rand(rng, 7, 9);
      const h2 = findSpot(q, hw / 2, hd / 2, 2);
      if (h2) plan.buildings.push({ x: h2.x, z: h2.z, w: hw, d: hd, h: 3.8, y0: 0, color: pick(rng, palette), roof: 'gable', roofColor: pick(rng, roofs), windows: true });
      const si = findSpot(q, 2.4, 2.4, 1); if (si) addProp('silo', si.x, si.z, 0);
      const nh = 3 + Math.floor(rng() * 4);
      for (let k = 0; k < nh; k++) { const s2 = findSpot(q, 0.8, 0.7, 0.6); if (s2) addProp('haybale', s2.x, s2.z, rng() * 3); }
      for (let k = 0; k < 3; k++) { const s3 = findSpot(q, 0.9, 0.9, 1); if (s3) treeAt(s3); }
    } else if (v < 0.75) {
      const horiz = rng() < 0.5;
      const half = horiz ? q.d / 2 - 0.5 : q.w / 2 - 0.5;
      for (let k = 0; k < 2; k++) {
        const off = (k === 0 ? -1 : 1) * half / 2;
        plan.pads.push({
          x: horiz ? q.cx : q.cx + off, z: horiz ? q.cz + off : q.cz,
          w: horiz ? q.w - 2 : half, d: horiz ? half : q.d - 2,
          surface: 'grass', color: pick(rng, CROPS)
        });
      }
      for (let k = 0; k < 4; k++) { const s = findSpot(q, 0.9, 0.9, 1); if (s) treeAt(s); }
    } else {
      for (let k = 0; k < 12; k++) { const s = findSpot(q, 0.9, 0.9, 1); if (s) treeAt(s); }
    }
  };

  const desert = (q) => {
    if (rng() < 0.35) {
      const w = rand(rng, 18, 30), d = rand(rng, 14, 24);
      const px = q.x0 + w / 2 + rng() * Math.max(0, q.w - w);
      const pz = q.z0 + d / 2 + rng() * Math.max(0, q.d - d);
      plan.pads.push({ x: px, z: pz, w: Math.min(w, q.w), d: Math.min(d, q.d), surface: 'dirt', color: '#b58f5a' });
    }
    if (rng() < 0.2) {
      const w = 8, d = 7;
      const s = findSpot(q, w / 2, d / 2, 2);
      if (s) {
        plan.buildings.push({ x: s.x, z: s.z, w, d, h: 3, y0: 0, color: '#c9a36a', roof: 'flat', roofColor: '#a88458', windows: false });
        for (let k = 0; k < 2; k++) { const c = findSpot(q, 0.6, 0.6, 0.8); if (c) addProp('crate', c.x, c.z, rng() * 1.5); }
      }
    }
    const nr = 3 + Math.floor(rng() * 3);
    for (let k = 0; k < nr; k++) {
      const sc = 0.7 + rng() * 1.3;
      const s = findSpot(q, sc, sc, 0.8);
      if (s) addProp('rock', s.x, s.z, rng() * 6.28, { scale: sc });
    }
    const nc = 5 + Math.floor(rng() * 5);
    for (let k = 0; k < nc; k++) {
      const s = findSpot(q, 0.5, 0.5, 1.5);
      if (s) addProp('cactus', s.x, s.z, rng() * 6.28, { scale: 0.8 + rng() * 0.5 });
    }
  };

  const facility = (q) => {
    const x0 = q.x0 + 1.5, x1 = q.x1 - 1.5, z0 = q.z0 + 1.5, z1 = q.z1 - 1.5;
    const midX = (x0 + x1) / 2, midZ = (z0 + z1) / 2;
    plan.pads.push({ x: midX, z: midZ, w: x1 - x0, d: z1 - z0, surface: 'concrete', color: '#6c7077' });
    const xNear = q.sx > 0 ? x0 : x1, xFar = q.sx > 0 ? x1 : x0;
    const zNear = q.sz > 0 ? z0 : z1, zFar = q.sz > 0 ? z1 : z0;
    for (let t = z0 + 1.5; t < z1; t += 3) {
      if (Math.abs(t - midZ) >= 4.5) addProp('fence', xNear, t, 0);
      addProp('fence', xFar, t, 0);
    }
    for (let t = x0 + 1.5; t < x1; t += 3) {
      if (Math.abs(t - midX) >= 4.5) addProp('fence', t, zNear, PI / 2);
      addProp('fence', t, zFar, PI / 2);
    }
    const I = { x0: x0 + 3, x1: x1 - 3, z0: z0 + 3, z1: z1 - 3 };
    const bunk = findSpot(I, 7, 5, 2);
    if (bunk) plan.buildings.push({ x: bunk.x, z: bunk.z, w: 14, d: 10, h: 4.5, y0: 0, color: '#70786a', roof: 'flat', roofColor: '#4f5560', windows: false });
    const hang = findSpot(I, 11, 7, 2);
    if (hang) plan.buildings.push({ x: hang.x, z: hang.z, w: 22, d: 14, h: 8, y0: 0, color: '#8a9199', roof: 'flat', roofColor: '#4f5560', windows: false });
    if (rng() < 0.5) {
      const hp = findSpot(I, 7, 7, 1);
      if (hp) {
        plan.pads.push({ x: hp.x, z: hp.z, w: 14, d: 14, surface: 'concrete', color: '#4f545c' });
        plan.marks.push({ x: hp.x - 2.2, z: hp.z, w: 0.8, d: 7, color: '#ffd60a' });
        plan.marks.push({ x: hp.x + 2.2, z: hp.z, w: 0.8, d: 7, color: '#ffd60a' });
        plan.marks.push({ x: hp.x, z: hp.z, w: 4.4, d: 0.8, color: '#ffd60a' });
      }
    }
    const rd = findSpot(I, 1.2, 1.2, 1); if (rd) addProp('radar', rd.x, rd.z, 0);
    for (let k = 0; k < 4; k++) { const s = findSpot(I, 0.6, 0.6, 0.8); if (s) addProp('crate', s.x, s.z, rng() * 1.5); }
    for (let k = 0; k < 3; k++) { const s = findSpot(I, 0.5, 0.5, 0.8); if (s) addProp(rng() < 0.3 ? 'barrelx' : 'barrel', s.x, s.z, 0); }
  };

  const FILL = { residential, commercial, downtown, industrial, rural, desert, facility };
  for (const q of quads) {
    if (river && q.sz > 0) park(q);
    else FILL[biomeId](q);
  }

  // ---------- Decoración junto a las carreteras ----------
  // Para el eje horizontal, el sistema (lat, lon) se gira 90° (rotación propia, no espejo).
  const mapLL = (axis, lat, lon, rot) => (axis === 'v' ? [lat, lon, rot] : [lon, -lat, rot + PI / 2]);

  const roadside = (axis) => {
    const hw = axis === 'v' ? hwV : hwH;
    const ho = axis === 'v' ? hwH : hwV;
    const hiway = axis === 'v' ? lv.highway : lh.highway;
    const lampStep = biome.lamp || (hiway ? 40 : 0);
    const blocked = (lon) => axis === 'v' && ((tunnel && lon > tunnel.z0 - 3) || (river && lon > river.z0 - 4 && lon < river.z1 + 4));
    const put = (type, lat, lon, rot, o) => {
      const m = mapLL(axis, lat, lon, rot);
      addProp(type, m[0], m[1], m[2], o);
    };
    for (const sz of [-1, 1]) {
      for (const side of [-1, 1]) {
        if (lampStep > 0) {
          for (let t = ho + 12; t < H - 4; t += lampStep) {
            const lon = sz * t;
            if (blocked(lon)) continue;
            put('pole', side * (hw + 1.4), lon, side > 0 ? PI : 0);
          }
        }
        if (hiway) continue;
        for (let t = ho + 8; t < H - 4; t += 15) {
          const lon = sz * t;
          if (blocked(lon)) continue;
          if (rng() < biome.treeP) put(rng() < 0.5 ? 'tree' : 'pine', side * (hw + 2.4), lon, rng() * 6.28, { scale: 0.8 + rng() * 0.4 });
        }
        if (biome.parkedP > 0) {
          for (let t = ho + 15.5; t < H - 5; t += 15) {
            const lon = sz * t;
            if (blocked(lon)) continue;
            if (rng() < biome.parkedP * 0.6) put('parked', side * (hw + 1.35), lon, rng() < 0.5 ? 0 : PI, { color: pick(rng, CAR_COLORS) });
          }
        }
      }
    }
  };

  // ---------- Obstáculos sobre la calzada (siempre dejan paso) ----------
  const roadObstacles = (axis) => {
    if (near) return;
    const hw = axis === 'v' ? hwV : hwH;
    const ho = axis === 'v' ? hwH : hwV;
    const hiway = axis === 'v' ? lv.highway : lh.highway;
    const put = (type, lat, lon, rot, o) => {
      const m = mapLL(axis, lat, lon, rot);
      addProp(type, m[0], m[1], m[2], Object.assign({ road: true }, o || {}));
    };
    for (const sz of [-1, 1]) {
      if (axis === 'v' && tunnel && sz > 0) continue;
      const from = ho + 8;
      const to = H - 6;
      const lon = sz * (from + rng() * (to - from));
      if (axis === 'v' && river && lon > river.z0 - 6 && lon < river.z1 + 6) continue;
      const r = rng();
      const s = rng(
