import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { CONFIG } from '../core/config.js';
import { formatMoney, formatTime } from '../core/util.js';
import { CATEGORIES as MONEY_CATS } from '../economy/economy.js';

// Menús: principal, pausa, fin de partida, ajustes y pantalla de carga.
// Los botones solo llaman a los manejadores que recibe del juego (handlers).
//
// handlers = {
//   play, garage, resume, restart, quit, menu,
//   getSelected(): definición del vehículo activo,
//   settings: { setQuality(key) -> reinicioNecesario, applyAudio(), setAutoThrottle(bool), reset(), warnings() }
// }

function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function button(label, cls, fn, sound) {
  const b = h('button', 'ui-btn ' + (cls || ''), label);
  b.type = 'button';
  b.addEventListener('click', (ev) => {
    ev.preventDefault();
    bus.emit(sound || 'ui:click');
    fn(ev);
  });
  return b;
}

function kv(label, value, cls) {
  const r = h('div', 'ui-kv ' + (cls || ''));
  r.appendChild(h('span', '', label));
  r.appendChild(h('b', '', value));
  return r;
}

const km = (m) => (m / 1000).toFixed(2) + ' km';

export class Menus {
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this.main = h('div', 'ui-layer');
    this.over = h('div', 'ui-layer');
    root.appendChild(this.main);
    root.appendChild(this.over);
  }

  _mount(node) {
    clear(this.main);
    clear(this.over);
    this.main.appendChild(node);
  }

  hideAll() {
    clear(this.main);
    clear(this.over);
  }

  hideOverlay() {
    clear(this.over);
  }

  showLoading(text) {
    const s = h('div', 'ui-screen ui-loading', text || 'Cargando…');
    this._mount(s);
  }

  // ---------- Menú principal ----------
  showMain() {
    const sv = Storage.get();
    const veh = this.h.getSelected();
    const st = sv.stats;

    const s = h('div', 'ui-screen ui-main');
    const left = h('div', 'ui-left');
    const logo = h('div', 'ui-logo');
    logo.innerHTML = '<h1>EXTREME<br><span>PURSUIT</span></h1><p>Sobrevive. Destruye. Escapa.</p>';
    left.appendChild(logo);

    const menu = h('div', 'ui-menu');
    menu.appendChild(button('JUGAR', 'primary', () => this.h.play(), 'ui:select'));
    menu.appendChild(button('GARAJE', '', () => this.h.garage(), 'ui:open'));
    menu.appendChild(button('AJUSTES', '', () => this.showSettings(), 'ui:open'));
    left.appendChild(menu);
    s.appendChild(left);

    const info = h('div', 'ui-card ui-info');
    info.appendChild(h('h3', 'ui-title', 'TU PERFIL'));
    info.appendChild(kv('Dinero', formatMoney(sv.money)));
    info.appendChild(kv('Vehículo activo', veh ? veh.name : '-'));
    info.appendChild(kv('Vehículos', sv.owned.length + ' comprados'));
    info.appendChild(kv('Partidas', String(st.runs)));
    info.appendChild(kv('Mejor supervivencia', formatTime(st.bestSurvival)));
    info.appendChild(kv('Nivel máximo de búsqueda', String(st.bestHeat)));
    info.appendChild(kv('Misiones completadas', String(st.missionsCompleted)));
    info.appendChild(h('div', 'ui-ver', 'v' + CONFIG.VERSION));
    s.appendChild(info);

    this._mount(s);
  }

  // ---------- Pausa ----------
  showPause(info) {
    const i = info || {};
    const s = h('div', 'ui-screen center');
    const card = h('div', 'ui-card');
    card.style.width = 'min(86vw,22em)';
    card.appendChild(h('h3', 'ui-title', 'PAUSA'));
    card.appendChild(kv('Tiempo', formatTime(i.survival || 0)));
    card.appendChild(kv('Ganado en la partida', formatMoney(i.earned || 0)));
    const menu = h('div', 'ui-menu');
    menu.style.width = '100%';
    menu.style.marginTop = '.8em';
    menu.appendChild(button('REANUDAR', 'primary', () => this.h.resume(), 'ui:resume'));
    menu.appendChild(button('REINICIAR', '', () => this.h.restart()));
    menu.appendChild(button('AJUSTES', '', () => this.showSettings(), 'ui:open'));
    menu.appendChild(button('SALIR AL MENÚ (cobra el bonus)', 'danger', () => this.h.quit(), 'ui:back'));
    card.appendChild(menu);
    s.appendChild(card);
    this._mount(s);
  }

  // ---------- Fin de partida ----------
  showGameOver(sum) {
    const s = h('div', 'ui-screen center');
    const wrap = h('div', 'ui-over');
    const head = h('div', 'ui-card');
    head.style.textAlign = 'center';
    if (sum && sum.record) head.appendChild(h('div', 'ui-badge', '★ NUEVO RÉCORD'));
    head.appendChild(h('h2', 'ui-title', 'VEHÍCULO DESTRUIDO'));
    head.appendChild(h('div', 'ui-sub', sum ? 'Sobreviviste ' + formatTime(sum.survival) : ''));
    wrap.appendChild(head);

    if (sum) {
      const cols = h('div', 'ui-over-cols');

      const a = h('div', 'ui-card');
      a.appendChild(h('h3', 'ui-title', 'PARTIDA'));
      a.appendChild(kv('Supervivencia', formatTime(sum.survival)));
      a.appendChild(kv('Distancia', km(sum.distance)));
      a.appendChild(kv('Búsqueda máxima', 'Nivel ' + sum.peakHeat));
      a.appendChild(kv('Escapes', String(sum.escapes)));
      a.appendChild(kv('Policías derribados', String(sum.police)));
      a.appendChild(kv('Objetos destruidos', String(sum.props)));
      a.appendChild(kv('Derrapes', String(sum.drifts)));
      a.appendChild(kv('Objetos recogidos', String(sum.pickups)));
      a.appendChild(kv('Misiones', String(sum.missions)));
      a.appendChild(kv('Eventos superados', String(sum.events)));
      cols.appendChild(a);

      const b = h('div', 'ui-card');
      b.appendChild(h('h3', 'ui-title', 'RECOMPENSAS'));
      let any = false;
      for (const k of Object.keys(MONEY_CATS)) {
        const v = sum.byCat[k];
        if (!(v > 0)) continue;
        any = true;
        b.appendChild(kv(MONEY_CATS[k], formatMoney(v)));
      }
      if (!any) b.appendChild(h('div', 'ui-sub', 'Sin ingresos esta vez.'));
      b.appendChild(kv('Total ganado', '+' + formatMoney(sum.earned), 'total'));
      b.appendChild(kv('Dinero disponible', formatMoney(sum.money)));
      cols.appendChild(b);
      wrap.appendChild(cols);
    }

    const btns = h('div', 'ui-over-btns');
    btns.appendChild(button('REINTENTAR', 'primary', () => this.h.restart(), 'ui:select'));
    btns.appendChild(button('GARAJE', 'gold', () => this.h.garage(), 'ui:open'));
    btns.appendChild(button('MENÚ', '', () => this.h.menu(), 'ui:back'));
    wrap.appendChild(btns);

    s.appendChild(wrap);
    this._mount(s);
  }

  // ---------- Ajustes (se superpone a la pantalla actual) ----------
  showSettings(onClose) {
    const sv = Storage.get();
    const set = sv.settings;
    const api = this.h.settings;

    const scr = h('div', 'ui-screen over center');
    const card = h('div', 'ui-card ui-settings');
    card.appendChild(h('h3', 'ui-title', 'AJUSTES'));

    const row = (label, ctrl) => {
      const r = h('div', 'ui-row');
      r.appendChild(h('span', '', label));
      r.appendChild(ctrl);
      return r;
    };

    const note = h('div', 'ui-note', '');

    // Calidad gráfica
    const seg = h('div', 'ui-seg');
    [['low', 'Bajo'], ['medium', 'Medio'], ['high', 'Alto']].forEach((o) => {
      const b = h('button', set.quality === o[0] ? 'on' : '', o[1]);
      b.type = 'button';
      b.addEventListener('click', () => {
        bus.emit('ui:tab');
        const restart = api.setQuality(o[0]);
        for (const c of seg.children) c.classList.remove('on');
        b.classList.add('on');
        note.textContent = restart ? 'El antialiasing se aplicará al reiniciar la página.' : '';
      });
      seg.appendChild(b);
    });
    card.appendChild(row('Calidad gráfica', seg));

    // Volúmenes
    const slider = (label, key) => {
      const w = h('div', 'ui-rng');
      const inp = h('input', 'ui-range');
      inp.type = 'range';
      inp.min = '0';
      inp.max = '100';
      inp.value = String(Math.round((typeof set[key] === 'number' ? set[key] : 1) * 100));
      const val = h('b', '', inp.value + '%');
      inp.addEventListener('input', () => {
        set[key] = Number(inp.value) / 100;
        val.textContent = inp.value + '%';
        Storage.save();
        api.applyAudio();
      });
      w.appendChild(inp);
      w.appendChild(val);
      card.appendChild(row(label, w));
    };
    slider('Volumen general', 'masterVolume');
    slider('Efectos', 'sfxVolume');
    slider('Motores y neumáticos', 'engineVolume');
    slider('Menús', 'uiVolume');

    // Interruptores
    const toggle = (label, key, onChange) => {
      const b = h('button', 'ui-tog' + (set[key] ? ' on' : ''), set[key] ? 'SÍ' : 'NO');
      b.type = 'button';
      b.addEventListener('click', () => {
        set[key] = !set[key];
        b.classList.toggle('on', !!set[key]);
        b.textContent = set[key] ? 'SÍ' : 'NO';
        bus.emit('ui:tab');
        Storage.save();
        if (onChange) onChange(!!set[key]);
      });
      card.appendChild(row(label, b));
    };
    toggle('Mostrar FPS', 'showFps');
    toggle('Acelerador automático', 'autoThrottle', (v) => api.setAutoThrottle(v));

    card.appendChild(note);

    // Diagnóstico
    const warns = api.warnings();
    if (warns.length > 0) {
      card.appendChild(h('div', 'ui-sub', 'Autocomprobaciones con avisos (' + warns.length + '):'));
      card.appendChild(h('div', 'ui-pre', warns.slice(0, 30).join('\n')));
    } else {
      card.appendChild(h('div', 'ui-sub', 'Autocomprobaciones: todo correcto.'));
    }

    // Borrar progreso (doble toque)
    let armed = false;
    let timer = null;
    const reset = button('BORRAR PROGRESO', 'danger', () => {
      if (!armed) {
        armed = true;
        reset.textContent = '¿SEGURO? TOCA DE NUEVO';
        timer = setTimeout(() => {
          armed = false;
          reset.textContent = 'BORRAR PROGRESO';
        }, 4000);
        return;
      }
      clearTimeout(timer);
      this.hideOverlay();
      api.reset();
    }, 'ui:deny');
    reset.style.marginTop = '.6em';
    card.appendChild(reset);

    const close = button('CERRAR', 'primary', () => {
      clearTimeout(timer);
      Storage.flush();
      this.hideOverlay();
      if (onClose) onClose();
    }, 'ui:back');
    close.style.marginTop = '.6em';
    card.appendChild(close);

    scr.appendChild(card);
    clear(this.over);
    this.over.appendChild(scr);
  }
  }
