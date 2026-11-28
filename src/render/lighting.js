import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';
import { bus } from '../core/events.js';

// Ciclo día/noche: amanecer, día, atardecer, noche, con transición continua.
// Propiedades útiles para otros módulos: night (0..1), phase, hour.
// Evento: 'daynight:phase' { phase, label, hour } al cambiar de fase.
//
// Las intensidades están en unidades de three r160 (físicas): ~3.14 equivale a "1.0" clásico.

export const PHASE_LABEL = {
  dawn: 'Amanecer',
  day: 'Día',
  dusk: 'Atardecer',
  night: 'Noche'
};

const RAW_KEYS = [
  { h: 0,    sky: '#070b1f', fog: '#0b1230', sun: '#7f95ff', sunI: 0.30, hSky: '#22336b', hGround: '#0a0d1a', hI: 0.55, night: 1.0 },
  { h: 5,    sky: '#0d1433', fog: '#121a3d', sun: '#7f95ff', sunI: 0.35, hSky: '#26396f', hGround: '#0c101e', hI: 0.58, night: 1.0 },
  { h: 6.2,  sky: '#f29a76', fog: '#f2b08a', sun: '#ffb07a', sunI: 1.20, hSky: '#9aa8d8', hGround: '#4a3a3a', hI: 0.90, night: 0.45 },
  { h: 7.5,  sky: '#8ec5ff', fog: '#a9d3f5', sun: '#fff1d6', sunI: 2.00, hSky: '#bcd8ff', hGround: '#6b6a5e', hI: 1.20, night: 0.0 },
  { h: 12,   sky: '#7dbcff', fog: '#b7dcff', sun: '#ffffff', sunI: 2.30, hSky: '#c4defc', hGround: '#707064', hI: 1.30, night: 0.0 },
  { h: 16.5, sky: '#86bdf2', fog: '#b4d6f2', sun: '#fff0d0', sunI: 2.10, hSky: '#c0d8f0', hGround: '#6e6a5c', hI: 1.25, night: 0.0 },
  { h: 18,   sky: '#ff8a52', fog: '#ff9d6b', sun: '#ff8a4c', sunI: 1.40, hSky: '#c28ab0', hGround: '#4a3434', hI: 0.90, night: 0.35 },
  { h: 19.5, sky: '#3a2a6b', fog: '#46346e', sun: '#8a7bd6', sunI: 0.55, hSky: '#4a4a95', hGround: '#1a1420', hI: 0.70, night: 0.8 },
  { h: 21,   sky: '#070b1f', fog: '#0b1230', sun: '#7f95ff', sunI: 0.30, hSky: '#22336b', hGround: '#0a0d1a', hI: 0.55, night: 1.0 },
  { h: 24,   sky: '#070b1f', fog: '#0b1230', sun: '#7f95ff', sunI: 0.30, hSky: '#22336b', hGround: '#0a0d1a', hI: 0.55, night: 1.0 }
];

const KEYS = RAW_KEYS.map((k) => ({
  h: k.h,
  sky: new THREE.Color(k.sky),
  fog: new THREE.Color(k.fog),
  sun: new THREE.Color(k.sun),
  sunI: k.sunI,
  hSky: new THREE.Color(k.hSky),
  hGround: new THREE.Color(k.hGround),
  hI: k.hI,
  night: k.night
}));

function phaseOf(h) {
  if (h >= 5 && h < 7.5) return 'dawn';
  if (h >= 7.5 && h < 17) return 'day';
  if (h >= 17 && h < 20) return 'dusk';
  return 'night';
}

export class DayNight {
  // opts: { startHour, dayLength (segundos reales por 24 h) }
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.scene = renderer.scene;
    this.hour = opts.startHour !== undefined ? opts.startHour : 8;
    this.dayLength = opts.dayLength || 360;
    this.frozen = false;

