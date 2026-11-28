import * as THREE from 'three';
import { getGraphics } from '../core/config.js';
import { bus } from '../core/events.js';

// Envuelve WebGLRenderer + escena + cámara. Aplica los ajustes gráficos de config.js.
// Eventos: 'quality:changed' {key, gfx}, 'renderer:resize' {width, height, pixelRatio}.

export class Renderer {
  constructor(container, qualityKey) {
    this.container = container;
    this.gfx = getGraphics(qualityKey);
    this.qualityKey = qualityKey;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87b8e8);
    const vd = this.gfx.viewDistance;
    this.scene.fog = new THREE.Fog(0x87b8e8, vd * 0.55, vd);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, vd + 60);
    this.camera.position.set(0, 30, -20);
    this.camera.lookAt(0, 0, 0);

    this.glAntialias = this.gfx.antialias;
    this.gl = new THREE.WebGLRenderer({
      antialias: this.glAntialias,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false
    });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.gl.domElement);

    this.baseRatio = Math.min(window.devicePixelRatio || 1, this.gfx.pixelRatio);
    this.ratio = this.baseRatio;
    this._adaptTimer = 0;
    this._adaptWarmup = 3;

    const canvas = this.gl.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      bus.emit('renderer:contextlost', null);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.refreshMaterials();
      this.resize();
      bus.emit('renderer:contextrestored', null);
    });

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(container);
    }
    this._onWinResize = () => setTimeout(() => this.resize(), 120);
    window.addEventListener('resize', this._onWinResize);
    window.addEventListener('orientationchange', this._onWinResize);

    this._applyGfx();
    this.resize();
  }

  _applyGfx() {
    const g = this.gfx;
    this.gl.shadowMap.enabled = g.shadows;
    this.gl.shadowMap.type = g.shadowMapSize >= 2048 ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.scene.fog.near = g.viewDistance * 0.55;
    this.scene.fog.far = g.viewDistance;
    this.camera.far = g.viewDistance + 60;
    this.camera.updateProjectionMatrix();
    this.gl.setPixelRatio(this.ratio);
  }

  // Devuelve true si el cambio exige reiniciar la página (antialias).
  setQuality(key) {
    this.qualityKey = key;
    this.gfx = getGraphics(key);
    this.baseRatio = Math.min(window.devicePixelRatio || 1, this.gfx.pixelRatio);
    this.ratio = this.baseRatio;
    this._applyGfx();
    this.refreshMaterials();
    this.resize();
    bus.emit('quality:changed', { key, gfx: this.gfx });
    return this.gfx.antialias !== this.glAntialias;
  }

  refreshMaterials() {
    this.scene.traverse((o) => {
      if (!o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) m.needsUpdate = true;
    });
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    bus.emit('renderer:resize', { width: w, height: h, pixelRatio: this.ratio });
  }

  // Resolución dinámica: baja el pixel ratio si los FPS caen y lo recupera si sobran.
  adaptResolution(fps, dt) {
    if (this._adaptWarmup > 0) {
      this._adaptWarmup -= dt;
      return;
    }
    this._adaptTimer += dt;
    if (this._adaptTimer < 2) return;
    this._adaptTimer = 0;
    const target = this.gfx.fpsCap;
    let next = this.ratio;
    if (fps < target * 0.8 && this.ratio > 0.75) {
      next = Math.max(0.75, this.ratio - 0.15);
    } else if (fps > target * 0.96 && this.ratio < this.baseRatio) {
      next = Math.min(this.baseRatio, this.ratio + 0.1);
    }
    if (next !== this.ratio) {
      this.ratio = next;
      this.gl.setPixelRatio(next);
      this.resize();
    }
  }

  render() {
    this.gl.render(this.scene, this.camera);
  }

  getInfo() {
    const i = this.gl.info;
    return {
      calls: i.render.calls,
      triangles: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures
    };
  }

  dispose() {
    if (this._ro) this._ro.disconnect();
    window.removeEventListener('resize', this._onWinResize);
    window.removeEventListener('orientationchange', this._onWinResize);
    this.gl.dispose();
    if (this.gl.domElement.parentNode) this.gl.domElement.parentNode.removeChild(this.gl.domElement);
  }
  }
