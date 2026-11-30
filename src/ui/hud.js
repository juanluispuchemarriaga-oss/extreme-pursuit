import { bus } from '../core/events.js';
import { clamp, formatMoney, formatTime } from '../core/util.js';

// Interfaz de juego (HUD). Inyecta su propio CSS, así funciona sin style.css.
// No captura toques: los controles táctiles están en touch.js.
//
// hud.update(dt, d) cada frame, con d = {
//   player, money, survival, heatLevel, heatProgress, biome,
//   mission (missions.current), effects (pickups.effects()), threat (missiles.threat(player))
// }
// La flecha del objetivo asume la cámara con orientación fija (followHeading = 0).

const CSS = `
#hud{position:fixed;inset:0;pointer-events:none;z-index:40}
.ep-hud{position:absolute;inset:0;--f:clamp(11px,2.3vmin,17px);font-size:var(--f);color:#fff;
  font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-shadow:0 1px 3px rgba(0,0,0,.75);
  -webkit-user-select:none;user-select:none}
.ep-hud *{box-sizing:border-box}
.ep-hud .chip{display:inline-flex;align-items:center;gap:.4em;padding:.3em .75em;border-radius:999px;
  background:rgba(10,14,22,.58);border:1px solid rgba(255,255,255,.2);font-weight:800;
  font-variant-numeric:tabular-nums;transition:transform .15s}
.ep-hud .chip.pulse{transform:scale(1.14);border-color:#6dff9a}
.ep-hud .hl{position:absolute;left:calc(env(safe-area-inset-left,0px) + 10px);top:calc(env(safe-area-inset-top,0px) + 8px);
  display:flex;flex-direction:column;gap:.45em;align-items:flex-start}
.ep-hud .row{display:flex;gap:.5em}
.ep-hud .heat{padding:.3em .7em;border-radius:.8em;background:rgba(10,14,22,.58);border:1px solid rgba(255,255,255,.2);min-width:9em}
.ep-hud .stars{display:block;font-size:1.15em;letter-spacing:.1em;color:#777;font-weight:800}
.ep-hud .heat.l1 .stars,.ep-hud .heat.l2 .stars{color:#ffd23f}
.ep-hud .heat.l3 .stars,.ep-hud .heat.l4 .stars{color:#ff8a1c}
.ep-hud .heat.l5 .stars,.ep-hud .heat.l6 .stars{color:#ff3b3b}
.ep-hud .bar{height:.4em;border-radius:99px;background:rgba(255,255,255,.18);overflow:hidden;margin-top:.25em}
.ep-hud .bar i{display:block;height:100%;width:0;background:#ffd23f;transition:width .2s}
.ep-hud .heat.l3 .bar i,.ep-hud .heat.l4 .bar i{background:#ff8a1c}
.ep-hud .heat.l5 .bar i,.ep-hud .heat.l6 .bar i{background:#ff3b3b}
.ep-hud .biome{font-size:.85em;opacity:.8;padding-left:.3em}
.ep-hud .hc{position:absolute;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 8px);
  width:min(44vw,26em);display:flex;flex-direction:column;align-items:center;gap:.5em}
.ep-hud .mission{display:none;width:100%;padding:.5em .8em;border-radius:.9em;background:rgba(10,14,22,.62);
  border:1px solid rgba(255,214,63,.55)}
.ep-hud .mission.show{display:block}
.ep-hud .mt{display:flex;justify-content:space-between;gap:.6em;font-weight:800}
.ep-hud .mt b{color:#ffd23f;letter-spacing:.06em}
.ep-hud .mr{color:#6dff9a}
.ep-hud .md{font-size:.92em;opacity:.95}
.ep-hud .mx{font-size:.88em;opacity:.8;font-variant-numeric:tabular-nums}
.ep-hud .mbar{height:.4em;border-radius:99px;background:rgba(255,255,255,.18);overflow:hidden;margin-top:.3em}
.ep-hud .mbar i{display:block;height:100%;width:0;background:#6dff9a;transition:width .2s}
.ep-hud .mtime{font-weight:800;font-variant-numeric:tabular-nums;margin-top:.2em}
.ep-hud .mtime.urgent{color:#ff5a4a}
.ep-hud .arrow{display:none;align-items:center;gap:.5em;padding:.2em .7em;border-radius:99px;background:rgba(10,14,22,.58);
  border:1px solid rgba(255,255,255,.2);font-weight:800}
.ep-hud .arrow.show{display:flex}
.ep-hud .ai{display:inline-block;font-size:1.5em;color:#ffd23f;line-height:1;transition:transform .1s}
.ep-hud .warn{display:none;padding:.3em .9em;border-radius:99px;background:rgba(200,20,20,.85);font-weight:900;
  letter-spacing:.08em;animation:ep-blink .4s infinite alternate}
.ep-hud .warn.show{display:block}
.ep-hud .hr{position:absolute;right:calc(env(safe-area-inset-right,0px) + 10px);top:calc(env(safe-area-inset-top,0px) + 66px);
  display:flex;flex-direction:column;align-items:flex-end;gap:.4em;width:9em}
.ep-hud .speed{padding:.15em .7em;border-radius:.8em;background:rgba(10,14,22,.58);border:1px solid rgba(255,255,255,.2);
  display:flex;align-items:baseline;gap:.3em}
.ep-hud .speed b{font-size:2em;font-variant-numeric:tabular-nums;min-width:2.2em;text-align:right}
.ep-hud .speed small{opacity:.75}
.ep-hud .hp{width:100%;height:.75em;border-radius:99px;background:rgba(0,0,0,.5);border:1px solid rgba(255,255,255,.25);overflow:hidden}
.ep-hud .hp i{display:block;height:100%;width:100%;background:#4cd964;transition:width .15s,background .2s}
.ep-hud .hp.low i{background:#ff3b3b;animation:ep-blink .35s infinite alternate}
.ep-hud .fx{display:flex;flex-direction:column;gap:.3em;width:100%}
.ep-hud .fxc{display:none;padding:.15em .5em;border-radius:.6em;background:rgba(10,14,22,.62);
  border-left:.35em solid var(--c,#fff);font-size:.85em;font-weight:800}
.ep-hud .fxc.show{display:block}
.ep-hud .fxc i{display:block;height:.3em;border-radius:99px;background:var(--c,#fff);margin-top:.2em;width:100%}
.ep-hud .toasts{position:absolute;left:calc(env(safe-area-inset-left,0px) + 10px);top:calc(env(safe-area-inset-top,0px) + 9.5em);
  display:flex;flex-direction:column;gap:.25em;align-items:flex-start}
.ep-hud .toast{padding:.2em .7em;border-radius:.6em;background:rgba(10,14,22,.62);font-weight:800;font-size:.95em;
  border-left:.3em solid #6dff9a;animation:ep-toast 2.2s forwards}
.ep-hud .toast.mission{border-color:#ffd23f}
.ep-hud .toast.danger{border-color:#ff5a4a}
.ep-hud .toast.pickup{border-color:var(--c,#5ff3ff)}
.ep-hud .banner{position:absolute;left:50%;top:26%;transform:translate(-50%,-50%);text-align:center;opacity:0;
  pointer-events:none;transition:opacity .25s;width:90vw}
.ep-hud .banner.show{opacity:1}
.ep-hud .banner b{display:block;font-size:2.3em;font-weight:900;letter-spacing:.06em;color:#ffd23f}
.ep-hud .banner span{display:block;font-size:1.15em;margin-top:.2em}
.ep-hud .banner.danger b{color:#ff4a3a;animation:ep-blink .3s infinite alternate}
.ep-hud .banner.good b{color:#6dff9a}
.ep-hud .banner.bad b{color:#ff7a6a}
.ep-hud .flash{position:absolute;inset:0;background:radial-gradient(transparent 45%,rgba(255,0,0,.75));opacity:0}
@keyframes ep-blink{from{opacity:1}to{opacity:.45}}
@keyframes ep-toast{0%{opacity:0;transform:translateX(-12px)}10%{opacity:1;transform:none}80%{opacity:1}100%{opacity:0}}
`;

