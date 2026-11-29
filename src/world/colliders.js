// Colisionadores estáticos y rejilla espacial.
// kind 0 = círculo, kind 1 = caja girada (rot = ángulo de heading, igual que los vehículos).
// Las normales de contacto apuntan del colisionador hacia el círculo que choca.

export function makeCircle(x, z, r, extra) {
  const c = {
    kind: 0, x, z, r, hx: 0, hz: 0, c: 1, s: 0,
    minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r,
    dead: false, stamp: 0, def: null, typeId: null, slot: -1, glow: -1,
    chunk: 0, id: '', hardness: 1, mass: 1e6
  };
  return extra ? Object.assign(c, extra) : c;
}

export function makeBox(x, z, hx, hz, rot, extra) {
  const c = Math.cos(rot || 0);
  const s = Math.sin(rot || 0);
  const ex = Math.abs(c) * hx + Math.abs(s) * hz;
  const ez = Math.abs(s) * hx + Math.abs(c) * hz;
  const o = {
    kind: 1, x, z, r: 0, hx, hz, c, s,
    minX: x - ex, maxX: x + ex, minZ: z - ez, maxZ: z + ez,
    dead: false, stamp: 0, def: null, typeId: null, slot: -1, glow: -1,
    chunk: 0, id: '', hardness: 1, mass: 1e6
  };
  return extra ? Object.assign(o, extra) : o;
}

export class ColliderGrid {
  constructor(cell = 16) {
    this.cell = cell;
    this.cells = new Map();
    this.stamp = 0;
    this.count = 0;
  }

  _key(cx, cz) {
    return cx * 65537 + cz;
  }

  add(col) {
    const k = this.cell;
    const x0 = Math.floor(col.minX / k), x1 = Math.floor(col.maxX / k);
    const z0 = Math.floor(col.minZ / k), z1 = Math.floor(col.maxZ / k);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = this._key(cx, cz);
        let list = this.cells.get(key);
        if (!list) { list = []; this.cells.set(key, list); }
        list.push(col);
      }
    }
    this.count++;
  }

  remove(col) {
    const k = this.cell;
    const x0 = Math.floor(col.minX / k), x1 = Math.floor(col.maxX / k);
    const z0 = Math.floor(col.minZ / k), z1 = Math.floor(col.maxZ / k);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = this._key(cx, cz);
        const list = this.cells.get(key);
        if (!list) continue;
        const i = list.indexOf(col);
        if (i >= 0) list.splice(i, 1);
        if (list.length === 0) this.cells.delete(key);
      }
    }
    this.count--;
  }

  // Rellena "out" con los colisionadores vivos cuyo AABB toca el círculo.
  query(x, z, r, out) {
    out.length = 0;
    const st = ++this.stamp;
    const k = this.cell;
    const x0 = Math.floor((x - r) / k), x1 = Math.floor((x + r) / k);
    const z0 = Math.floor((z - r) / k), z1 = Math.floor((z + r) / k);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this._key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (c.stamp === st || c.dead) continue;
          c.stamp = st;
          if (c.maxX < x - r || c.minX > x + r || c.maxZ < z - r || c.minZ > z + r) continue;
          out.push(c);
        }
      }
    }
    return out;
  }

  clear() {
    this.cells.clear();
    this.count = 0;
  }
}

// Contacto círculo-colisionador. Rellena out {nx, nz, pen, px, pz}. Devuelve true si hay contacto.
export function contactCircle(cx, cz, cr, col, out) {
  if (col.kind === 0) {
    const dx = cx - col.x;
    const dz = cz - col.z;
    const min = cr + col.r;
    const d2 = dx * dx + dz * dz;
    if (d2 >= min * min) return false;
    const d = Math.sqrt(d2);
    if (d > 1e-4) { out.nx = dx / d; out.nz = dz / d; } else { out.nx = 1; out.nz = 0; }
    out.pen = min - d;
    out.px = col.x + out.nx * col.r;
    out.pz = col.z + out.nz * col.r;
    return true;
  }

  const dx = cx - col.x;
  const dz = cz - col.z;
  const lx = dx * col.c - dz * col.s;
  const lz = dx * col.s + dz * col.c;
  const qx = lx < -col.hx ? -col.hx : lx > col.hx ? col.hx : lx;
  const qz = lz < -col.hz ? -col.hz : lz > col.hz ? col.hz : lz;
  const ex = lx - qx;
  const ez = lz - qz;
  const d2 = ex * ex + ez * ez;
  let nlx, nlz, pen, cxl, czl;
  if (d2 > 1e-8) {
    if (d2 >= cr * cr) return false;
    const d = Math.sqrt(d2);
    nlx = ex / d; nlz = ez / d; pen = cr - d; cxl = qx; czl = qz;
  } else {
    // Centro dentro de la caja: se expulsa por el eje de menor penetración.
    const px = col.hx - Math.abs(lx);
    const pz = col.hz - Math.abs(lz);
    if (px < pz) {
      nlx = lx >= 0 ? 1 : -1; nlz = 0; pen = px + cr; cxl = nlx * col.hx; czl = lz;
    } else {
      nlx = 0; nlz = lz >= 0 ? 1 : -1; pen = pz + cr; cxl = lx; czl = nlz * col.hz;
    }
  }
  out.nx = nlx * col.c + nlz * col.s;
  out.nz = -nlx * col.s + nlz * col.c;
  out.pen = pen;
  out.px = col.x + cxl * col.c + czl * col.s;
  out.pz = col.z - cxl * col.s + czl * col.c;
  return true;
    }
