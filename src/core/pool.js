// Pool genérico de objetos reutilizables, con límite de activos opcional.
// get() devuelve null si se alcanzó el máximo.

export class Pool {
  constructor(factory, reset = null, options = {}) {
    this.factory = factory;
    this.resetFn = reset;
    this.max = options.max || Infinity;
    this.free = [];
    this.active = 0;
    const prewarm = options.prewarm || 0;
    for (let i = 0; i < prewarm; i++) this.free.push(factory());
  }

  get() {
    if (this.active >= this.max) return null;
    const obj = this.free.length > 0 ? this.free.pop() : this.factory();
    this.active++;
    return obj;
  }

  release(obj) {
    if (!obj) return;
    if (this.resetFn) this.resetFn(obj);
    this.free.push(obj);
    if (this.active > 0) this.active--;
  }

  get freeCount() {
    return this.free.length;
  }

  // disposeFn (opcional) libera recursos de cada objeto libre.
  clear(disposeFn) {
    if (disposeFn) for (const o of this.free) disposeFn(o);
    this.free.length = 0;
    this.active = 0;
  }
}
