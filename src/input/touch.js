import { clamp } from '../core/util.js';

// Controles táctiles (y teclado para pruebas en ordenador).
//
// Disposición (horizontal): izquierda = zona de dirección analógica (desliza el dedo);
// derecha = ACELERAR (grande), FRENO a su izquierda y NITRO encima. PAUSA arriba a la derecha.
// Los dos pulgares trabajan a la vez: cada control usa su propio puntero.
//
// Uso en el bucle del juego:
//   touch.update(dt);
//   touch.applyTo(vehicle);          // copia throttle/brake/steer/nitro a vehicle.input
//   touch.setNitro(v.nitro / 100, v.nitro > 0.5);

const CSS = `
.ep-t{position:fixed;inset:0;pointer-events:none;z-index:50;--u:clamp(64px,17vmin,112px);
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#fff;
  -webkit-user-select:none;user-select:none;touch-action:none;-webkit-touch-callout:none}
.ep-t *{box-sizing:border-box;touch-action:none;-webkit-tap-highlight-color:transparent}
.ep-steer,.ep-btn{pointer-events:auto;position:absolute;border:2px solid rgba(255,255,255,.35);
  background:rgba(20,24,34,.38);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)}
.ep-steer{left:calc(env(safe-area-inset-left,0px) + 14px);bottom:calc(env(safe-area-inset-bottom,0px) + 14px);
  width:calc(var(--u)*2.7);height:calc(var(--u)*1.15);border-radius:999px;display:flex;align-items:center;
  justify-content:space-between;padding:0 calc(var(--u)*.28);font-size:calc(var(--u)*.42);color:rgba(255,255,255,.75)}
.ep-knob{position:absolute;top:50%;left:50%;width:calc(var(--u)*.62);height:calc(var(--u)*.62);border-radius:50%;
  transform:translate(-50%,-50%);background:rgba(255,255,255,.28);border:2px solid rgba(255,255,255,.6);pointer-events:none}
.ep-steer.on{background:rgba(40,60,100,.5);border-color:rgba(160,200,255,.8)}
.ep-btn{display:flex;align-items:center;justify-content:center;text-align:center;font-weight:800;
  letter-spacing:1px;font-size:calc(var(--u)*.2);text-shadow:0 1px 3px rgba(0,0,0,.6)}
.ep-btn.on{background:rgba(255,255,255,.4);border-color:#fff}
.ep-gas{right:calc(env(safe-area-inset-right,0px) + 14px);bottom:calc(env(safe-area-inset-bottom,0px) + 14px);
  width:calc(var(--u)*1.2);height:calc(var(--u)*1.55);border-radius:calc(var(--u)*.4);background:rgba(40,160,80,.38)}
.ep-gas.on{background:rgba(60,220,110,.6)}
.ep-brake{right:calc(env(safe-area-inset-right,0px) + 14px + var(--u)*1.3);bottom:calc(env(safe-area-inset-bottom,0px) + 14px);
  width:calc(var(--u)*1);height:calc(var(--u)*1);border-radius:calc(var(--u)*.35);background:rgba(190,50,50,.38)}
.ep-brake.on{background:rgba(240,70,70,.62)}
.ep-nitro{right:calc(env(safe-area-inset-right,0px) + 14px + var(--u)*.15);bottom:calc(env(safe-area-inset-bottom,0px) + 28px + var(--u)*1.55);
  width:calc(var(--u)*.95);height:calc(var(--u)*.95);border-radius:50%;--p:0;
  background:conic-gradient(rgba(70,190,255,.85) calc(var(--p)*1%),rgba(20,24,34,.45) 0)}
.ep-nitro span{display:flex;align-items:center;justify-content:center;width:78%;height:78%;border-radius:50%;
  background:rgba(12,16,26,.78)}
.ep-nitro.ready{border-color:#6fd8ff}
.ep-nitro.on{filter:brightness(1.5)}
.ep-nitro.empty{opacity:.55}
.ep-pause{top:calc(env(safe-area-inset-top,0px) + 10px);right:calc(env(safe-area-inset-right,0px) + 10px);
  width:calc(var(--u)*.52);height:calc(var(--u)*.52);min-width:44px;min-height:44px;border-radius:50%;font-size:18px}
`;