    this.night = 0;
    this.phase = phaseOf(this.hour);
    this.dir = new THREE.Vector3();
    this._snapStep = 4;

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x666666, 1.2);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.0);
    this.sun.castShadow = renderer.gfx.shadows;
    const sc = this.sun.shadow.camera;
    sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55;
    sc.near = 1; sc.far = 300;
    sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.3;
    this.sun.shadow.mapSize.set(renderer.gfx.shadowMapSize, renderer.gfx.shadowMapSize);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.offQuality = bus.on('quality:changed', ({ gfx }) => this.applyQuality(gfx));

    this._sample();
    this._applyColors();
    this._placeSun(0, 0);
    bus.emit('daynight:phase', { phase: this.phase, label: PHASE_LABEL[this.phase], hour: this.hour });
  }

  applyQuality(gfx) {
    this.sun.castShadow = gfx.shadows;
    const s = gfx.shadowMapSize;
    if (this.sun.shadow.mapSize.x !== s) {
      this.sun.shadow.mapSize.set(s, s);
      if (this.sun.shadow.map) {
        this.sun.shadow.map.dispose();
        this.sun.shadow.map = null;
      }
    }
  }

  setHour(h) {
    this.hour = ((h % 24) + 24) % 24;
    this._sample();
    this._applyColors();
    this._checkPhase();
  }

  getHour() {
    return this.hour;
  }

  isNight() {
    return this.night > 0.5;
  }

  getPhaseLabel() {
    return PHASE_LABEL[this.phase];
  }

  // focus: {x, z} punto alrededor del cual se calculan las sombras.
  update(dt, focus) {
    if (!this.frozen) {
      this.hour = (this.hour + (24 / this.dayLength) * dt) % 24;
    }
    this._sample();
    this._applyColors();
    this._placeSun(focus ? focus.x : 0, focus ? focus.z : 0);
    this._checkPhase();
  }

  _sample() {
    const h = this.hour;
    let i = 0;
    while (i < KEYS.length - 2 && h >= KEYS[i + 1].h) i++;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const t = clamp((h - a.h) / (b.h - a.h), 0, 1);
    const s = t * t * (3 - 2 * t);

    this.cSky = (this.cSky || new THREE.Color()).copy(a.sky).lerp(b.sky, s);
    this.cFog = (this.cFog || new THREE.Color()).copy(a.fog).lerp(b.fog, s);
    this.cSun = (this.cSun || new THREE.Color()).copy(a.sun).lerp(b.sun, s);
    this.cHSky = (this.cHSky || new THREE.Color()).copy(a.hSky).lerp(b.hSky, s);
    this.cHGround = (this.cHGround || new THREE.Color()).copy(a.hGround).lerp(b.hGround, s);
    this.sunI = lerp(a.sunI, b.sunI, s);
    this.hemiI = lerp(a.hI, b.hI, s);
    this.night = lerp(a.night, b.night, s);
  }

  _applyColors() {
    this.scene.background.copy(this.cSky);
    if (this.scene.fog) this.scene.fog.color.copy(this.cFog);
    this.sun.color.copy(this.cSun);
    this.sun.intensity = this.sunI;
    this.hemi.color.copy(this.cHSky);
    this.hemi.groundColor.copy(this.cHGround);
    this.hemi.intensity = this.hemiI;
  }

  _placeSun(fx, fz) {
    // El sol sale por +X, culmina a mediodía y se pone por -X.
    // De noche la "luna" continúa el mismo arco, así la luz nunca salta de lado.
    const a = ((this.hour / 24) * 2 - 0.5) * Math.PI;
    const ex = Math.cos(a);
    const ey = Math.max(Math.abs(Math.sin(a)), 0.28);
    this.dir.set(ex, ey, 0.35).normalize();

    // Se ajusta el foco a una cuadrícula para que las sombras no tiemblen.
    const q = this._snapStep;
    const sx = Math.round(fx / q) * q;
    const sz = Math.round(fz / q) * q;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.target.updateMatrixWorld();
    this.sun.position.set(sx + this.dir.x * 120, this.dir.y * 120, sz + this.dir.z * 120);
  }

  _checkPhase() {
    const p = phaseOf(this.hour);
    if (p !== this.phase) {
      this.phase = p;
      bus.emit('daynight:phase', { phase: p, label: PHASE_LABEL[p], hour: this.hour });
    }
  }

  dispose() {
    this.offQuality();
    this.scene.remove(this.hemi);
    this.scene.remove(this.sun);
    this.scene.remove(this.sun.target);
    if (this.sun.shadow.map) this.sun.shadow.map.dispose();
  }
  }
