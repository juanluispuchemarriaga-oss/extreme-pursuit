import { bus } from '../core/events.js';

// Máquina de estados del juego. Solo permite transiciones válidas.
// Los ajustes son una pantalla superpuesta (desde el menú o la pausa), no un estado.

export const GAME_STATES = ['boot', 'menu', 'garage', 'playing', 'paused', 'gameover'];

const ALLOWED = {
  boot: ['menu'],
  menu: ['garage', 'playing'],
  garage: ['menu', 'playing'],
  playing: ['paused', 'gameover'],
  paused: ['playing', 'menu'],
  gameover: ['menu', 'playing', 'garage']
};

export class GameState {
  constructor() {
    this.state = 'boot';
    this.prev = null;
  }

  is(...names) {
    return names.indexOf(this.state) >= 0;
  }

  can(next) {
    const a = ALLOWED[this.state];
    return !!a && a.indexOf(next) >= 0;
  }

  // Devuelve true si el cambio se realizó (o ya estaba en ese estado).
  set(next) {
    if (next === this.state) return true;
    if (!this.can(next)) {
      console.warn('[Estado] Transición no permitida: ' + this.state + ' -> ' + next);
      return false;
    }
    this.prev = this.state;
    this.state = next;
    bus.emit('state:changed', { state: next, prev: this.prev });
    return true;
  }
}

// Devuelve una lista de errores (vacía = correcto).
export function selfTestState() {
  const errors = [];
  for (const s of GAME_STATES) {
    if (!ALLOWED[s]) errors.push('Estado "' + s + '" sin transiciones definidas');
  }
  for (const k of Object.keys(ALLOWED)) {
    if (GAME_STATES.indexOf(k) < 0) errors.push('Estado desconocido en la tabla: "' + k + '"');
    for (const t of ALLOWED[k]) {
      if (GAME_STATES.indexOf(t) < 0) errors.push('Transición a un estado desconocido: ' + k + ' -> ' + t);
    }
  }
  return errors;
  }
