import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { formatMoney } from '../core/util.js';

// Economía de la partida. Todo el dinero ganado entra directamente en el guardado
// (si se cierra el juego a mitad de partida no se pierde nada).
// Los ingresos se multiplican por el nivel de búsqueda: más riesgo, más dinero.

export const BALANCE = {
  SURVIVAL_BASE: 1.5,            // $ por segundo
  SURVIVAL_PER_LEVEL: 1.0,       // $ extra por segundo y nivel de búsqueda
  DISTANCE_PER_METER: 0.05,
  HEAT_MULT_PER_LEVEL: 0.25,
  HEAT_MULT_MAX: 3.5,
  DRIFT_MIN_TIME: 0.8,           // s
  DRIFT_MIN_SPEED: 12,           // m/s
  DRIFT_RATE: 0.6,               // puntos por (m/s · s)
  ESCAPE_PER_LEVEL: 200,
  ESCAPE_PER_SECOND: 2,
  DODGE_MISSILE: 150,
  CLOSE_JET: 120,
  EVENT_BASE: 250,
  BONUS_PER_SURVIVAL_SECOND: 1,
  BONUS_PER_PEAK_LEVEL: 75,
  BONUS_PER_ESCAPE: 100,
  MIN_SURVIVAL_FOR_BONUS: 10,
  FLUSH_INTERVAL: 1.2,
  SMALL_REWARD: 40,
  BIG_REWARD: 500
};

export const CATEGORIES = {
  survival: 'Supervivencia',
  distance: 'Distancia recorrida',
  props: 'Destrucción',
  police: 'Policías derribados',
  drift: 'Derrapes',
  escape: 'Escapes',
  events: 'Eventos militares',
  dodge: 'Esquivas',
  pickup: 'Objetos',
  mission: 'Misiones',
  bonus: 'Bonus de partida'
};

// Estas categorías no generan aviso flotante (tienen su propio cartel o son continuas).
const SILENT = { survival: true, distance: true, bonus: true, mission: true };
// Estas no hacen sonar la moneda (ya tienen sonido propio).
const NO_COIN = { pickup: true, escape: true };

const TOAST_LABEL = {
  props: 'Destrucción',
  police: 'Policía derribada',
  drift: 'Derrape',
  escape: '¡Escapaste!',
  events: 'Evento superado',
  dodge: '¡Esquivado!',
  pickup: 'Dinero'
};

function blankRun() {
  return {
    active: false, survival: 0, distance: 0, earned: 0, byCat: {},
    props: 0, police: 0, drifts: 0, bestDrift: 0, pickups: 0, escapes: 0,
    events: 0, dodges: 0, missions: 0, peakHeat: 0
  };
}

