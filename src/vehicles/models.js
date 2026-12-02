import { GLASS, DARK } from './model-bodies.js';

// Parte 2 de los modelos: monoplaza, buggy, furgonetas/autobús/camión, motos y tuk-tuk.
// Cada función devuelve { wheels, lightZ, beamWidth, roof, side, ... }.

// ---------- Monoplaza de Fórmula ----------
export function buildFormula(b, v, f) {
  const L = v.dim.len, W = v.dim.wid, H = v.dim.hei;
  const paint = v.color, acc = v.accent;
  const r = 0.34, ww = 0.36;

  b.hull('body', paint, { wb: W * 0.34, lb: L * 0.55, zb: -L * 0.02, wt: W * 0.26, lt: L * 0.5, zt: -L * 0.02, y0: 0.12, h: 0.42 });
  b.hull('body', paint, { wb: W * 0.22, lb: L * 0.34, zb: L * 0.33, wt: W * 0.08, lt: L * 0.2, zt: L * 0.40, y0: 0.14, h: 0.22 });
  b.hull('body', paint, { wb: W * 0.2, lb: L * 0.3, zb: -L * 0.22, wt: W * 0.1, lt: L * 0.2, zt: -L * 0.25, y0: 0.5, h: 0.4 });
  for (const s of [-1, 1]) b.box('body', paint, s * W * 0.26, 0.3, -L * 0.05, W * 0.18, 0.32, L * 0.3);
  b.box('body', DARK, 0, 0.6, L * 0.04, W * 0.12, 0.1, 0.5);
  b.box('body', DARK, 0, 0.84, L * 0.1, 0.06, 0.06, 0.5);
  b.box('body', DARK, 0, 0.7, L * 0.2, 0.06, 0.28, 0.06);
  // Alerones
  b.box('body', acc, 0, 0.12, L * 0.5 - 0.1, W * 0.98, 0.05, 0.35);
  for (const s of [-1, 1]) b.box('body', acc, s * W * 0.49, 0.2, L * 0.5 - 0.1, 0.04, 0.2, 0.36);
  b.box('body', acc, 0, H - 0.06, -L * 0.46, W * 0.8, 0.06, 0.4);
  for (const s of [-1, 1]) {
    b.box('body', acc, s * W * 0.4, H - 0.14, -L * 0.46, 0.04, 0.3, 0.42);
    b.box('body', DARK, s * W * 0.08, H * 0.7, -L * 0.45, 0.05, H * 0.5, 0.08);
  }
  // Brazos de suspensión
  for (const k of [-1, 1]) b.box('body', DARK, 0, 0.3, k * L * 0.31, W * 0.9, 0.05, 0.08);
  b.box('head', '#ffffff', 0, 0.28, L * 0.5 - 0.04, 0.16, 0.06, 0.05);
  b.box('tail', '#ff2020', 0, H - 0.2, -L * 0.46 - 0.22, 0.3, 0.07, 0.05);

  const wx = W / 2 - ww / 2;
  return {
    wheels: [
      { x: wx, z: L * 0.32, r, w: ww, front: true },
      { x: -wx, z: L * 0.32, r, w: ww, front: true },
      { x: wx, z: -L * 0.30, r, w: ww, front: false },
      { x: -wx, z: -L * 0.30, r, w: ww, front: false }
    ],
    lightZ: L / 2,
    beamWidth: 0.7,
    roof: { y: 0.9, z: 0, w: 0.4, l: 0.5 },
    side: { x: W * 0.35, y: 0.3, h: 0.2, z: -L * 0.05, len: L * 0.3 }
  };
}

