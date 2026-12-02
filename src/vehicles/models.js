import * as THREE from 'three';

// Parte 1 de los modelos: constructor de geometría fusionada y carrocerías de turismo.
// Convención: el vehículo mira a +Z, ancho en X, altura en Y, origen en el suelo y en el centro.

export const PI = Math.PI;
export const GLASS = '#16212c';
export const DARK = '#1b1d22';

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
export const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false).toNonIndexed();

// ---------- Constructor de geometría fusionada ----------
export class Builder {
  constructor() {
    this.layers = {};
    this._m = new THREE.Matrix4();
    this._n = new THREE.Matrix3();
    this._v = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._c = new THREE.Color();
  }

  layer(name) {
    if (!this.layers[name]) this.layers[name] = { p: [], n: [], c: [] };
    return this.layers[name];
  }

  add(layerName, geo, color, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    const L = this.layer(layerName);
    this._e.set(rx, ry, rz, 'YXZ');
    this._q.setFromEuler(this._e);
    this._p.set(x, y, z);
    this._s.set(sx, sy, sz);
    this._m.compose(this._p, this._q, this._s);
    this._n.getNormalMatrix(this._m);
    this._c.set(color);
    const pa = geo.attributes.position;
    const na = geo.attributes.normal;
    for (let i = 0; i < pa.count; i++) {
      this._v.fromBufferAttribute(pa, i).applyMatrix4(this._m);
      L.p.push(this._v.x, this._v.y, this._v.z);
      this._v.fromBufferAttribute(na, i).applyMatrix3(this._n).normalize();
      L.n.push(this._v.x, this._v.y, this._v.z);
      L.c.push(this._c.r, this._c.g, this._c.b);
    }
  }

  box(layer, color, x, y, z, w, h, l, rx = 0, ry = 0, rz = 0) {
    this.add(layer, UNIT_BOX, color, x, y, z, w, h, l, rx, ry, rz);
  }

  cylX(layer, color, x, y, z, radius, len) {
    this.add(layer, UNIT_CYL, color, x, y, z, radius, len, radius, 0, 0, PI / 2);
  }

  cylY(layer, color, x, y, z, radius, len) {
    this.add(layer, UNIT_CYL, color, x, y, z, radius, len, radius);
  }

  cylZ(layer, color, x, y, z, radius, len) {
    this.add(layer, UNIT_CYL, color, x, y, z, radius, len, radius, PI / 2, 0, 0);
  }

  // Tronco de caja: base (wb x lb) y tapa (wt x lt) con centros zb y zt.
  hull(layer, color, o) {
    const L = this.layer(layer);
    const hb = o.wb / 2;
    const ht = o.wt / 2;
    const y0 = o.y0;
    const y1 = o.y0 + o.h;
    const zb = o.zb || 0;
    const zt = o.zt === undefined ? zb : o.zt;
    const b0 = [-hb, y0, zb - o.lb / 2], b1 = [hb, y0, zb - o.lb / 2];
    const b2 = [hb, y0, zb + o.lb / 2], b3 = [-hb, y0, zb + o.lb / 2];
    const t0 = [-ht, y1, zt - o.lt / 2], t1 = [ht, y1, zt - o.lt / 2];
    const t2 = [ht, y1, zt + o.lt / 2], t3 = [-ht, y1, zt + o.lt / 2];
    this._c.set(color);
    const quads = [
      [t0, t3, t2, t1], [b0, b1, b2, b3], [b3, b2, t2, t3],
      [b1, b0, t0, t1], [b2, b1, t1, t2], [b0, b3, t3, t0]
    ];
    for (const q of quads) {
      this._tri(L, q[0], q[1], q[2]);
      this._tri(L, q[0], q[2], q[3]);
    }
  }

  _tri(L, a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (const p of [a, b, c]) {
      L.p.push(p[0], p[1], p[2]);
      L.n.push(nx, ny, nz);
      L.c.push(this._c.r, this._c.g, this._c.b);
    }
  }