export class Economy {
  constructor() {
    this.player = null;
    this.level = 0;
    this.run = blankRun();
    this.lastSummary = null;
    this.acc = {};
    this._flushT = 0;
    this._tick = 0;
    this._paySurv = 0;
    this._payDist = 0;
    this._drift = { t: 0, pts: 0 };

    this._offs = [
      bus.on('heat:level', (e) => {
        this.level = e.level;
        if (this.run.active && e.level > this.run.peakHeat) this.run.peakHeat = e.level;
      }),
      bus.on('prop:destroyed', (e) => {
        if (!this.run.active || !this.player || e.vehicle !== this.player) return;
        this.run.props++;
        this.earn(e.reward, 'props');
      }),
      bus.on('police:destroyed', (e) => {
        if (!this.run.active) return;
        this.run.police++;
        Storage.get().stats.vehiclesDestroyed++;
        this.earn(e.reward, 'police');
      }),
      bus.on('heat:escaped', (e) => {
        if (!this.run.active) return;
        this.run.escapes++;
        this.earn(BALANCE.ESCAPE_PER_LEVEL * e.peak + BALANCE.ESCAPE_PER_SECOND * e.duration, 'escape');
        bus.emit('reward:big');
      }),
      bus.on('jet:pass', (e) => {
        const p = this.player;
        if (!this.run.active || !p || p.destroyed) return;
        if (e.dist < 60) this.earn(BALANCE.CLOSE_JET, 'dodge');
      }),
      bus.on('missile:exploded', (e) => {
        const p = this.player;
        const m = e.missile;
        if (!this.run.active || !p || p.destroyed || !m || m.target !== p) return;
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d > (m.radius || 10)) {
          this.run.dodges++;
          this.earn(BALANCE.DODGE_MISSILE, 'dodge');
        }
      }),
      bus.on('event:ended', () => {
        if (!this.run.active) return;
        this.run.events++;
        this.earn(BALANCE.EVENT_BASE * (1 + Math.floor(this.run.survival / 240)), 'events');
      })
    ];
  }

  setPlayer(vehicle) {
    this.player = vehicle;
  }

  start() {
    this.run = blankRun();
    this.run.active = true;
    this.level = 0;
    this.acc = {};
    this._flushT = 0;
    this._tick = 0;
    this._paySurv = 0;
    this._payDist = 0;
    this._drift.t = 0;
    this._drift.pts = 0;
  }

  multiplier() {
    return Math.min(BALANCE.HEAT_MULT_MAX, 1 + BALANCE.HEAT_MULT_PER_LEVEL * this.level);
  }

  // Cuenta una estadística de la partida (pickups, missions...).
  note(key) {
    if (this.run.active && typeof this.run[key] === 'number') this.run[key]++;
  }

  // Ingresa dinero. noMult = true para recompensas que no deben multiplicarse.
  // Devuelve lo realmente cobrado.
  earn(amount, cat, noMult) {
    if (!this.run.active || !(amount > 0)) return 0;
    const paid = Math.round(amount * (noMult ? 1 : this.multiplier()));
    if (paid <= 0) return 0;
    Storage.addMoney(paid, cat);
    const r = this.run;
    r.earned += paid;
    r.byCat[cat] = (r.byCat[cat] || 0) + paid;
    if (!SILENT[cat]) this.acc[cat] = (this.acc[cat] || 0) + paid;
    return paid;
  }

  // ctx: { player, heatLevel, running }
  update(dt, ctx) {
    const r = this.run;
    if (!r.active || !ctx.running) return;
    const p = ctx.player;
    if (!p || p.destroyed) return;
    this.level = ctx.heatLevel || 0;
    if (this.level > r.peakHeat) r.peakHeat = this.level;

    r.survival += dt;
    const step = p.speed * dt;
    r.distance += step;
    this._paySurv += dt * (BALANCE.SURVIVAL_BASE + BALANCE.SURVIVAL_PER_LEVEL * this.level);
    this._payDist += step * BALANCE.DISTANCE_PER_METER;

    this._tick += dt;
    if (this._tick >= 1) {
      this._tick = 0;
      this.earn(this._paySurv, 'survival');
      this.earn(this._payDist, 'distance');
      this._paySurv = 0;
      this._payDist = 0;
    }

    // Derrapes: se cobran al terminar, si duraron lo suficiente
    const dr = this._drift;
    if (p.sliding && p.speed > BALANCE.DRIFT_MIN_SPEED) {
      dr.t += dt;
      dr.pts += dt * p.speed * BALANCE.DRIFT_RATE;
    } else if (dr.t > 0) {
      this._endDrift();
    }

    this._flushT += dt;
    if (this._flushT >= BALANCE.FLUSH_INTERVAL) {
      this._flushT = 0;
      this._flush();
    }
  }

  _endDrift() {
    const dr = this._drift;
    if (dr.t >= BALANCE.DRIFT_MIN_TIME && dr.pts > 0) {
      const paid = this.earn(dr.pts, 'drift');
      this.run.drifts++;
      if (paid > this.run.bestDrift) this.run.bestDrift = paid;
    }
    dr.t = 0;
    dr.pts = 0;
  }

  // Agrupa los ingresos recientes en avisos flotantes.
  _flush() {
    let coin = 0;
    for (const k of Object.keys(this.acc)) {
      const v = this.acc[k];
      if (!(v > 0)) continue;
      if (!NO_COIN[k]) coin += v;
      bus.emit('hud:toast', { text: '+' + formatMoney(v) + ' ' + (TOAST_LABEL[k] || k), kind: 'money' });
    }
    this.acc = {};
    if (coin >= BALANCE.BIG_REWARD) bus.emit('reward:big');
    else if (coin >= BALANCE.SMALL_REWARD) bus.emit('reward:small');
  }

  // Cierra la partida: paga el bonus, actualiza las estadísticas y devuelve el resumen.
  finish() {
    const r = this.run;
    if (!r.active) return this.lastSummary;
    this._endDrift();
    this.acc = {};

    const st = Storage.get().stats;
    const prevBest = st.bestSurvival;
    let bonus = 0;
    if (r.survival >= BALANCE.MIN_SURVIVAL_FOR_BONUS) {
      bonus = Math.floor(r.survival * BALANCE.BONUS_PER_SURVIVAL_SECOND) +
        r.peakHeat * BALANCE.BONUS_PER_PEAK_LEVEL + r.escapes * BALANCE.BONUS_PER_ESCAPE;
    }
    if (bonus > 0) this.earn(bonus, 'bonus', true);
    r.active = false;

    st.runs++;
    st.totalSurvival += r.survival;
    st.totalDistance += r.distance;
    st.bestSurvival = Math.max(st.bestSurvival, r.survival);
    st.bestHeat = Math.max(st.bestHeat, r.peakHeat);
    Storage.flush();

    this.lastSummary = {
      survival: r.survival,
      distance: r.distance,
      earned: r.earned,
      bonus,
      byCat: Object.assign({}, r.byCat),
      props: r.props,
      police: r.police,
      drifts: r.drifts,
      bestDrift: r.bestDrift,
      pickups: r.pickups,
      escapes: r.escapes,
      events: r.events,
      dodges: r.dodges,
      missions: r.missions,
      peakHeat: r.peakHeat,
      record: r.survival > prevBest && r.survival >= BALANCE.MIN_SURVIVAL_FOR_BONUS,
      bestSurvival: st.bestSurvival,
      money: Storage.get().money
    };
    return this.lastSummary;
  }

  dispose() {
    for (const off of this._offs) off();
    this._offs.length = 0;
  }
}

// Devuelve una lista de errores (vacía = correcto). No toca el dinero del jugador.
export function selfTestEconomy() {
  const errors = [];
  for (const k of Object.keys(BALANCE)) {
    if (!Number.isFinite(BALANCE[k]) || BALANCE[k] < 0) errors.push('BALANCE.' + k + ' no es un número válido');
  }
  for (const k of Object.keys(TOAST_LABEL)) {
    if (!CATEGORIES[k]) errors.push('Aviso de dinero para una categoría inexistente: "' + k + '"');
  }
  for (const k of Object.keys(SILENT)) {
    if (!CATEGORIES[k]) errors.push('Categoría silenciosa inexistente: "' + k + '"');
  }
  return errors;
      }
