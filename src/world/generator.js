import { CONFIG } from '../core/config.js';
import { mulberry32, rand, pick } from '../core/util.js';
import { BIOMES, pickBiome } from './biomes.js';
import { FILL, CAR_COLORS } from './gen-biomes.js';

// Generador de sectores. PURO: no usa THREE ni el DOM. Misma semilla = mismo sector.
// Las manzanas de cada bioma se rellenan en gen-biomes.js.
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

  const ctx = { rng, plan, biome, palette, roofs, claim, findSpot, addProp, treeAt };
  for (const q of quads) {
    if (river && q.sz > 0) park(q);
    else FILL[biomeId](ctx, q);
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
      const s = rng() < 0.5 ? -1 : 1;
      if (r < 0.12) {
        const count = hiway ? 3 : 2;
        for (let k = 0; k < count; k++) put('barrier', s * (hw - 1.6 - 3 * k), lon, PI / 2);
        for (let k = 0; k < 2; k++) {
          put('cone', s * 0.4, lon + 3 + 3 * k, 0);
          put('cone', s * 0.4, lon - 3 - 3 * k, 0);
        }
      } else if (r < 0.24) {
        put('parked', s * (1.5 + rng() * (hw - 4)), lon, rng() * 0.8 - 0.4, { color: pick(rng, CAR_COLORS) });
      } else if (r < 0.34) {
        const lat0 = rand(rng, -(hw - 3), hw - 3);
        for (let k = 0; k < 5; k++) put('cone', lat0 + rand(rng, -1.6, 1.6), lon + rand(rng, -1.6, 1.6), 0);
      } else if (r < 0.40) {
        const lat0 = rand(rng, -(hw - 3), hw - 3);
        for (let k = 0; k < 3; k++) put(rng() < 0.35 ? 'barrelx' : 'barrel', lat0 + rand(rng, -1.5, 1.5), lon + rand(rng, -1.5, 1.5), 0);
        for (let k = 0; k < 2; k++) put('crate', lat0 + rand(rng, -2, 2), lon + rand(rng, -2, 2), rng() * 1.5);
      }
    }
  };

  roadside('v');
  roadside('h');
  roadObstacles('v');
  roadObstacles('h');
  return plan;
}

// Devuelve una lista de errores (vacía = todo correcto).
export function validatePlans(seed, propTypes, range = 4) {
  const errors = [];
  const fin = (n) => Number.isFinite(n);
  for (let i = -range; i <= range; i++) {
    for (let j = -range; j <= range; j++) {
      const p = generateChunk(seed, i, j);
      const tag = 'sector(' + i + ',' + j + ') semilla ' + seed;
      if (p.props.length > 900) errors.push(tag + ': demasiados objetos (' + p.props.length + ')');
      for (const b of p.buildings) {
        if (![b.x, b.z, b.w, b.d, b.h].every(fin)) { errors.push(tag + ': edificio con valores no válidos'); continue; }
        if (b.y0 !== 0) continue;
        if (b.x - b.w / 2 < p.hwV && b.x + b.w / 2 > -p.hwV) errors.push(tag + ': edificio sobre la carretera vertical');
        if (b.z - b.d / 2 < p.hwH && b.z + b.d / 2 > -p.hwH) errors.push(tag + ': edificio sobre la carretera horizontal');
        if (Math.abs(b.x) + b.w / 2 > H - 1 || Math.abs(b.z) + b.d / 2 > H - 1) errors.push(tag + ': edificio fuera del sector');
      }
      for (const pad of p.pads) {
        if (![pad.x, pad.z, pad.w, pad.d].every(fin)) errors.push(tag + ': pad no válido');
        else if (pad.x - pad.w / 2 < p.hwV && pad.x + pad.w / 2 > -p.hwV) errors.push(tag + ': pad sobre la carretera vertical');
        else if (pad.z - pad.d / 2 < p.hwH && pad.z + pad.d / 2 > -p.hwH) errors.push(tag + ': pad sobre la carretera horizontal');
      }
      for (const pr of p.props) {
        if (!propTypes[pr.type]) { errors.push(tag + ': tipo de objeto desconocido "' + pr.type + '"'); continue; }
        if (![pr.x, pr.z, pr.rot, pr.scale].every(fin)) { errors.push(tag + ': objeto con valores no válidos'); continue; }
        const onV = Math.abs(pr.x) < p.hwV;
        const onH = Math.abs(pr.z) < p.hwH;
        if (pr.road) {
          if (onV && !onH) { if (Math.abs(pr.z) < p.hwH + 6) errors.push(tag + ': obstáculo dentro del cruce'); }
          else if (onH && !onV) { if (Math.abs(pr.x) < p.hwV + 6) errors.push(tag + ': obstáculo dentro del cruce'); }
          else errors.push(tag + ': obstáculo de calzada fuera de la calzada');
        } else if (Math.abs(pr.x) < p.hwV + 0.3 || Math.abs(pr.z) < p.hwH + 0.3) {
          errors.push(tag + ': objeto "' + pr.type + '" sobre la carretera');
        }
      }
    }
  }
  return errors;
}
// FIN
