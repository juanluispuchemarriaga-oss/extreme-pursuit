import { rand, pick } from '../core/util.js';

// Rellenado de cada manzana según el bioma. Lo usa generator.js.
// Cada función recibe el contexto c = { rng, plan, biome, palette, roofs, claim, findSpot, addProp, treeAt }
// y el cuadrante q. Todas las coordenadas son locales al sector.

const PI = Math.PI;
export const CAR_COLORS = ['#d62828', '#f77f00', '#2a9d8f', '#1d70b8', '#e5e5e5', '#2b2d42', '#6a994e', '#c9c9c9', '#ffd60a'];
const CROPS = ['#c9b458', '#7fa650', '#5f8f3f', '#a8b84a'];

function residential(c, q) {
  const { rng, plan, biome, palette, roofs, claim, findSpot, addProp, treeAt } = c;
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
}

function commercial(c, q) {
  const { rng, plan, palette, claim, findSpot, addProp, treeAt } = c;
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
}

function downtown(c, q) {
  const { rng, plan, palette, claim, findSpot, treeAt } = c;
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
}

function industrial(c, q) {
  const { rng, plan, palette, claim, findSpot, addProp } = c;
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
    const ch = findSpot(q, 2.2, 2.2, 1); if (ch) addProp('chimney', ch.x, ch.z, 0);
    const s1 = findSpot(q, 2.4, 2.4, 1.5); if (s1) addProp('silo', s1.x, s1.z, 0);
    for (let k = 0; k < 4; k++) { const s = findSpot(q, 0.6, 0.6, 0.8); if (s) addProp('crate', s.x, s.z, rng() * 1.5); }
    for (let k = 0; k < 2; k++) { const s = findSpot(q, 0.5, 0.5, 0.8); if (s) addProp('barrelx', s.x, s.z, 0); }
  }
}

function rural(c, q) {
  const { rng, plan, palette, roofs, findSpot, addProp, treeAt } = c;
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
}

function desert(c, q) {
  const { rng, plan, findSpot, addProp } = c;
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
      for (let k = 0; k < 2; k++) { const cr = findSpot(q, 0.6, 0.6, 0.8); if (cr) addProp('crate', cr.x, cr.z, rng() * 1.5); }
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
}

function facility(c, q) {
  const { rng, plan, findSpot, addProp } = c;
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
}

export const FILL = { residential, commercial, downtown, industrial, rural, desert, facility };
// FIN