function ensureStyle() {
  if (document.getElementById('ep-hud-style')) return;
  const s = document.createElement('style');
  s.id = 'ep-hud-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export class HUD {
  constructor(root) {
    this.root = root || document.getElementById('hud') || document.body;
    this.player = null;
    this.visible = false;
    this.cache = {};
    this.fxEls = {};
    this.e = {};
    this._bannerT = null;
    this._pulseT = null;
    ensureStyle();
    this._build();
    this._bind();
    this.hide();
  }

  _build() {
    const el = document.createElement('div');
    el.className = 'ep-hud';
    el.innerHTML =
      '<div class="hl">' +
        '<div class="row"><div class="chip" data-e="chipMoney"><span data-e="money">$0</span></div>' +
        '<div class="chip"><span data-e="time">00:00</span></div></div>' +
        '<div class="heat" data-e="heat"><span class="stars" data-e="stars"></span><div class="bar"><i data-e="heatbar"></i></div></div>' +
        '<div class="biome" data-e="biome"></div>' +
      '</div>' +
      '<div class="hc">' +
        '<div class="mission" data-e="mission">' +
          '<div class="mt"><b data-e="mTitle"></b><span class="mr" data-e="mReward"></span></div>' +
          '<div class="md" data-e="mDesc"></div><div class="mx" data-e="mText"></div>' +
          '<div class="mbar"><i data-e="mBar"></i></div><div class="mtime" data-e="mTime"></div>' +
        '</div>' +
        '<div class="arrow" data-e="arrow"><span class="ai" data-e="arrowI">▲</span><span data-e="arrowD"></span></div>' +
        '<div class="warn" data-e="warn"></div>' +
      '</div>' +
      '<div class="hr">' +
        '<div class="speed"><b data-e="speed">0</b><small>km/h</small></div>' +
        '<div class="hp" data-e="hpBox"><i data-e="hp"></i></div>' +
        '<div class="fx" data-e="fx"></div>' +
      '</div>' +
      '<div class="toasts" data-e="toasts"></div>' +
      '<div class="banner" data-e="banner"><b data-e="bTitle"></b><span data-e="bSub"></span></div>' +
      '<div class="flash" data-e="flash"></div>';
    this.root.appendChild(el);
    this.el = el;
    el.querySelectorAll('[data-e]').forEach((n) => { this.e[n.getAttribute('data-e')] = n; });
  }

  _bind() {
    this._offs = [
      bus.on('hud:toast', (e) => this.toast(e.text, e.kind, e.color)),
      bus.on('event:warning', (e) => this.banner(e.text, '', 'danger', e.seconds || 3)),
      bus.on('mission:started', (e) => {
        this.banner('NUEVA MISIÓN: ' + e.mission.title, e.mission.desc + ' · ' + formatMoney(e.mission.reward), 'mission', 3.5);
      }),
      bus.on('mission:completed', (e) => this.banner('¡MISIÓN COMPLETADA!', '+' + formatMoney(e.reward), 'good', 3)),
      bus.on('mission:failed', (e) => this.banner('MISIÓN FALLIDA', e.reason || '', 'bad', 2.8)),
      bus.on('heat:level', (e) => {
        if (e.up) this.banner('BÚSQUEDA NIVEL ' + e.level, '', 'danger', 1.6);
        else if (e.level > 0) this.toast('Búsqueda reducida', 'mission');
      }),
      bus.on('heat:escaped', () => this.banner('¡ESCAPASTE!', 'Persecución superada', 'good', 2.5)),
      bus.on('money:changed', (e) => { if (e.delta > 0) this._pulse(); }),
      bus.on('vehicle:damaged', (e) => {
        if (this.visible && e.vehicle === this.player && e.amount >= 3) this._flash(clamp(e.amount / 25, 0.15, 0.6));
      })
    ];
  }

  show() {
    this.visible = true;
    this.root.style.display = 'block';
    this.el.style.display = 'block';
  }

  hide() {
    this.visible = false;
    this.el.style.display = 'none';
  }

  reset() {
    this.cache = {};
    this.e.toasts.innerHTML = '';
    this.e.banner.classList.remove('show');
    this.e.flash.style.opacity = '0';
    for (const k of Object.keys(this.fxEls)) this.fxEls[k].el.classList.remove('show');
  }

  // ---------- Utilidades con caché (solo toca el DOM si cambia) ----------
  _set(key, el, val) {
    if (this.cache[key] !== val) {
      this.cache[key] = val;
      el.textContent = val;
    }
  }

  _w(key, el, pct) {
    const v = Math.round(clamp(pct, 0, 100));
    if (this.cache[key] !== v) {
      this.cache[key] = v;
      el.style.width = v + '%';
    }
  }

  _cls(key, el, cls, on) {
    if (this.cache[key] !== on) {
      this.cache[key] = on;
      el.classList.toggle(cls, on);
    }
  }

  _pulse() {
    const c = this.e.chipMoney;
    c.classList.add('pulse');
    clearTimeout(this._pulseT);
    this._pulseT = setTimeout(() => c.classList.remove('pulse'), 160);
  }

  _flash(v) {
    const f = this.e.flash;
    f.style.transition = 'none';
    f.style.opacity = String(v);
    void f.offsetWidth;
    f.style.transition = 'opacity .45s';
    f.style.opacity = '0';
  }

  toast(text, kind, color) {
    const box = this.e.toasts;
    while (box.children.length >= 4) box.removeChild(box.firstChild);
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || 'money');
    if (color) t.style.setProperty('--c', color);
    t.textContent = text;
    box.appendChild(t);
    setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 2300);
  }

  banner(title, sub, kind, seconds) {
    const b = this.e.banner;
    b.className = 'banner show ' + (kind || '');
    this.e.bTitle.textContent = title;
    this.e.bSub.textContent = sub || '';
    clearTimeout(this._bannerT);
    this._bannerT = setTimeout(() => b.classList.remove('show'), (seconds || 2.5) * 1000);
  }

  _fxChip(eff) {
    let c = this.fxEls[eff.type];
    if (!c) {
      const el = document.createElement('div');
      el.className = 'fxc';
      el.style.setProperty('--c', eff.color);
      const label = document.createElement('span');
      const bar = document.createElement('i');
      el.appendChild(label);
      el.appendChild(bar);
      this.e.fx.appendChild(el);
      c = { el, label, bar };
      this.fxEls[eff.type] = c;
    }
    return c;
  }

  // ---------- Actualización por frame ----------
  update(dt, d) {
    if (!this.visible) return;
    const e = this.e;
    const p = d.player || null;
    this.player = p;

    this._set('money', e.money, formatMoney(d.money || 0));
    this._set('time', e.time, formatTime(d.survival || 0));
    this._set('biome', e.biome, d.biome || '');

    // Búsqueda policial
    const lv = d.heatLevel || 0;
    let stars;
    if (lv === 0) stars = 'SIN BÚSQUEDA';
    else if (lv <= 5) stars = '★'.repeat(lv) + '☆'.repeat(5 - lv);
    else stars = '★ ×' + lv;
    this._set('stars', e.stars, stars);
    this._w('heatbar', e.heatbar, (lv === 0 ? 0 : d.heatProgress || 0) * 100);
    const hc = 'heat l' + Math.min(lv, 6);
    if (this.cache.heatCls !== hc) {
      this.cache.heatCls = hc;
      e.heat.className = hc;
    }

    // Vehículo
    if (p) {
      this._set('speed', e.speed, String(Math.round(p.kmh)));
      const hr = p.healthRatio;
      this._w('hp', e.hp, hr * 100);
      this._cls('hpLow', e.hpBox, 'low', hr < 0.3);
    }

    // Misión
    const m = d.mission || null;
    this._cls('mShow', e.mission, 'show', !!m);
    if (m) {
      this._set('mTitle', e.mTitle, (m.campaign ? '★ ' : '') + m.title);
      this._set('mReward', e.mReward, formatMoney(m.reward));
      this._set('mDesc', e.mDesc, m.desc);
      this._set('mText', e.mText, m.text);
      this._w('mBar', e.mBar, m.progress * 100);
      if (m.timeLeft !== null && m.timeLeft !== undefined) {
        this._set('mTime', e.mTime, 'Tiempo ' + formatTime(Math.ceil(m.timeLeft)));
        this._cls('mUrgent', e.mTime, 'urgent', m.timeLeft <= 10);
        e.mTime.style.display = 'block';
      } else {
        e.mTime.style.display = 'none';
      }
    }

    // Flecha hacia el objetivo (la pantalla tiene +Z hacia arriba y +X hacia la izquierda)
    const o = m && m.objective;
    this._cls('aShow', e.arrow, 'show', !!(o && p));
    if (o && p) {
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const deg = Math.round((Math.atan2(-dx, dz) * 180) / Math.PI);
      if (this.cache.deg !== deg) {
        this.cache.deg = deg;
        e.arrowI.style.transform = 'rotate(' + deg + 'deg)';
      }
      this._set('aDist', e.arrowD, Math.round(Math.hypot(dx, dz)) + ' m');
    }

    // Aviso de misil
    const th = d.threat || null;
    this._cls('wShow', e.warn, 'show', !!th);
    if (th) this._set('warn', e.warn, '⚠ MISIL ' + Math.round(th.dist) + ' m');

    // Ventajas activas
    const eff = d.effects || [];
    const seen = {};
    for (let i = 0; i < eff.length; i++) {
      const f = eff[i];
      seen[f.type] = true;
      const c = this._fxChip(f);
      if (!c.el.classList.contains('show')) c.el.classList.add('show');
      const key = 'fx_' + f.type;
      const txt = f.label + ' ' + Math.ceil(f.remaining) + 's';
      if (this.cache[key] !== txt) {
        this.cache[key] = txt;
        c.label.textContent = txt;
      }
      c.bar.style.width = clamp((f.remaining / Math.max(0.01, f.duration)) * 100, 0, 100).toFixed(0) + '%';
    }
    for (const k of Object.keys(this.fxEls)) {
      if (!seen[k]) this.fxEls[k].el.classList.remove('show');
    }
  }

  dispose() {
    for (const off of this._offs) off();
    this._offs.length = 0;
    clearTimeout(this._bannerT);
    clearTimeout(this._pulseT);
    if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
  }
  }