// ---------- Buggy / Trophy / Dakar ----------
export function buildBuggy(b, v, f) {
  const L = v.dim.len, W = v.dim.wid, H = v.dim.hei;
  const paint = v.color, acc = v.accent;
  const r = 0.42, ww = 0.4;

  b.box('body', DARK, 0, 0.42, 0, W * 0.62, 0.12, L * 0.78);
  b.hull('body', paint, { wb: W * 0.6, lb: L * 0.3, zb: L * 0.3, wt: W * 0.5, lt: L * 0.22, zt: L * 0.3, y0: 0.45, h: 0.35 });
  b.box('body', paint, 0, 0.66, -L * 0.32, W * 0.5, 0.45, L * 0.28);
  for (const s of [-1, 1]) b.box('body', DARK, s * W * 0.15, 0.72, -0.1, W * 0.18, 0.4, 0.3);
  // Jaula antivuelco
  const rollH = H - 0.55;
  for (const sx of [-1, 1]) {
    for (const zz of [0.25, -0.5]) b.box('body', acc, sx * W * 0.3, 0.5 + rollH / 2, zz, 0.07, rollH, 0.07);
    b.box('body', acc, sx * W * 0.3, H - 0.05, -0.12, 0.07, 0.07, 0.82);
  }
  b.box('body', acc, 0, H - 0.05, 0.25, W * 0.6, 0.07, 0.07);
  b.box('body', acc, 0, H - 0.05, -0.5, W * 0.6, 0.07, 0.07);
  b.box('body', DARK, 0, 0.5, L / 2 - 0.05, W * 0.6, 0.08, 0.1);
  for (const sx of [-1, 1]) b.box('head', '#ffffff', sx * W * 0.2, 0.62, L * 0.45 + 0.02, 0.22, 0.14, 0.06);
  b.box('head', '#ffffff', 0, H + 0.03, 0.25, W * 0.5, 0.08, 0.1);
  b.box('tail', '#ff2020', 0, 0.8, -L * 0.46, W * 0.4, 0.1, 0.05);
  if (f.stripes !== 'none') for (const sx of [-1, 1]) b.box('body', acc, sx * (W * 0.3 + 0.01), 0.58, L * 0.3, 0.012, 0.16, L * 0.3);

  const wx = W / 2 - ww / 2;
  for (const k of [-1, 1]) b.box('body', DARK, 0, 0.42, k * L * 0.32, W * 0.75, 0.07, 0.1);
  return {
    wheels: [
      { x: wx, z: L * 0.32, r, w: ww, front: true },
      { x: -wx, z: L * 0.32, r, w: ww, front: true },
      { x: wx, z: -L * 0.30, r, w: ww, front: false },
      { x: -wx, z: -L * 0.30, r, w: ww, front: false }
    ],
    lightZ: L / 2,
    beamWidth: 1.1,
    roof: { y: H, z: -0.12, w: W * 0.5, l: 0.6 },
    side: { x: W * 0.3, y: 0.58, h: 0.25, z: L * 0.1, len: L * 0.3 }
  };
}