function ensureStyle() {
  if (document.getElementById('ep-touch-style')) return;
  const s = document.createElement('style');
  s.id = 'ep-touch-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export class TouchControls {
  constructor(root) {
    this.root = root || document.getElementById('touch') || document.body;
    this.autoThrottle = false;
    this.visible = false;
    this.state = { throttle: 0, brake: 0, steer: 0, nitro: false };

    this._steerTarget = 0;
    this._steer = 0;
    this._steerPtr = null;
    this._gas = false;
    this._brake = false;
    this._nitro = false;
    this._keys = new Set();
    this._onPause = null;

    ensureStyle();
    this._build();
    this._bindKeys();
    this.hide();
  }

  _build() {
    const el = document.createElement('div');
    el.className = 'ep-t';
    el.innerHTML =
      '<div class="ep-steer"><span>◀</span><span>▶</span><div class="ep-knob"></div></div>' +
      '<div class="ep-btn ep-pause" role="button" aria-label="Pausa">❚❚</div>' +
      '<div class="ep-btn ep-nitro" role="button"><span>NITRO</span></div>' +
      '<div class="ep-btn ep-brake" role="button">FRENO</div>' +
      '<div class="ep-btn ep-gas" role="button">ACEL</div>';
    this.root.appendChild(el);
    this.el = el;

    this.steerEl = el.querySelector('.ep-steer');
    this.knobEl = el.querySelector('.ep-knob');
    this.nitroEl = el.querySelector('.ep-nitro');
    this.gasEl = el.querySelector('.ep-gas');
    this.brakeEl = el.querySelector('.ep-brake');
    this.pauseEl = el.querySelector('.ep-pause');

    el.addEventListener('contextmenu', (e) => e.preventDefault());

    this._bindSteer();
    this._hold(this.gasEl, (v) => { this._gas = v; });
    this._hold(this.brakeEl, (v) => { this._brake = v; });
    this._hold(this.nitroEl, (v) => {
      this._nitro = v;
      if (v && navigator.vibrate) navigator.vibrate(15);
    });
    this.pauseEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this._onPause) this._onPause();
    });
  }

  _bindSteer() {
    const zone = this.steerEl;
    const setFrom = (e) => {
      const r = zone.getBoundingClientRect();
      const rel = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      let s = (rel - 0.5) * 2;
      s = Math.abs(s) < 0.08 ? 0 : s;
      this._steerTarget = clamp(s * 1.5, -1, 1);
      this.knobEl.style.left = (rel * 100).toFixed(1) + '%';
    };
    const release = (e) => {
      if (e.pointerId !== this._steerPtr) return;
      this._steerPtr = null;
      this._steerTarget = 0;
      this.knobEl.style.left = '50%';
      zone.classList.remove('on');
    };
    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { zone.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
      this._steerPtr = e.pointerId;
      zone.classList.add('on');
      setFrom(e);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this._steerPtr) setFrom(e);
    });
    zone.addEventListener('pointerup', release);
    zone.addEventListener('pointercancel', release);
    zone.addEventListener('lostpointercapture', release);
  }

  _hold(el, setter) {
    const active = new Set();
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
      active.add(e.pointerId);
      el.classList.add('on');
      setter(true);
    });
    const up = (e) => {
      if (!active.delete(e.pointerId)) return;
      if (active.size === 0) {
        el.classList.remove('on');
        setter(false);
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  _bindKeys() {
    this._kd = (e) => {
      const k = e.key.toLowerCase();
      if (k === 'escape' || k === 'p') {
        if (this.visible && !e.repeat && this._onPause) this._onPause();
        return;
      }
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'w', 'a', 's', 'd', 'shift'].includes(k)) {
        this._keys.add(k);
        if (this.visible) e.preventDefault();
      }
    };
    this._ku = (e) => this._keys.delete(e.key.toLowerCase());
    this._blur = () => this._keys.clear();
    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);
    window.addEventListener('blur', this._blur);
  }

  onPause(cb) {
    this._onPause = cb;
  }

  show() {
    this.visible = true;
    this.el.style.display = 'block';
  }

  hide() {
    this.visible = false;
    this.el.style.display = 'none';
    this.reset();
  }

  reset() {
    this._gas = false;
    this._brake = false;
    this._nitro = false;
    this._steerPtr = null;
    this._steerTarget = 0;
    this._steer = 0;
    this._keys.clear();
    this.state.throttle = 0;
    this.state.brake = 0;
    this.state.steer = 0;
    this.state.nitro = false;
    if (this.knobEl) this.knobEl.style.left = '50%';
    for (const e of [this.gasEl, this.brakeEl, this.nitroEl, this.steerEl]) if (e) e.classList.remove('on');
  }

  // fraction 0..1 de carga; ready = se puede usar ahora.
  setNitro(fraction, ready) {
    const p = Math.round(clamp(fraction, 0, 1) * 100);
    this.nitroEl.style.setProperty('--p', String(p));
    this.nitroEl.classList.toggle('ready', !!ready);
    this.nitroEl.classList.toggle('empty', !ready);
  }

  update(dt) {
    const k = this._keys;
    const kbSteer = (k.has('arrowright') || k.has('d') ? 1 : 0) - (k.has('arrowleft') || k.has('a') ? 1 : 0);
    const target = this._steerPtr !== null ? this._steerTarget : kbSteer;
    const rate = Math.abs(target) > Math.abs(this._steer) ? 7 : 12;
    this._steer += clamp(target - this._steer, -rate * dt, rate * dt);

    const gas = this._gas || k.has('arrowup') || k.has('w');
    const brake = this._brake || k.has('arrowdown') || k.has('s');
    const nitro = this._nitro || k.has(' ') || k.has('shift');

    this.state.steer = this._steer;
    this.state.brake = brake ? 1 : 0;
    this.state.throttle = this.autoThrottle ? (brake ? 0 : 1) : (gas ? 1 : 0);
    this.state.nitro = nitro;
    return this.state;
  }

  applyTo(vehicle) {
    const i = vehicle.input;
    i.throttle = this.state.throttle;
    i.brake = this.state.brake;
    i.steer = this.state.steer;
    i.nitro = this.state.nitro;
  }

  dispose() {
    window.removeEventListener('keydown', this._kd);
    window.removeEventListener('keyup', this._ku);
    window.removeEventListener('blur', this._blur);
    if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
  }
               }
