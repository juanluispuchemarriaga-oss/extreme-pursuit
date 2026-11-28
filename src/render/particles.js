import * as THREE from 'three';
import { bus } from '../core/events.js';

// Sistema de partículas con presupuesto fijo (config.js → maxParticles).
// Dos capas: "normal" (humo, polvo, escombros) y "aditiva" (fuego, chispas, destellos).
// Cada capa es un único THREE.Points con buffers reutilizados: cero asignaciones por frame.
// Si se llena, las partículas nuevas sustituyen a las más antiguas.

const VERT = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying vec4 vCol;
void main() {
  vCol = vec4(aColor, aAlpha);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(aSize * uScale / max(0.1, -mv.z), 256.0);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = `
varying vec4 vCol;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.15, d) * vCol.a;
  gl_FragColor = vec4(vCol.rgb, a);
  #include <colorspace_fragment>
}`;

const C = {
  white: new THREE.Color('#ffffff'),
  yellow: new THREE.Color('#ffd23f'),
  orange: new THREE.Color('#ff7b1c'),
  red: new THREE.Color('#b3200f'),
  darkRed: new THREE.Color('#5a0e06'),
  grey: new THREE.Color('#8d9096'),
  lightGrey: new THREE.Color('#c9ccd1'),
  smokeDark: new THREE.Color('#1c1c20'),
  dust: new THREE.Color('#b59d78'),
  blue: new THREE.Color('#8fd3ff'),
  deepBlue: new THREE.Color('#2a6bff'),
  cyan: new THREE.Color('#5ff3ff')
};

const _c0 = new THREE.Color();
const _c1 = new THREE.Color();

function rnd(a, b) {
  return a + Math.random() * (b - a);
}

class Layer {
  constructor(parent, max, additive) {
    this.max = Math.max(1, max);
    this.cursor = 0;
    this.live = 0;
    this._wasLive = false;
    const n = this.max;

    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.c0 = new Float32Array(n * 3);
    this.c1 = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n);
    this.s0 = new Float32Array(n);
    this.s1 = new Float32Array(n);
    this.a0 = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);

    this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.aPos);
    this.geo.setAttribute('aColor', this.aCol);
    this.geo.setAttribute('aSize', this.aSize);
    this.geo.setAttribute('aAlpha', this.aAlpha);

    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: false
    });

    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 11 : 10;
    parent.add(this.points);
  }

  spawn(x, y, z, vx, vy, vz, life, s0, s1, ca, cb, a0, grav, drag) {
    const i = this.cursor;
    this.cursor = (i + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.c0[i3] = ca.r; this.c0[i3 + 1] = ca.g; this.c0[i3 + 2] = ca.b;
    this.c1[i3] = cb.r; this.c1[i3 + 1] = cb.g; this.c1[i3 + 2] = cb.b;
    this.col[i3] = ca.r; this.col[i3 + 1] = ca.g; this.col[i3 + 2] = ca.b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.s0[i] = s0; this.s1[i] = s1;
    this.a0[i] = a0;
    this.grav[i] = grav;
    this.drag[i] = drag;
    this.size[i] = s0;
    this.alpha[i] = 0;
  }

  update(dt) {
    let live = 0;
    for (let i = 0; i < this.max; i++) {
      let l = this.life[i];
      if (l <= 0) continue;
      l -= dt;
      if (l <= 0) {
        this.life[i] = 0;
        this.size[i] = 0;
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] = l;
      live++;

      const t = 1 - l / this.maxLife[i];
      const i3 = i * 3;
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= k;
      this.vel[i3 + 1] = this.vel[i3 + 1] * k + this.grav[i] * dt;
      this.vel[i3 + 2] *= k;

      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;

      if (this.pos[i3 + 1] < 0.03 && this.vel[i3 + 1] < 0) {
        this.pos[i3 + 1] = 0.03;
        this.vel[i3 + 1] *= -0.3;
        this.vel[i3] *= 0.7;
        this.vel[i3 + 2] *= 0.7;
      }

      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      this.alpha[i] = this.a0[i] * (1 - t) * Math.min(1, t * 10 + 0.25);
      this.col[i3] = this.c0[i3] + (this.c1[i3] - this.c0[i3]) * t;
      this.col[i3 + 1] = this.c0[i3 + 1] + (this.c1[i3 + 1] - this.c0[i3 + 1]) * t;
      this.col[i3 + 2] = this.c0[i3 + 2] + (this.c1[i3 + 2] - this.c0[i3 + 2]) * t;
    }
    this.live = live;
    if (live > 0 || this._wasLive) {
      this.aPos.needsUpdate = true;
      this.aCol.needsUpdate = true;
      this.aSize.needsUpdate = true;
      this.aAlpha.needsUpdate = true;
    }
    this._wasLive = live > 0;
  }

  clear() {
    this.life.fill(0);
    this.size.fill(0);
    this.alpha.fill(0);
    this.live = 0;
    this.aSize.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
  }

  dispose(parent) {
    parent.remove(this.points);
    this.geo.dispose();
    this.mat.dispose();
  }
}