// ---------- Furgoneta, autobús y camión ----------
export function buildBoxy(b, v, f) {
  const L = v.dim.len, W = v.dim.wid, H = v.dim.hei, k = v.body;
  const paint = v.color, acc = v.accent;
  const r = k === 'van' ? 0.38 : k === 'bus' ? 0.52 : 0.55;
  const ww = k === 'van' ? 0.26 : 0.36;
  const clr = k === 'van' ? 0.28 : 0.38;
  const wx = W / 2 - ww / 2 + 0.02;
  const meta = { wheels: [], lightZ: L / 2, beamWidth: 1.2 };
  const pushWheels = (zf, zr) => {
    meta.wheels.push(
      { x: wx, z: zf, r, w: ww, front: true }, { x: -wx, z: zf, r, w: ww, front: true },
      { x: wx, z: zr, r, w: ww, front: false }, { x: -wx, z: zr, r, w: ww, front: false }
    );
  };

  if (k === 'van' || k === 'bus') {
    const bodyH = H - clr;
    b.hull('body', paint, { wb: W, lb: L, zb: 0, wt: W * 0.97, lt: L * 0.95, zt: -L * 0.02, y0: clr, h: bodyH });
    const sideXm = (W / 2) * 0.985;
    // Parabrisas
    b.box('body', GLASS, 0, clr + bodyH * 0.72, L * 0.4676 + 0.015, W * 0.86, bodyH * 0.34, 0.06);
    if (k === 'van') {
      for (const sx of [-1, 1]) b.box('body', GLASS, sx * (sideXm + 0.005), clr + bodyH * 0.72, L * 0.28, 0.05, bodyH * 0.28, L * 0.2);
      b.box('body', GLASS, 0, clr + bodyH * 0.72, -L * 0.4676 - 0.015, W * 0.7, bodyH * 0.28, 0.06);
      pushWheels(L * 0.31, -L * 0.31);
    } else {
      for (const sx of [-1, 1]) b.box('body', GLASS, sx * (sideXm + 0.005), clr + bodyH * 0.62, -L * 0.02, 0.05, bodyH * 0.34, L * 0.86);
      b.box('body', GLASS, 0, clr + bodyH * 0.72, -L * 0.4676 - 0.015, W * 0.8, bodyH * 0.3, 0.06);
      b.box('body', '#cfd3d8', 0, H + 0.12, -L * 0.1, W * 0.6, 0.24, L * 0.2);
      b.box('head', '#ffb703', 0, H - 0.25, L * 0.4676 + 0.04, W * 0.5, 0.14, 0.04);
      pushWheels(L * 0.32, -L * 0.28);
    }
    for (const sx of [-1, 1]) b.box('body', acc, sx * (W / 2 + 0.006), clr + bodyH * 0.25, 0, 0.02, bodyH * 0.1, L * 0.96);
    b.box('body', DARK, 0, clr + 0.14, L / 2 - 0.04, W * 0.98, 0.2, 0.14);
    b.box('body', DARK, 0, clr + 0.14, -L / 2 + 0.04, W * 0.98, 0.2, 0.14);
    for (const sx of [-1, 1]) {
      b.box('head', '#ffffff', sx * W * 0.38, clr + bodyH * 0.2, L / 2 + 0.01, W * 0.16, 0.16, 0.05);
      b.box('tail', '#ff2020', sx * W * 0.4, clr + bodyH * 0.3, -L / 2 - 0.01, W * 0.12, 0.3, 0.05);
    }
    meta.roof = { y: H, z: -L * 0.05, w: W * 0.6, l: L * 0.4 };
    meta.side = { x: W / 2, y: clr + bodyH * 0.4, h: bodyH * 0.25, z: -L * 0.05, len: L * 0.4 };
    return meta;
  }

  // Camión: cabina + caja
  const fire = v.name === 'Camión Bomberos';
  const cash = v.name === 'Camión Blindado Cash';
  const cabL = 2.3;
  const cabZ = L / 2 - cabL / 2;
  const cabH = H * 0.58;
  const cargoL = L - cabL - 0.2;
  const cargoZ = -L / 2 + cargoL / 2;
  const cargoH = H - clr - 0.35;
  const cargoColor = fire ? paint : cash ? '#3b424a' : acc;

  b.box('body', DARK, 0, clr + 0.1, 0, W * 0.78, 0.25, L * 0.96);
  b.hull('body', paint, { wb: W, lb: cabL, zb: cabZ, wt: W * 0.96, lt: cabL * 0.8, zt: cabZ - 0.1, y0: clr + 0.25, h: cabH });
  b.box('body', GLASS, 0, clr + 0.25 + cabH * 0.72, L / 2 - 0.22, W * 0.84, cabH * 0.3, 0.06);
  for (const sx of [-1, 1]) b.box('body', GLASS, sx * (W / 2 * 0.97), clr + 0.25 + cabH * 0.68, cabZ - 0.1, 0.05, cabH * 0.32, cabL * 0.4);
  b.box('body', cargoColor, 0, clr + 0.35 + cargoH / 2, cargoZ, W * 0.98, cargoH, cargoL);
  b.box('body', DARK, 0, clr + 0.15, L / 2 - 0.05, W * 0.98, 0.22, 0.14);
  for (const sx of [-1, 1]) {
    b.box('head', '#ffffff', sx * W * 0.36, clr + 0.5, L / 2 + 0.01, W * 0.18, 0.18, 0.05);
    b.box('tail', '#ff2020', sx * W * 0.38, clr + 0.6, -L / 2 - 0.01, W * 0.14, 0.2, 0.05);
  }
  if (cash) {
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
      b.box('body', DARK, sx * (W / 2 + 0.01), clr + 0.35 + cargoH * 0.6, cargoZ - cargoL * 0.28 + i * cargoL * 0.28, 0.02, 0.14, 0.5);
    }
  }
  pushWheels(L / 2 - 1.3, -L / 2 + 1.5);
  meta.roof = { y: H, z: cargoZ, w: W * 0.7, l: cargoL };
  meta.side = { x: W / 2, y: clr + 0.35 + cargoH * 0.45, h: cargoH * 0.3, z: cargoZ, len: cargoL * 0.7 };
  meta.cargoL = cargoL;
  return meta;
}

