import { bus } from './events.js';

// Bucle principal: física con paso fijo (1/60 s) y render con límite de FPS.
// update(step) puede ejecutarse varias veces por frame; render(dt) una sola vez.

export class GameLoop {
  constructor({ update, render, step = 1 / 60, maxSteps = 5, fpsCap = 60 }) {
    this.updateFn = update;
    this.renderFn = render;
    this.step = step;
    this.maxSteps = maxSteps;
    this.fpsCap = fpsCap;

    this.running = false;
    this.paused = false;
    this.timeScale = 1;
    this.fps = 60;
    this.time = 0;

    this.rafId = 0;
    this.acc = 0;
    this.lastFrame = 0;
    this.lastRender = 0;
    this.first = true;

    this._tick = this._tick.bind(this);
    this._onVisibility = () => {
      const hidden = document.hidden;
      if (!hidden) this.first = true;
      bus.emit('app:visibility', { hidden });
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.first = true;
    document.addEventListener('visibilitychange', this._onVisibility);
    this.rafId = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    document.removeEventListener('visibilitychange', this._onVisibility);
  }

  setPaused(p) {
    this.paused = !!p;
  }

  setFpsCap(cap) {
    this.fpsCap = Math.max(15, cap | 0);
  }

  setTimeScale(s) {
    this.timeScale = Math.max(0, s);
  }

  getFps() {
    return this.fps;
  }

  _tick(now) {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this._tick);

    const interval = 1000 / this.fpsCap;
    const sinceRender = now - this.lastRender;
    if (!this.first && sinceRender < interval - 1.5) return;
    // Mantiene el ritmo aunque la pantalla vaya a 90/120 Hz.
    this.lastRender = this.first ? now : now - (sinceRender % interval);

    let dt = this.first ? 1 / 60 : (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    this.first = false;
    dt = Math.min(Math.max(dt, 0.0001), 0.1);

    this.fps += (1 / dt - this.fps) * 0.05;

    if (!this.paused) {
      this.acc += dt * this.timeScale;
      let n = 0;
      while (this.acc >= this.step && n < this.maxSteps) {
        this.updateFn(this.step);
        this.acc -= this.step;
        this.time += this.step;
        n++;
      }
      if (n === this.maxSteps) this.acc = 0; // evita la espiral de la muerte
    }

    this.renderFn(dt);
  }
      }
