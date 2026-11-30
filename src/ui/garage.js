import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { CONFIG } from '../core/config.js';
import { clamp, formatMoney } from '../core/util.js';
import { VEHICLES, CATEGORIES, getVehicle } from '../vehicles/catalog.js';
import { uiStats, upgradeCost } from '../vehicles/stats.js';

// Garaje: ver todos los vehículos (comprados y bloqueados), estadísticas, comparación,
// compra, selección del vehículo activo y mejoras.
//
// handlers = { onPreview(def), onClose() }

function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

const STAT_ROWS = [
  { key: 'speed', label: 'Velocidad', val: (d, up) => Math.round(d.vmax * (1 + 0.04 * up.engine)) + ' km/h' },
  { key: 'accel', label: 'Aceleración', val: (d) => d.acc.toFixed(1) + ' / 10' },
  { key: 'handling', label: 'Maniobrabilidad', val: (d) => d.hand.toFixed(1) + ' / 10' },
  { key: 'drift', label: 'Derrape', val: (d) => d.drift.toFixed(1) + ' / 10' },
  { key: 'durability', label: 'Resistencia', val: (d) => d.dur.toFixed(1) + ' / 10' },
  { key: 'braking', label: 'Frenado', val: (d) => d.brk.toFixed(1) + ' / 10' },
  { key: 'weight', label: 'Peso', val: (d) => d.mass + ' kg' }
];

const UP_INFO = {
  engine: '+4% velocidad máx. y +6% aceleración por nivel',
  grip: '+5% agarre por nivel',
  armor: '+10% resistencia por nivel',
  brakes: '+6% frenada por nivel'
};

const catLabel = (id) => {
  const c = CATEGORIES.find((x) => x.id === id);
  return c ? c.label : id;
};

export class Garage {
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this.isOpen = false;
    this.filter = 'all';
    this.viewId = null;
    this.compareId = null;
    this._offMoney = null;
    this._toastT = null;

    const w = h('div', 'ui-screen g-wrap');
    w.style.display = 'none';
    this.wrap = w;

    const top = h('div', 'g-top');
    this.backBtn = h('button', 'ui-btn small', '← VOLVER');
    this.backBtn.type = 'button';
    this.backBtn.addEventListener('click', () => {
      bus.emit('ui:back');
      this.close();
      if (this.h.onClose) this.h.onClose();
    });
    top.appendChild(this.backBtn);
    top.appendChild(h('h2', '', 'GARAJE'));
    this.countEl = h('div', 'g-chip', '');
    this.moneyEl = h('div', 'g-chip money', '');
    top.appendChild(this.countEl);
    top.appendChild(this.moneyEl);
    w.appendChild(top);

    const main = h('div', 'g-main');
    const list = h('div', 'g-list');
    this.tabsEl = h('div', 'g-tabs');
    this.cardsEl = h('div', 'g-cards');
    list.appendChild(this.tabsEl);
    list.appendChild(this.cardsEl);
    main.appendChild(list);

    this.viewEl = h('div', 'g-view');
    main.appendChild(this.viewEl);

    this.detailEl = h('div', 'g-detail');
    main.appendChild(this.detailEl);
    w.appendChild(main);

    this.toastEl = h('div', 'g-toast', '');
    w.appendChild(this.toastEl);
    root.appendChild(w);