  geometry(name) {
    const L = this.layers[name];
    if (!L || L.p.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(L.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(L.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(L.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// ---------- Carrocerías de turismo ----------
export const CAR_SPECS = {
  hatch:   { r: 0.30, clr: 0.20, low: 0.46, cabL: 0.60, cabZ: -0.06, topL: 0.72, rake: 0.03, topW: 0.84, ww: 0.22 },
  sedan:   { r: 0.33, clr: 0.20, low: 0.50, cabL: 0.50, cabZ: -0.04, topL: 0.68, rake: 0.04, topW: 0.86, ww: 0.24 },
  coupe:   { r: 0.33, clr: 0.16, low: 0.50, cabL: 0.44, cabZ: -0.09, topL: 0.62, rake: 0.06, topW: 0.84, ww: 0.26 },
  super:   { r: 0.34, clr: 0.12, low: 0.55, cabL: 0.42, cabZ: 0.02,  topL: 0.56, rake: 0.08, topW: 0.80, ww: 0.30 },
  hyper:   { r: 0.35, clr: 0.11, low: 0.55, cabL: 0.40, cabZ: 0.00,  topL: 0.50, rake: 0.09, topW: 0.76, ww: 0.32 },
  muscle:  { r: 0.36, clr: 0.18, low: 0.52, cabL: 0.40, cabZ: -0.12, topL: 0.64, rake: 0.05, topW: 0.84, ww: 0.30 },
  suv:     { r: 0.40, clr: 0.30, low: 0.40, cabL: 0.66, cabZ: -0.07, topL: 0.90, rake: 0.02, topW: 0.90, ww: 0.32 },
  pickup:  { r: 0.42, clr: 0.32, low: 0.40, cabL: 0.36, cabZ: 0.12,  topL: 0.82, rake: 0.03, topW: 0.88, ww: 0.34, bed: true },
  race:    { r: 0.34, clr: 0.08, low: 0.50, cabL: 0.36, cabZ: 0.00,  topL: 0.55, rake: 0.08, topW: 0.70, ww: 0.34 },
  special: { r: 0.34, clr: 0.14, low: 0.50, cabL: 0.55, cabZ: -0.02, topL: 0.50, rake: 0.12, topW: 0.74, ww: 0.28 },
  monster: { r: 1.05, clr: 1.35, low: 0.45, cabL: 0.40, cabZ: 0.10,  topL: 0.80, rake: 0.03, topW: 0.88, ww: 0.90, bed: true, bw: 0.62, axles: true }
};

export function buildCar(b, v, f, spec) {
  const L = v.dim.len;
  const H = v.dim.hei;
  const W = v.dim.wid * (spec.bw || 1);
  const clr = spec.clr;
  const bodyH = H - clr;
  const lowH = bodyH * spec.low;
  const cabH = bodyH - lowH;
  const yTop = clr + lowH;
  const paint = v.color;
  const acc = v.accent;

  const lowTopL = L * 0.90;
  const lowTopZ = -L * 0.03;
  b.hull('body', paint, { wb: W, lb: L, zb: 0, wt: W * 0.94, lt: lowTopL, zt: lowTopZ, y0: clr, h: lowH });

  const cl = L * spec.cabL;
  const zc = L * spec.cabZ;
  const cw = W * 0.9;
  const ctl = cl * spec.topL;
  const ctz = zc - L * spec.rake;
  const ctw = cw * spec.topW;
  b.hull('body', GLASS, { wb: cw, lb: cl, zb: zc, wt: ctw, lt: ctl, zt: ctz, y0: yTop, h: cabH });
  const yRoof = yTop + cabH;
  b.box('body', paint, 0, yRoof + 0.02, ctz, ctw + 0.03, 0.05, ctl + 0.03);

  const cabFront = zc + cl / 2;
  const cabRear = zc - cl / 2;
  const topFront = lowTopZ + lowTopL / 2;
  const topRear = lowTopZ - lowTopL / 2;

  const frontZ = (t) => L * (0.5 - 0.08 * t);
  const rearZ = (t) => -L * (0.5 - 0.02 * t);
  const sideX = (t) => (W / 2) * (1 - 0.06 * t);

  // Parachoques
  b.box('body', DARK, 0, clr + 0.14, L / 2 - 0.05, W * 0.98, 0.2, 0.16);
  b.box('body', DARK, 0, clr + 0.14, -L / 2 + 0.05, W * 0.98, 0.2, 0.16);

  // Faros delanteros
  const hy = clr + lowH * 0.74;
  const hz = frontZ(0.74) + 0.03;
  if (f.headStyle === 'strip') {
    b.box('head', '#ffffff', 0, hy, hz, W * 0.74, 0.07, 0.06);
  } else if (f.headStyle === 'quad') {
    for (const sx of [-1, 1]) {
      b.box('head', '#ffffff', sx * W * 0.38, hy, hz, W * 0.1, lowH * 0.22, 0.06);
      b.box('head', '#ffffff', sx * W * 0.27, hy, hz, W * 0.1, lowH * 0.22, 0.06);
    }
  } else {
    for (const sx of [-1, 1]) b.box('head', '#ffffff', sx * W * 0.34, hy, hz, W * 0.2, lowH * 0.26, 0.06);
  }
  if (v.engine !== 'ev') b.box('body', DARK, 0, clr + lowH * 0.38, frontZ(0.38) + 0.02, W * 0.46, lowH * 0.3, 0.05);

  // Luces traseras
  const ty = clr + lowH * 0.76;
  const tz = rearZ(0.76) - 0.03;
  if (f.headStyle === 'strip') {
    b.box('tail', '#ff2020', 0, ty, tz, W * 0.8, 0.08, 0.06);
  } else {
    for (const sx of [-1, 1]) b.box('tail', '#ff2020', sx * W * 0.34, ty, tz, W * 0.2, lowH * 0.24, 0.06);
  }

  // Alerón
  const sz = -L * 0.46;
  switch (f.spoiler) {
    case 'lip':
      b.box('body', paint, 0, yTop + 0.03, sz, W * 0.8, 0.05, 0.22);
      break;
    case 'duck':
      b.box('body', paint, 0, yTop + 0.07, sz, W * 0.92, 0.08, 0.26, -0.25);
      break;
    case 'wing':
    case 'big': {
      const hh = f.spoiler === 'big' ? 0.42 : 0.28;
      for (const sx of [-1, 1]) {
        b.box('body', DARK, sx * W * 0.3, yTop + hh / 2, sz, 0.06, hh, 0.1);
        b.box('body', acc, sx * W * 0.48, yTop + hh + 0.06, sz, 0.04, 0.16, 0.42);
      }
      b.box('body', acc, 0, yTop + hh + 0.03, sz, W * 0.96, 0.05, 0.4);
      break;
    }
    default:
      break;
  }

  // Toma de aire en el capó
  if (f.scoop && !spec.bed) {
    const hzC = (cabFront + topFront) / 2;
    b.box('body', DARK, 0, yTop + 0.05, hzC, W * 0.22, 0.1, L * 0.12);
  }

  // Franjas
  if (f.stripes === 'center' || f.stripes === 'dual') {
    const xs = f.stripes === 'center' ? [0] : [-0.18, 0.18];
    for (const x of xs) {
      const hoodL = topFront - cabFront;
      if (hoodL > 0.3) b.box('body', acc, x, yTop + 0.006, (topFront + cabFront) / 2, 0.26, 0.012, hoodL);
      const trL = cabRear - topRear;
      if (trL > 0.3) b.box('body', acc, x, yTop + 0.006, (cabRear + topRear) / 2, 0.26, 0.012, trL);
      b.box('body', acc, x, yRoof + 0.048, ctz, 0.26, 0.012, ctl + 0.03);
    }
  } else if (f.stripes === 'side') {
    for (const sx of [-1, 1]) {
      b.box('body', acc, sx * (sideX(0.45) + 0.006), clr + lowH * 0.45, 0, 0.012, 0.1, L * 0.5);
    }
  }

  // Espejos
  if (!spec.axles) {
    for (const sx of [-1, 1]) {
      b.box('body', paint, sx * (cw / 2 + 0.08), yTop + cabH * 0.25, cabFront - 0.2, 0.12, 0.1, 0.18);
    }
  }

  // Escapes
  if (f.exhaust > 0) {
    const xs = f.exhaust === 4 ? [-0.32, -0.2, 0.2, 0.32] : [-0.28, 0.28];
    for (const k of xs) b.cylZ('body', '#9aa0a6', k * W, clr + 0.12, -L / 2 + 0.02, 0.06, 0.16);
  }

  // Baca, barra de luces y rueda de repuesto
  if (f.rack) {
    for (const sx of [-1, 1]) b.box('body', DARK, sx * ctw * 0.4, yRoof + 0.085, ctz, 0.04, 0.08, ctl * 0.8);
    for (const k of [-1, 1]) b.box('body', DARK, 0, yRoof + 0.085, ctz + k * ctl * 0.3, ctw * 0.85, 0.04, 0.05);
  }
  if (f.lightbar) b.box('head', '#ffffff', 0, yRoof + 0.1, ctz + ctl / 2 - 0.12, ctw * 0.8, 0.07, 0.1);
  if (f.spare) b.cylZ('body', DARK, 0, clr + lowH * 0.8, -L / 2 - 0.1, 0.36, 0.2);

  // Caja de la pickup
  if (spec.bed) {
    const bl = cabRear - topRear;
    const bz = (cabRear + topRear) / 2;
    b.box('body', DARK, 0, yTop + 0.012, bz, W * 0.82, 0.02, bl);
    for (const sx of [-1, 1]) b.box('body', paint, sx * W * 0.455, yTop + 0.16, bz, 0.05, 0.32, bl);
    b.box('body', paint, 0, yTop + 0.16, topRear + 0.03, W * 0.9, 0.32, 0.05);
    b.box('body', paint, 0, yTop + 0.16, cabRear, W * 0.9, 0.32, 0.05);
  }

  // Ruedas
  const fz = L * 0.31;
  const wx = spec.bw ? v.dim.wid / 2 - spec.ww / 2 : W / 2 - spec.ww / 2 + 0.03;
  if (spec.axles) {
    for (const k of [-1, 1]) {
      b.box('body', DARK, 0, spec.r, k * fz, v.dim.wid - spec.ww * 1.4, 0.25, 0.25);
      for (const sx of [-1, 1]) b.box('body', '#c9a227', sx * (wx - spec.ww * 0.7), spec.r + 0.3, k * fz, 0.12, 0.9, 0.12);
    }
  }

  return {
    wheels: [
      { x: wx, z: fz, r: spec.r, w: spec.ww, front: true },
      { x: -wx, z: fz, r: spec.r, w: spec.ww, front: true },
      { x: wx, z: -fz, r: spec.r, w: spec.ww, front: false },
      { x: -wx, z: -fz, r: spec.r, w: spec.ww, front: false }
    ],
    lightZ: L / 2,
    beamWidth: Math.max(0.8, W / 1.85),
    roof: { y: yRoof + 0.05, z: ctz, w: ctw, l: ctl },
    side: { x: W / 2, y: clr + lowH * 0.45, h: lowH * 0.5, z: 0, len: L * 0.5 }
  };
}
// FIN
