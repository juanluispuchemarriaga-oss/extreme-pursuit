// Bus de eventos para conectar módulos sin dependencias circulares.

export class EventBus {
  constructor() {
    this.map = new Map();
  }

  on(name, fn) {
    if (!this.map.has(name)) this.map.set(name, new Set());
    this.map.get(name).add(fn);
    return () => this.off(name, fn);
  }

  once(name, fn) {
    const off = this.on(name, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  off(name, fn) {
    const set = this.map.get(name);
    if (set) set.delete(fn);
  }

  emit(name, payload) {
    const set = this.map.get(name);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) {
      try {
        fn(payload);
      } catch (err) {
        console.error('[EventBus] Error en manejador de "' + name + '":', err);
      }
    }
  }

  clear() {
    this.map.clear();
  }
}

export const bus = new EventBus();