    this.cardsEl.addEventListener('click', (ev) => {
      const card = ev.target.closest ? ev.target.closest('.g-card') : null;
      if (card) this._view(card.getAttribute('data-id'), true);
    });
  }

  open() {
    const sv = Storage.get();
    this.isOpen = true;
    this.wrap.style.display = 'flex';
    this.filter = 'all';
    this.viewId = sv.selected;
    this.compareId = sv.selected;
    this._offMoney = bus.on('money:changed', () => {
      this._updateHeader();
      this._detail();
    });
    this._updateHeader();
    this._tabs();
    this._cards();
    this._view(this.viewId, false);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.wrap.style.display = 'none';
    if (this._offMoney) {
      this._offMoney();
      this._offMoney = null;
    }
  }

  _msg(text) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => this.toastEl.classList.remove('show'), 2200);
  }

  _updateHeader() {
    const sv = Storage.get();
    this.moneyEl.textContent = formatMoney(sv.money);
    this.countEl.textContent = sv.owned.length + ' / ' + VEHICLES.length;
  }

  // ---------- Filtros ----------
  _tabs() {
    clearEl(this.tabsEl);
    const tabs = [['all', 'Todos'], ['owned', 'Míos'], ['locked', 'Bloqueados']];
    for (const c of CATEGORIES) tabs.push([c.id, c.label]);
    for (const t of tabs) {
      const b = h('button', 'g-tab' + (this.filter === t[0] ? ' on' : ''), t[1]);
      b.type = 'button';
      b.addEventListener('click', () => {
        bus.emit('ui:tab');
        this.filter = t[0];
        for (const c of this.tabsEl.children) c.classList.remove('on');
        b.classList.add('on');
        this.cardsEl.scrollTop = 0;
        this._cards();
      });
      this.tabsEl.appendChild(b);
    }
  }

  _cards() {
    const sv = Storage.get();
    const owned = new Set(sv.owned);
    const f = this.filter;
    const list = VEHICLES.filter((v) => {
      if (f === 'all') return true;
      if (f === 'owned') return owned.has(v.id);
      if (f === 'locked') return !owned.has(v.id);
      return v.category === f;
    });
    list.sort((a, b) => a.price - b.price);

    const top = this.cardsEl.scrollTop;
    clearEl(this.cardsEl);
    if (list.length === 0) {
      const e = h('div', 'g-cs', 'No hay vehículos en esta lista.');
      e.style.padding = '1em';
      this.cardsEl.appendChild(e);
      return;
    }
    for (const v of list) {
      const own = owned.has(v.id);
      const c = h('div', 'g-card');
      c.setAttribute('data-id', v.id);
      c.appendChild(h('div', 'g-cn', (own ? '' : '🔒 ') + v.name));
      const s = h('div', 'g-cs');
      s.appendChild(document.createTextNode(catLabel(v.category) + ' · '));
      const b = h('b', own ? 'own' : '', sv.selected === v.id ? 'ACTIVO' : own ? 'TUYO' : formatMoney(v.price));
      s.appendChild(b);
      c.appendChild(s);
      this.cardsEl.appendChild(c);
    }
    this.cardsEl.scrollTop = top;
    this._mark();
  }

  _mark() {
    const sv = Storage.get();
    for (const c of this.cardsEl.children) {
      const id = c.getAttribute ? c.getAttribute('data-id') : null;
      if (!id) continue;
      c.classList.toggle('view', id === this.viewId);
      c.classList.toggle('active', id === sv.selected);
      c.classList.toggle('locked', sv.owned.indexOf(id) < 0);
    }
  }

  // ---------- Vehículo en pantalla ----------
  _view(id, sound) {
    const def = getVehicle(id);
    if (!def) return;
    this.viewId = id;
    if (sound) {
      bus.emit('ui:click');
      bus.emit('garage:preview', { engine: def.engine });
    }
    if (this.h.onPreview) this.h.onPreview(def);
    this._mark();
    this._viewPanel(def);
    this._detail();
  }

  _viewPanel(def) {
    clearEl(this.viewEl);
    this.viewEl.appendChild(h('div', 'g-name', def.name));
    this.viewEl.appendChild(h('div', 'g-tag', catLabel(def.category)));
    const b = h('button', 'ui-btn small', '🔊 PROBAR MOTOR');
    b.type = 'button';
    b.addEventListener('click', () => {
      bus.emit('ui:click');
      bus.emit('garage:preview', { engine: def.engine });
    });
    this.viewEl.appendChild(b);
  }

  // ---------- Detalle, comparación, compra y mejoras ----------
  _pcts(def) {
    const up = Storage.getUpgrades(def.id);
    const s = uiStats(def, up);
    return { up, pct: {
      speed: s.speed, accel: s.accel, handling: s.handling, drift: s.drift,
      durability: s.durability, braking: s.braking, weight: clamp(s.weight / 60, 0, 100)
    } };
  }

  _detail() {
    const def = getVehicle(this.viewId);
    if (!def) return;
    const sv = Storage.get();
    const own = sv.owned.indexOf(def.id) >= 0;
    const active = sv.selected === def.id;
    const el = this.detailEl;
    const top = el.scrollTop;
    clearEl(el);

    const head = h('div', 'g-det-h');
    head.appendChild(h('b', '', def.name));
    head.appendChild(h('span', '', active ? 'ACTIVO' : own ? 'TUYO' : formatMoney(def.price)));
    el.appendChild(head);

    const me = this._pcts(def);
    const cmpDef = getVehicle(this.compareId);
    const showCmp = !!cmpDef && cmpDef.id !== def.id;
    const cmp = showCmp ? this._pcts(cmpDef) : null;

    for (const r of STAT_ROWS) {
      const box = h('div', 'g-stat');
      const t = h('div', 'g-stat-t');
      const l = h('span', '', r.label);
      const right = h('span', '');
      right.appendChild(document.createTextNode(r.val(def, me.up)));
      if (cmp) {
        const diff = Math.round(me.pct[r.key] - cmp.pct[r.key]);
        let cls = 'eq';
        if (r.key !== 'weight') cls = diff > 0 ? 'up' : diff < 0 ? 'dn' : 'eq';
        const d = h('b', 'g-d ' + cls, (diff > 0 ? '+' : diff < 0 ? '−' : '=') + (diff === 0 ? '' : Math.abs(diff)));
        right.appendChild(d);
      }
      t.appendChild(l);
      t.appendChild(right);
      box.appendChild(t);
      const bar = h('div', 'g-bar');
      const fill = h('i', '');
      fill.style.width = clamp(me.pct[r.key], 0, 100) + '%';
      bar.appendChild(fill);
      box.appendChild(bar);
      if (cmp) {
        const cb = h('div', 'g-cmp');
        const cf = h('i', '');
        cf.style.width = clamp(cmp.pct[r.key], 0, 100) + '%';
        cb.appendChild(cf);
        box.appendChild(cb);
      }
      el.appendChild(box);
    }

    if (showCmp) {
      el.appendChild(h('div', 'g-cmpnote', 'Barra gris y diferencias: comparado con ' + cmpDef.name));
    } else {
      el.appendChild(h('div', 'g-cmpnote', 'Toca otro vehículo para compararlo con este.'));
    }

    // Acciones
    const acts = h('div', 'g-acts');
    if (own) {
      const b = h('button', 'ui-btn ' + (active ? 'off' : 'primary'), active ? 'VEHÍCULO ACTIVO' : 'SELECCIONAR');
      b.type = 'button';
      b.addEventListener('click', () => this._selectVehicle(def));
      acts.appendChild(b);
    } else {
      const afford = sv.money >= def.price;
      const b = h('button', 'ui-btn gold' + (afford ? '' : ' off'), 'COMPRAR ' + formatMoney(def.price));
      b.type = 'button';
      b.addEventListener('click', () => this._buy(def));
      acts.appendChild(b);
      if (!afford) acts.appendChild(h('div', 'g-cmpnote', 'Te faltan ' + formatMoney(def.price - sv.money)));
    }
    if (this.compareId !== def.id) {
      const c = h('button', 'ui-btn small', 'USAR COMO REFERENCIA');
      c.type = 'button';
      c.addEventListener('click', () => {
        bus.emit('ui:tab');
        this.compareId = def.id;
        this._detail();
      });
      acts.appendChild(c);
    }
    el.appendChild(acts);

    // Mejoras
    if (own) {
      el.appendChild(h('div', 'g-cmpnote', 'MEJORAS'));
      for (const key of CONFIG.UPGRADE_KEYS) {
        const lvl = me.up[key];
        const row = h('div', 'g-up');
        const t = h('div', 'g-up-t');
        t.appendChild(h('b', '', CONFIG.UPGRADE_LABELS[key]));
        const pips = h('div', 'g-pips');
        for (let i = 0; i < CONFIG.MAX_UPGRADE_LEVEL; i++) pips.appendChild(h('i', i < lvl ? 'on' : ''));
        t.appendChild(pips);
        row.appendChild(t);
        row.appendChild(h('small', '', UP_INFO[key]));
        if (lvl >= CONFIG.MAX_UPGRADE_LEVEL) {
          const m = h('button', 'ui-btn small off', 'MÁXIMO');
          m.type = 'button';
          row.appendChild(m);
        } else {
          const cost = upgradeCost(def, key, lvl);
          const afford = sv.money >= cost;
          const b = h('button', 'ui-btn small' + (afford ? '' : ' off'), 'MEJORAR ' + formatMoney(cost));
          b.type = 'button';
          b.addEventListener('click', () => this._upgrade(def, key, lvl, cost));
          row.appendChild(b);
        }
        el.appendChild(row);
      }
    } else {
      el.appendChild(h('div', 'g-cmpnote', 'Compra este vehículo para poder mejorarlo.'));
    }
    el.scrollTop = top;
  }

  _buy(def) {
    const sv = Storage.get();
    if (sv.owned.indexOf(def.id) >= 0) return;
    if (!Storage.spendMoney(def.price, 'vehicle')) {
      bus.emit('ui:deny');
      this._msg('Te faltan ' + formatMoney(def.price - sv.money));
      return;
    }
    sv.owned.push(def.id);
    sv.selected = def.id;
    Storage.save();
    Storage.flush();
    bus.emit('ui:buy');
    bus.emit('garage:preview', { engine: def.engine });
    this._msg('¡' + def.name + ' comprado y seleccionado!');
    this._updateHeader();
    this._cards();
    this._detail();
  }

  _selectVehicle(def) {
    const sv = Storage.get();
    if (sv.owned.indexOf(def.id) < 0 || sv.selected === def.id) return;
    sv.selected = def.id;
    Storage.save();
    bus.emit('ui:select');
    this._msg(def.name + ' es ahora tu vehículo');
    this._mark();
    this._cards();
    this._detail();
  }

  _upgrade(def, key, lvl, cost) {
    if (!Storage.spendMoney(cost, 'upgrade')) {
      bus.emit('ui:deny');
      this._msg('Te faltan ' + formatMoney(cost - Storage.get().money));
      return;
    }
    Storage.setUpgradeLevel(def.id, key, lvl + 1);
    Storage.flush();
    bus.emit('ui:buy');
    this._msg(CONFIG.UPGRADE_LABELS[key] + ' nivel ' + (lvl + 1));
    this._detail();
  }
    }
