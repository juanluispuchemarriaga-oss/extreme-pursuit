import * as THREE from 'three';
import { bus } from '../core/events.js';

// Marcas de neumáticos: una sola malla con buffer circular de cuadriláteros.
// El desvanecimiento por edad y por distancia se calcula en el shader (cero trabajo por frame).
//
// Uso:
//   marks.add(clave, x, z, ancho, intensidad)   // llamar cada frame mientras la rueda derrapa
//   marks.end(clave)                            // al dejar de derrapar
//   marks.update(dt, focoX, focoZ)              // una vez por frame

const LIFE = 14;           // segundos de vida de cada marca
const MIN_SEG = 0.9;       // metros mínimos entre puntos
const MAX_SEG = 4.0;       // salto máximo: si se supera, se reinicia la traza
const Y = 0.045;           // altura sobre el suelo
const QUADS_PER_UNIT = 12; // cuadriláteros por cada unidad de maxSkidMarks

const VERT = `
attribute vec2 aData;
uniform float uTime;
uniform vec2 uCenter;
uniform float uRadius;
uniform float uLife;
varying float vA;
void main() {
  float age = uTime - aData.y;
  float fade = clamp(1.0 - age / uLife, 0.0, 1.0);
  float d = distance(position.xz, uCenter);
  float far = 1.0 - smoothstep(uRadius * 0.7, uRadius, d);
  vA = aData.x * fade * far;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = `
varying float vA;
void main() {
  if (vA < 0.01) discard;
  gl_FragColor = vec4(0.03, 0.03, 0.035, vA * 0.75);
}`;

export class SkidMarks {
  constructor(renderer) {
    this.renderer = renderer;
    this.root = new THREE.Group();
    renderer.scene.add(this.root);
    this.tracks = new Map();
    this.time = 0;
    this.mesh = null;
    this._build(renderer.gfx.maxSkidMarks);
    this.offQuality = bus.on('quality:changed', ({ gfx }) => this._build(gfx.maxSkidMarks));
  }

  _build(maxMarks) {
    if (this.mesh) {
      this.root.remove(this.mesh);
      this.geo.dispose();
      this.mat.dispose();
    }
    this.tracks.clear();
    const q = Math.max(32, Math.floor(maxMarks * QUADS_PER_UNIT));
    this.maxQuads = q;
    this.cursor = 0;
    this.dirty = false;

    this.pos = new Float32Array(q * 4 * 3);
    this.data = new Float32Array(q * 4 * 2);
    for (let i = 0; i < q * 4; i++) this.data[i * 2 + 1] = -1e6; // nacidas "hace siglos": invisibles

    const idx = new Uint32Array(q * 6);
    for (let i = 0; i < q; i++) {
      const v = i * 4;
      idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }

    this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aData = new THREE.BufferAttribute(this.data, 2).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.aPos);
    this.geo.setAttribute('aData', this.aData);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector2() },
        uRadius: { value: this.renderer.gfx.viewDistance },
        uLife: { value: LIFE }
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.root.add(this.mesh);
  }

  _quad(ax, az, bx, bz, cx, cz, dx, dz, alpha) {
    const i = this.cursor;
    this.cursor = (i + 1) % this.maxQuads;
    const p = i * 12;
    const P = this.pos;
    P[p] = ax; P[p + 1] = Y; P[p + 2] = az;
    P[p + 3] = bx; P[p + 4] = Y; P[p + 5] = bz;
    P[p + 6] = cx; P[p + 7] = Y; P[p + 8] = cz;
    P[p + 9] = dx; P[p + 10] = Y; P[p + 11] = dz;
    const d = i * 8;
    for (let k = 0; k < 4; k++) {
      this.data[d + k * 2] = alpha;
      this.data[d + k * 2 + 1] = this.time;
    }
    this.dirty = true;
  }

  // x, z: posición de la rueda. width: ancho de la marca. intensity: 0..1.
  add(key, x, z, width, intensity) {
    let s = this.tracks.get(key);
    if (!s) {
      s = { started: false, x: 0, z: 0, lx: 0, lz: 0, rx: 0, rz: 0, edge: false };
      this.tracks.set(key, s);
    }
    if (!s.started) {
      s.started = true;
      s.edge = false;
      s.x = x;
      s.z = z;
      return;
    }
    const dx = x - s.x;
    const dz = z - s.z;
    const d = Math.hypot(dx, dz);
    if (d < MIN_SEG) return;
    if (d > MAX_SEG) {
      s.x = x;
      s.z = z;
      s.edge = false;
      return;
    }
    const hw = width * 0.5;
    const nx = (-dz / d) * hw;
    const nz = (dx / d) * hw;
    const curLx = x + nx, curLz = z + nz;
    const curRx = x - nx, curRz = z - nz;
    if (!s.edge) {
      s.lx = s.x + nx; s.lz = s.z + nz;
      s.rx = s.x - nx; s.rz = s.z - nz;
      s.edge = true;
    }
    const a = Math.min(1, Math.max(0.15, intensity));
    this._quad(s.lx, s.lz, s.rx, s.rz, curRx, curRz, curLx, curLz, a);
    s.lx = curLx; s.lz = curLz;
    s.rx = curRx; s.rz = curRz;
    s.x = x;
    s.z = z;
  }

  end(key) {
    const s = this.tracks.get(key);
    if (s) {
      s.started = false;
      s.edge = false;
    }
  }

  clear() {
    for (let i = 0; i < this.maxQuads * 4; i++) this.data[i * 2 + 1] = -1e6;
    this.pos.fill(0);
    this.tracks.clear();
    this.cursor = 0;
    this.aPos.needsUpdate = true;
    this.aData.needsUpdate = true;
  }

  update(dt, focusX, focusZ) {
    this.time += dt;
    const u = this.mat.uniforms;
    u.uTime.value = this.time;
    u.uCenter.value.set(focusX || 0, focusZ || 0);
    u.uRadius.value = this.renderer.gfx.viewDistance;
    if (this.dirty) {
      this.aPos.needsUpdate = true;
      this.aData.needsUpdate = true;
      this.dirty = false;
    }
  }

  dispose() {
    this.offQuality();
    this.root.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
    this.renderer.scene.remove(this.root);
  }
      }