export class ParticleSystem {
  constructor(renderer) {
    this.renderer = renderer;
    this.root = new THREE.Group();
    renderer.scene.add(this.root);
    this.normal = null;
    this.add = null;
    this.density = 1;
    this._build(renderer.gfx.maxParticles);
    this.offQuality = bus.on('quality:changed', ({ gfx }) => this._build(gfx.maxParticles));
  }

  _build(max) {
    if (this.normal) this.normal.dispose(this.root);
    if (this.add) this.add.dispose(this.root);
    this.max = max;
    const nNormal = Math.floor(max * 0.55);
    this.normal = new Layer(this.root, nNormal, false);
    this.add = new Layer(this.root, max - nNormal, true);
    this.density = Math.min(1, Math.max(0.15, max / 900));
  }

  get liveCount() {
    return this.normal.live + this.add.live;
  }

  // Escala la cantidad de partículas según la calidad gráfica.
  n(count) {
    return Math.max(1, Math.round(count * this.density));
  }

  update(dt) {
    const gl = this.renderer.gl;
    const h = gl.domElement.height;
    const fov = (this.renderer.camera.fov * Math.PI) / 180;
    const scale = h / (2 * Math.tan(fov / 2));
    this.normal.mat.uniforms.uScale.value = scale;
    this.add.mat.uniforms.uScale.value = scale;
    this.normal.update(dt);
    this.add.update(dt);
  }

  clear() {
    this.normal.clear();
    this.add.clear();
  }

  // ---------- Efectos ----------