// ---------- Motocicletas ----------
export function buildMoto(b, v, f) {
  const L = v.dim.len;
  const paint = v.color, acc = v.accent;
  const sport = v.category === 'moto_sport';
  const chopper = v.name === 'Chopper Custom';
  const r = sport ? 0.31 : 0.33;
  const ww = 0.17;
  const fz = L * (chopper ? 0.40 : 0.34);
  const rz = -L * 0.34;

  b.box('body', DARK, 0, 0.42, 0.0, 0.26, 0.3, 0.5);
  b.hull('body', paint, { wb: 0.3, lb: 0.55, zb: 0.18, wt: 0.24, lt: 0.45, zt: 0.18, y0: 0.62, h: 0.24 });
  b.box('body', DARK, 0, 0.68, -0.3, 0.26, 0.1, 0.6);
  b.hull('body', paint, { wb: 0.22, lb: 0.5, zb: -0.62, wt: 0.12, lt: 0.3, zt: -0.7, y0: 0.66, h: 0.2 });
  b.box('body', DARK, 0, 0.36, -0.35, 0.12, 0.08, 0.7);
  const rake = chopper ? -0.7 : -0.35;
  for (const sx of [-1, 1]) {
    b.box('body', '#b8bec6', sx * 0.09, 0.55, fz - 0.12, 0.05, chopper ? 1.05 : 0.75, 0.06, rake);
  }
  b.box('body', DARK, 0, 0.98, fz - 0.28, 0.7, 0.04, 0.04);
  if (sport) {
    b.hull('body', paint, { wb: 0.42, lb: 0.6, zb: fz - 0.1, wt: 0.2, lt: 0.35, zt: fz - 0.2, y0: 0.6, h: 0.38 });
    b.box('body', GLASS, 0, 1.02, fz - 0.28, 0.3, 0.2, 0.03, -0.5);
    b.box('head', '#ffffff', 0, 0.78, fz + 0.2, 0.22, 0.12, 0.05);
  } else {
    b.box('head', '#ffffff', 0, 0.84, fz - 0.14, 0.2, 0.2, 0.12);
  }
  b.cylZ('body', '#9aa0a6', 0.17, 0.32, -0.45, 0.06, 0.6);
  b.box('tail', '#ff2020', 0, 0.74, rz - 0.12, 0.16, 0.08, 0.06);
  if (f.stripes !== 'none') b.box('body', acc, 0, 0.875, 0.18, 0.1, 0.012, 0.45);

  return {
    wheels: [
      { x: 0, z: fz, r, w: ww, front: true },
      { x: 0, z: rz, r, w: ww, front: false }
    ],
    wheelsInBody: true,
    lightZ: fz,
    beamWidth: 0.5,
    roof: { y: 1.0, z: 0, w: 0.3, l: 0.5 },
    side: { x: 0.15, y: 0.5, h: 0.2, z: 0, len: 0.5 }
  };
}

// ---------- Tuk-tuk ----------
export function buildTuk(b, v, f) {
  const L = v.dim.len, W = v.dim.wid, H = v.dim.hei;
  const paint = v.color, acc = v.accent;
  const r = 0.28, ww = 0.16;

  b.hull('body', paint, { wb: W * 0.95, lb: L * 0.62, zb: -L * 0.12, wt: W * 0.9, lt: L * 0.6, zt: -L * 0.12, y0: 0.25, h: 0.55 });
  b.hull('body', paint, { wb: W * 0.5, lb: L * 0.3, zb: L * 0.22, wt: W * 0.36, lt: L * 0.22, zt: L * 0.2, y0: 0.3, h: 0.7 });
  for (const sx of [-1, 1]) for (const zz of [L * 0.12, -L * 0.42]) {
    b.box('body', DARK, sx * W * 0.43, 1.2, zz, 0.05, 0.85, 0.05);
  }
  b.box('body', acc, 0, H - 0.04, -L * 0.1, W * 1.0, 0.07, L * 0.62);
  b.box('body', GLASS, 0, 1.1, L * 0.2, W * 0.6, 0.5, 0.04, -0.3);
  b.box('body', DARK, 0, 0.9, -L * 0.2, W * 0.7, 0.14, 0.4);
  b.box('head', '#ffffff', 0, 0.55, L * 0.33 + 0.02, 0.22, 0.14, 0.05);
  for (const sx of [-1, 1]) b.box('tail', '#ff2020', sx * W * 0.38, 0.55, -L * 0.43 - 0.01, 0.12, 0.12, 0.05);

  const wx = W / 2 - 0.08;
  return {
    wheels: [
      { x: 0, z: L * 0.36, r, w: ww, front: true },
      { x: wx, z: -L * 0.3, r, w: ww, front: false },
      { x: -wx, z: -L * 0.3, r, w: ww, front: false }
    ],
    lightZ: L * 0.36,
    beamWidth: 0.7,
    roof: { y: H, z: -L * 0.1, w: W * 0.7, l: L * 0.4 },
    side: { x: W * 0.45, y: 0.5, h: 0.3, z: -L * 0.12, len: L * 0.4 }
  };
}
// FIN
