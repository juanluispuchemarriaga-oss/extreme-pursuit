import * as THREE from 'three';

// Constructor de geometría fusionada, tipos de objeto y campos instanciados.
// Convención de props: miran a +Z, ancho en X, origen en el suelo (igual que los vehículos).

const PI = Math.PI;
const _rgbCache = new Map();

function rgb(col) {
  if (col && col.isColor) return [col.r, col.g, col.b];
  let v = _rgbCache.get(col);
  if (!v) {
    const c = new THREE.Color(col);
    v = [c.r, c.g, c.b];
    _rgbCache.set(col, v);
  }
  return v;
}

export class GeoBuilder {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.ox = 0;
    this.oz = 0;
  }

  setOffset(ox, oz) {
    this.ox = ox;
    this.oz = oz;
  }

  tri(a, b, c, col) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    const k = rgb(col);
    const pts = [a, b, c];
    for (let i = 0; i < 3; i++) {
      const q = pts[i];
      this.p.push(q[0] + this.ox, q[1], q[2] + this.oz);
      this.n.push(nx, ny, nz);
      this.c.push(k[0], k[1], k[2]);
    }
  }

  quad(a, b, c, d, col) {
    this.tri(a, b, c, col);
    this.tri(a, c, d, col);
  }

  // Rectángulo horizontal mirando hacia arriba.
  flat(col, x0, x1, z0, z1, y) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1);
    const az = Math.min(z0, z1), bz = Math.max(z0, z1);
    this.quad([ax, y, az], [ax, y, bz], [bx, y, bz], [bx, y, az], col);
  }

  // Quad vertical sobre el segmento a->b. La normal es (-dz, 0, dx).
  vquad(col, ax, az, bx, bz, y0, y1) {
    this.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], col);
  }

  box(col, x, y0, z, w, h, d, ry = 0, topCol = null) {
    const hw = w / 2, hd = d / 2;
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c];
    const y1 = y0 + h;
    const b0 = P(-hw, y0, -hd), b1 = P(hw, y0, -hd), b2 = P(hw, y0, hd), b3 = P(-hw, y0, hd);
    const t0 = P(-hw, y1, -hd), t1 = P(hw, y1, -hd), t2 = P(hw, y1, hd), t3 = P(-hw, y1, hd);
    this.quad(t0, t3, t2, t1, topCol || col);
    this.quad(b3, b2, t2, t3, col);
    this.quad(b1, b0, t0, t1, col);
    this.quad(b2, b1, t1, t2, col);
    this.quad(b0, b3, t3, t0, col);
  }

  cyl(col, x, y0, z, rb, rt, h, seg = 8, topCol = null) {
    const y1 = y0 + h;
    for (let k = 0; k < seg; k++) {
      const a0 = (k / seg) * PI * 2;
      const a1 = ((k + 1) / seg) * PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p0 = [x + rb * c0, y0, z + rb * s0];
      const p1 = [x + rb * c1, y0, z + rb * s1];
      const q0 = [x + rt * c0, y1, z + rt * s0];
      const q1 = [x + rt * c1, y1, z + rt * s1];
      this.quad(p0, q0, q1, p1, col);
      if (rt > 0.001) this.tri([x, y1, z], q1, q0, topCol || col);
    }
  }

  // Tejado a dos aguas. Si alongX, la cumbrera va a lo largo de X.
  gable(col, x, y0, z, w, d, h, alongX = true) {
    let ry = 0;
    if (!alongX) { const t = w; w = d; d = t; ry = PI / 2; }
    const c = Math.cos(ry), s = Math.sin(ry);
    const hw = w / 2, hd = d / 2;
    const P = (lx, y, lz) => [x + lx * c + lz * s, y, z - lx * s + lz * c];
    this.quad(P(-hw, y0, hd), P(hw, y0, hd), P(hw, y0 + h, 0), P(-hw, y0 + h, 0), col);
    this.quad(P(hw, y0, -hd), P(-hw, y0, -hd), P(-hw, y0 + h, 0), P(hw, y0 + h, 0), col);
    this.tri(P(hw, y0, hd), P(hw, y0, -hd), P(hw, y0 + h, 0), col);
    this.tri(P(-hw, y0, -hd), P(-hw, y0, hd), P(-hw, y0 + h, 0), col);
  }

  geometry() {
    if (this.p.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// ---------- Tipos de objeto ----------
// shape: 'circle' (r) | 'box' (hx, hz). destroyable + breakSpeed: se rompe si la "potencia" del choque lo supera.
// tint: usa color de instancia (la geometría base va en blanco). tints: colores posibles.
const W = '#ffffff';
const CAR_TINTS = ['#d62828', '#f77f00', '#2a9d8f', '#1d70b8', '#e5e5e5', '#2b2d42', '#6a994e', '#c9c9c9', '#ffd60a'];

export const PROP_TYPES = {
  cone: {
    shape: 'circle', r: 0.32, mass: 4, hardness: 0.2, destroyable: true, breakSpeed: 2,
    reward: 5, heat: 1, sound: 'plastic', debris: '#ff6a13', cap: 700, shadow: false,
    build(b) {
      b.box('#2b2b2b', 0, 0, 0, 0.7, 0.06, 0.7);
      b.cyl('#ff6a13', 0, 0.06, 0, 0.28, 0.06, 0.72, 8);
      b.cyl('#f5f5f5', 0, 0.36, 0, 0.19, 0.15, 0.16, 8);
    }
  },
  crate: {
    shape: 'box', hx: 0.55, hz: 0.55, mass: 40, hardness: 0.5, destroyable: true, breakSpeed: 6,
    reward: 15, heat: 2, sound: 'wood', debris: '#b98a4e', cap: 500,
    build(b) {
      b.box('#b98a4e', 0, 0, 0, 1.1, 1.1, 1.1);
      b.box('#8d6535', 0, 0, 0, 1.15, 0.12, 1.15);
      b.box('#8d6535', 0, 0.98, 0, 1.15, 0.12, 1.15);
    }
  },
  barrel: {
    shape: 'circle', r: 0.42, mass: 60, hardness: 0.5, destroyable: true, breakSpeed: 5,
    reward: 12, heat: 2, sound: 'metal', debris: '#3b6ea5', cap: 300,
    build(b) {
      b.cyl('#3b6ea5', 0, 0, 0, 0.42, 0.42, 1.0, 8);
      b.cyl('#2a4e78', 0, 0.3, 0, 0.44, 0.44, 0.08, 8);
      b.cyl('#2a4e78', 0, 0.65, 0, 0.44, 0.44, 0.08, 8);
    }
  },
  barrelx: {
    shape: 'circle', r: 0.42, mass: 60, hardness: 0.5, destroyable: true, breakSpeed: 4,
    reward: 30, heat: 4, sound: 'metal', debris: '#c1121f', explosive: true, cap: 120,
    build(b) {
      b.cyl('#c1121f', 0, 0, 0, 0.42, 0.42, 1.0, 8);
      b.cyl('#ffd60a', 0, 0.4, 0, 0.44, 0.44, 0.18, 8);
    }
  },
  barrier: {
    shape: 'box', hx: 0.35, hz: 1.5, mass: 400, hardness: 1.2, destroyable: true, breakSpeed: 18,
    reward: 20, heat: 3, sound: 'stone', debris: '#c9c9c9', cap: 500,
    build(b) {
      b.box('#c9c9c9', 0, 0, 0, 0.7, 0.35, 3.0);
      b.box('#d9d9d9', 0, 0.35, 0, 0.45, 0.5, 3.0);
      b.box('#e8742a', 0, 0.55, 0, 0.47, 0.15, 2.0);
    }
  },
  fence: {
    shape: 'box', hx: 0.15, hz: 1.5, mass: 30, hardness: 0.3, destroyable: true, breakSpeed: 7,
    reward: 6, heat: 1, sound: 'metal', debris: '#8a9096', cap: 1500, shadow: false,
    build(b) {
      b.box('#8a9096', 0, 0.1, 0, 0.05, 1.2, 3.0);
      b.box('#555a60', 0, 1.3, 0, 0.1, 0.1, 3.0);
      b.box('#555a60', 0, 0, -1.45, 0.12, 1.4, 0.12);
      b.box('#555a60', 0, 0, 1.45, 0.12, 1.4, 0.12);
    }
  },
  wall: {
    shape: 'box', hx: 0.3, hz: 2.0, mass: 800, hardness: 1.0, destroyable: true, breakSpeed: 20,
    reward: 25, heat: 3, sound: 'stone', debris: '#b5654a', cap: 400,
    build(b) {
      b.box('#b5654a', 0, 0, 0, 0.6, 2.2, 4.0);
      b.box('#8f4a36', 0, 2.2, 0, 0.8, 0.2, 4.0);
    }
  },
  pole: {
    shape: 'circle', r: 0.22, mass: 150, hardness: 0.8, destroyable: true, breakSpeed: 16,
    reward: 20, heat: 3, sound: 'metal', debris: '#5a5f66', glow: 6.5, cap: 600,
    build(b) {
      b.cyl('#5a5f66', 0, 0, 0, 0.2, 0.12, 5.6, 6);
      b.box('#5a5f66', 0.5, 5.5, 0, 1.1, 0.12, 0.14);
      b.box('#fff2b8', 1.0, 5.38, 0, 0.45, 0.12, 0.3);
    }
  },
  tree: {
    shape: 'circle', r: 0.55, mass: 900, hardness: 1.1, destroyable: true, breakSpeed: 28,
    reward: 10, heat: 2, sound: 'tree', debris: '#4f9a3f', cap: 900, tint: true,
    tints: ['#4f9a3f', '#5fae48', '#3f8a3a', '#6bb04e'],
    build(b) {
      b.cyl('#7a5a3a', 0, 0, 0, 0.28, 0.2, 2.2, 6);
      b.cyl(W, 0, 1.6, 0, 1.9, 1.1, 2.4, 7);
      b.cyl(W, 0, 3.3, 0, 1.2, 0.0, 2.4, 7);
    }
  },
  pine: {
    shape: 'circle', r: 0.5, mass: 800, hardness: 1.1, destroyable: true, breakSpeed: 28,
    reward: 10, heat: 2, sound: 'tree', debris: '#2f6b3a', cap: 500, tint: true,
    tints: ['#2f6b3a', '#3a7a42', '#27603a'],
    build(b) {
      b.cyl('#6b4e32', 0, 0, 0, 0.25, 0.18, 1.6, 6);
      b.cyl(W, 0, 1.2, 0, 1.7, 0.0, 2.2, 7);
      b.cyl(W, 0, 2.6, 0, 1.3, 0.0, 2.0, 7);
      b.cyl(W, 0, 3.9, 0, 0.9, 0.0, 1.8, 7);
    }
  },
  cactus: {
    shape: 'circle', r: 0.4, mass: 60, hardness: 0.4, destroyable: true, breakSpeed: 8,
    reward: 8, heat: 1, sound: 'tree', debris: '#4f8a45', cap: 500,
    build(b) {
      b.cyl('#4f8a45', 0, 0, 0, 0.32, 0.28, 2.4, 6);
      b.box('#4f8a45', 0.5, 1.0, 0, 0.7, 0.22, 0.22);
      b.box('#4f8a45', 0.8, 1.0, 0, 0.22, 0.9, 0.22);
      b.box('#4f8a45', -0.5, 1.4, 0, 0.7, 0.22, 0.22);
      b.box('#4f8a45', -0.8, 1.4, 0, 0.22, 0.8, 0.22);
    }
  },
  rock: {
    shape: 'circle', r: 1.0, mass: 5000, hardness: 1.3, destroyable: false, breakSpeed: 999,
    reward: 0, heat: 0, sound: 'stone', debris: '#8b8478', cap: 400,
    build(b) {
      b.cyl('#8b8478', 0, 0, 0, 1.2, 0.8, 1.1, 6);
      b.cyl('#9a9387', 0, 1.1, 0, 0.8, 0.3, 0.6, 6);
    }
  },
  haybale: {
    shape: 'box', hx: 0.75, hz: 0.6, mass: 250, hardness: 0.6, destroyable: true, breakSpeed: 8,
    reward: 15, heat: 2, sound: 'wood', debris: '#d9b84a', cap: 200,
    build(b) {
      b.box('#d9b84a', 0, 0, 0, 1.5, 1.1, 1.2);
      b.box('#b99a35', 0, 0.3, 0, 1.54, 0.08, 1.24);
      b.box('#b99a35', 0, 0.7, 0, 1.54, 0.08, 1.24);
    }
  },
  dumpster: {
    shape: 'box', hx: 0.9, hz: 0.6, mass: 300, hardness: 0.7, destroyable: true, breakSpeed: 10,
    reward: 12, heat: 2, sound: 'metal', debris: '#3d6b4a', cap: 200, tint: true,
    tints: ['#3d6b4a', '#4a5f7a', '#6b4a3d'],
    build(b) {
      b.box(W, 0, 0.15, 0, 1.8, 1.0, 1.2);
      b.box('#222222', 0, 1.15, 0, 1.86, 0.08, 1.26);
    }
  },
  parked: {
    shape: 'box', hx: 0.95, hz: 2.2, mass: 1300, hardness: 0.7, destroyable: false, breakSpeed: 999,
    reward: 0, heat: 0, sound: 'metal', debris: '#888888', cap: 700, tint: true, tints: CAR_TINTS,
    build(b) {
      b.box(W, 0, 0.25, 0, 1.8, 0.6, 4.2);
      b.box('#3a4650', 0, 0.85, -0.2, 1.5, 0.5, 2.0);
      b.box(W, 0, 1.35, -0.2, 1.5, 0.06, 1.9);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box('#1a1a1a', sx * 0.85, 0, sz * 1.3, 0.25, 0.5, 0.6);
    }
  },
  container: {
    shape: 'box', hx: 1.2, hz: 3.0, mass: 2500, hardness: 1.2, destroyable: false, breakSpeed: 999,
    reward: 0, heat: 0, sound: 'metal', debris: '#888888', cap: 500, tint: true,
    tints: ['#c1121f', '#1d70b8', '#2a9d8f', '#f77f00', '#6a994e', '#8d99ae', '#ffb703'],
    build(b) {
      b.box(W, 0, 0, 0, 2.4, 2.6, 6.0);
      for (let k = -2; k <= 2; k++) b.box('#cfcfcf', 0, 0, k * 1.1, 2.46, 2.6, 0.12);
    }
  },
  chimney: {
    shape: 'circle', r: 2.0, mass: 20000, hardness: 1.4, destroyable: false, breakSpeed: 999,
    reward: 0, heat: 0, sound: 'stone', debris: '#b5aaa0', cap: 60,
    build(b) {
      b.cyl('#b5aaa0', 0, 0, 0, 2.2, 1.5, 26, 8);
      b.cyl('#c1121f', 0, 20, 0, 1.62, 1.55, 2.0, 8);
    }
  },
  silo: {
    shape: 'circle', r: 2.3, mass: 20000, hardness: 1.4, destroyable: false, breakSpeed: 999,
    reward: 0, heat: 0, sound: 'metal', debris: '#e8e4da', cap: 60,
    build(b) {
      b.cyl('#e8e4da', 0, 0, 0, 2.4, 2.4, 11, 10);
      b.cyl('#b8b4aa', 0, 11, 0, 2.4, 0.4, 1.6, 10);
    }
  },
  radar: {
    shape: 'circle', r: 1.0, mass: 8000, hardness: 1.2, destroyable: false, breakSpeed: 999,
    reward: 0, heat: 0, sound: 'metal', debris: '#9aa0a6', cap: 40,
    build(b) {
      b.cyl('#6c7077', 0, 0, 0, 0.9, 0.7, 6.0, 6);
      b.box('#c9ccd1', 0, 6.0, 0, 3.4, 0.2, 1.2);
      b.box('#c9ccd1', 0, 6.2, 0, 3.0, 1.2, 0.15);
    }
  }
};

// ---------- Campos instanciados ----------
const MAT_PLAIN = new THREE.MeshLambertMaterial({ vertexColors: true });
const MAT_TINT = new THREE.MeshLambertMaterial({ vertexColors: true });
const _d = new THREE.Object3D();
const _col = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);

class PropField {
  constructor(id, def, group) {
    this.id = id;
    this.def = def;
    const b = new GeoBuilder();
    def.build(b);
    this.geo = b.geometry();
    this.cap = def.cap;
    this.mesh = new THREE.InstancedMesh(this.geo, def.tint ? MAT_TINT : MAT_PLAIN, def.cap);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = def.shadow !== false;
    this.mesh.receiveShadow = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (def.tint) {
      this.mesh.setColorAt(0, _white);
      this.mesh.instanceColor.array.fill(1);
      this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    group.add(this.mesh);
    this.freeList = [];
    this.high = 0;
    this.dirty = false;
    this.dirtyColor = false;
  }

  alloc() {
    let s;
    if (this.freeList.length > 0) s = this.freeList.pop();
    else if (this.high < this.cap) s = this.high++;
    else return -1;
    if (s >= this.mesh.count) this.mesh.count = this.high;
    return s;
  }

  set(slot, x, y, z, rx, ry, rz, scale) {
    _d.position.set(x, y, z);
    _d.rotation.set(rx, ry, rz, 'YXZ');
    _d.scale.set(scale, scale, scale);
    _d.updateMatrix();
    this.mesh.setMatrixAt(slot, _d.matrix);
    this.dirty = true;
  }

  setColor(slot, color) {
    this.mesh.setColorAt(slot, _col.set(color));
    this.dirtyColor = true;
  }

  free(slot) {
    if (slot < 0) return;
    _d.position.set(0, -50, 0);
    _d.rotation.set(0, 0, 0);
    _d.scale.set(0, 0, 0);
    _d.updateMatrix();
    this.mesh.setMatrixAt(slot, _d.matrix);
    this.freeList.push(slot);
    this.dirty = true;
  }

  flush() {
    if (this.dirty) { this.mesh.instanceMatrix.needsUpdate = true; this.dirty = false; }
    if (this.dirtyColor && this.mesh.instanceColor) { this.mesh.instanceColor.needsUpdate = true; this.dirtyColor = false; }
  }

  reset() {
    this.freeList.length = 0;
    this.high = 0;
    this.mesh.count = 0;
    this.dirty = true;
  }

  dispose(group) {
    group.remove(this.mesh);
    if (this.geo) this.geo.dispose();
    this.mesh.dispose();
  }
}

export class PropSystem {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.scene = scene;
    this.fields = {};
    for (const id of Object.keys(PROP_TYPES)) {
      this.fields[id] = new PropField(id, PROP_TYPES[id], this.group);
    }
    // Discos de luz sobre el suelo (farolas, túneles). Solo visibles de noche.
    const gGeo = new THREE.CircleGeometry(1, 16).rotateX(-PI / 2);
    this.glowMat = new THREE.MeshBasicMaterial({
      color: 0xffe2a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false
    });
    this.glowGeo = gGeo;
    this.glow = new THREE.InstancedMesh(gGeo, this.glowMat, 900);
    this.glow.count = 0;
    this.glow.frustumCulled = false;
    this.glow.visible = false;
    this.glow.renderOrder = 4;
    this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.glow);
    this.glowFree = [];
    this.glowHigh = 0;
    this.glowDirty = false;
  }

  // Reserva una instancia y la coloca. Devuelve el slot o -1 si no hay sitio.
  alloc(id, x, z, rot, scale, color, y = 0) {
    const f = this.fields[id];
    if (!f) return -1;
    const slot = f.alloc();
    if (slot < 0) return -1;
    f.set(slot, x, y, z, 0, rot || 0, 0, scale || 1);
    if (f.def.tint) {
      const tints = f.def.tints;
      const c = color || tints[Math.abs(Math.floor(x * 7 + z * 13)) % tints.length];
      f.setColor(slot, c);
    }
    return slot;
  }

  free(id, slot) {
    const f = this.fields[id];
    if (f) f.free(slot);
  }

  setTransform(id, slot, x, y, z, rx, ry, rz, scale) {
    const f = this.fields[id];
    if (f) f.set(slot, x, y, z, rx, ry, rz, scale);
  }

  allocGlow(x, z, radius) {
    let s;
    if (this.glowFree.length > 0) s = this.glowFree.pop();
    else if (this.glowHigh < 900) s = this.glowHigh++;
    else return -1;
    if (s >= this.glow.count) this.glow.count = this.glowHigh;
    _d.position.set(x, 0.06, z);
    _d.rotation.set(0, 0, 0);
    _d.scale.set(radius, 1, radius);
    _d.updateMatrix();
    this.glow.setMatrixAt(s, _d.matrix);
    this.glowDirty = true;
    return s;
  }

  freeGlow(slot) {
    if (slot < 0) return;
    _d.position.set(0, -50, 0);
    _d.scale.set(0, 0, 0);
    _d.updateMatrix();
    this.glow.setMatrixAt(slot, _d.matrix);
    this.glowFree.push(slot);
    this.glowDirty = true;
  }

  setNight(n) {
    this.glowMat.opacity = Math.min(0.55, n * 0.6);
    this.glow.visible = n > 0.03;
  }

  flush() {
    for (const id in this.fields) this.fields[id].flush();
    if (this.glowDirty) { this.glow.instanceMatrix.needsUpdate = true; this.glowDirty = false; }
  }

  clear() {
    for (const id in this.fields) this.fields[id].reset();
    this.glowFree.length = 0;
    this.glowHigh = 0;
    this.glow.count = 0;
    this.glowDirty = true;
  }

  dispose() {
    for (const id in this.fields) this.fields[id].dispose(this.group);
    this.group.remove(this.glow);
    this.glowGeo.dispose();
    this.glowMat.dispose();
    this.glow.dispose();
    this.scene.remove(this.group);
  }
      }