  smoke(x, y, z, count = 3, size = 1, dark = false) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      this.normal.spawn(
        x + rnd(-0.3, 0.3), y, z + rnd(-0.3, 0.3),
        rnd(-0.6, 0.6), rnd(0.8, 1.8), rnd(-0.6, 0.6),
        rnd(1.0, 1.8), 1.0 * size, 3.6 * size,
        dark ? C.smokeDark : C.grey, dark ? C.grey : C.lightGrey,
        dark ? 0.55 : 0.4, 0.4, 0.6
      );
    }
  }

  tireSmoke(x, y, z, vx, vz, count = 2) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      this.normal.spawn(
        x + rnd(-0.2, 0.2), y + 0.1, z + rnd(-0.2, 0.2),
        vx * 0.15 + rnd(-0.5, 0.5), rnd(0.3, 1.0), vz * 0.15 + rnd(-0.5, 0.5),
        rnd(0.5, 0.9), 0.6, 2.4, C.white, C.lightGrey, 0.35, 0.2, 1.2
      );
    }
  }

  dust(x, y, z, vx, vz, count = 3) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      this.normal.spawn(
        x + rnd(-0.3, 0.3), y + 0.1, z + rnd(-0.3, 0.3),
        vx * 0.1 + rnd(-0.8, 0.8), rnd(0.3, 1.2), vz * 0.1 + rnd(-0.8, 0.8),
        rnd(0.6, 1.2), 0.8, 3.0, C.dust, C.dust, 0.4, 0.3, 1.0
      );
    }
  }

  // dx, dz: dirección principal de las chispas.
  sparks(x, y, z, dx, dz, count = 8) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      const sp = rnd(4, 14);
      this.add.spawn(
        x, y, z,
        dx * sp * 0.5 + rnd(-4, 4), rnd(1.5, 6), dz * sp * 0.5 + rnd(-4, 4),
        rnd(0.2, 0.5), 0.3, 0.06, C.yellow, C.orange, 1.0, -9, 0.5
      );
    }
  }

  debris(x, y, z, colorHex, count = 6) {
    const n = this.n(count);
    _c0.set(colorHex);
    for (let i = 0; i < n; i++) {
      this.normal.spawn(
        x, y + 0.3, z,
        rnd(-7, 7), rnd(3, 9), rnd(-7, 7),
        rnd(0.8, 1.4), 0.55, 0.45, _c0, _c0, 1.0, -16, 0.2
      );
    }
  }

  fire(x, y, z, count = 2, size = 1) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      this.add.spawn(
        x + rnd(-0.3, 0.3) * size, y, z + rnd(-0.3, 0.3) * size,
        rnd(-0.4, 0.4), rnd(1.5, 3.5), rnd(-0.4, 0.4),
        rnd(0.4, 0.8), 1.3 * size, 0.2 * size, C.yellow, C.red, 0.9, 1.0, 0.5
      );
    }
    if (Math.random() < 0.5) this.smoke(x, y + 0.8, z, 1, size, true);
  }

  explosion(x, y, z, scale = 1) {
    const s = scale;
    // Destello
    this.add.spawn(x, y + 1, z, 0, 0, 0, 0.14, 10 * s, 16 * s, C.white, C.yellow, 0.9, 0, 0);
    // Bola de fuego
    for (let i = 0, n = this.n(16); i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(2, 9) * s;
      this.add.spawn(
        x + Math.cos(a) * rnd(0, 1) * s, y + rnd(0.3, 1.5) * s, z + Math.sin(a) * rnd(0, 1) * s,
        Math.cos(a) * sp, rnd(1, 6) * s, Math.sin(a) * sp,
        rnd(0.4, 0.9), rnd(2.5, 4) * s, rnd(5, 8) * s, C.yellow, C.darkRed, 0.9, 0, 1.5
      );
    }
    // Humo
    for (let i = 0, n = this.n(14); i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      this.normal.spawn(
        x + Math.cos(a) * rnd(0, 1.5) * s, y + rnd(0.5, 2) * s, z + Math.sin(a) * rnd(0, 1.5) * s,
        Math.cos(a) * rnd(0.5, 3) * s, rnd(1, 3), Math.sin(a) * rnd(0.5, 3) * s,
        rnd(1.4, 2.8), 3 * s, 10 * s, C.smokeDark, C.grey, 0.6, 1.5, 0.8
      );
    }
    // Chispas
    for (let i = 0, n = this.n(26); i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(6, 22) * s;
      this.add.spawn(
        x, y + 0.8, z,
        Math.cos(a) * sp, rnd(4, 16) * s, Math.sin(a) * sp,
        rnd(0.4, 1.0), 0.35, 0.1, C.yellow, C.orange, 1.0, -12, 0.3
      );
    }
    // Escombros
    _c1.set('#2b2b30');
    for (let i = 0, n = this.n(10); i < n; i++) {
      const a = rnd(0, Math.PI * 2);
      const sp = rnd(4, 14) * s;
      this.normal.spawn(
        x, y + 0.5, z, Math.cos(a) * sp, rnd(5, 14) * s, Math.sin(a) * sp,
        rnd(0.9, 1.6), 0.6, 0.5, _c1, _c1, 1.0, -16, 0.2
      );
    }
    // Onda de polvo
    for (let i = 0, n = this.n(12); i < n; i++) {
      const a = (i / 12) * Math.PI * 2 + rnd(-0.2, 0.2);
      this.normal.spawn(
        x, y + 0.2, z, Math.cos(a) * 14 * s, 0.2, Math.sin(a) * 14 * s,
        0.5, 2 * s, 5 * s, C.dust, C.dust, 0.5, 0, 3
      );
    }
  }

  // dx, dz: dirección de la marcha (la llama sale hacia atrás).
  nitro(x, y, z, dx, dz, count = 3) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      this.add.spawn(
        x + rnd(-0.1, 0.1), y, z + rnd(-0.1, 0.1),
        -dx * rnd(6, 11) + rnd(-0.6, 0.6), rnd(-0.2, 0.5), -dz * rnd(6, 11) + rnd(-0.6, 0.6),
        rnd(0.15, 0.3), 0.8, 0.15, C.white, C.deepBlue, 0.9, 0, 2
      );
    }
  }

  missileTrail(x, y, z, count = 2) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      this.normal.spawn(
        x + rnd(-0.15, 0.15), y + rnd(-0.15, 0.15), z + rnd(-0.15, 0.15),
        rnd(-0.4, 0.4), rnd(-0.2, 0.6), rnd(-0.4, 0.4),
        rnd(0.8, 1.4), 0.6, 2.4, C.lightGrey, C.grey, 0.5, 0, 0.8
      );
    }
    this.add.spawn(x, y, z, 0, 0, 0, 0.12, 1.1, 0.2, C.white, C.orange, 0.95, 0, 0);
  }

  // Destello al recoger un objeto.
  pickupBurst(x, y, z, colorHex) {
    _c0.set(colorHex);
    for (let i = 0, n = this.n(16); i < n; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.add.spawn(
        x, y + 0.6, z, Math.cos(a) * 4, rnd(2, 5), Math.sin(a) * 4,
        rnd(0.5, 0.9), 0.7, 0.1, C.white, _c0, 1.0, -3, 1.2
      );
    }
  }

  // Onda expansiva del EMP.
  empWave(x, y, z) {
    for (let i = 0, n = this.n(28); i < n; i++) {
      const a = (i / 28) * Math.PI * 2;
      this.add.spawn(
        x, y + 0.5, z, Math.cos(a) * 18, 0.2, Math.sin(a) * 18,
        0.6, 1.4, 0.4, C.white, C.cyan, 0.9, 0, 1.5
      );
    }
  }

  dispose() {
    this.offQuality();
    this.normal.dispose(this.root);
    this.add.dispose(this.root);
    this.renderer.scene.remove(this.root);
  }
      }
