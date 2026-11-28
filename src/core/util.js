export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, v) {
  return a === b ? 0 : clamp((v - a) / (b - a), 0, 1);
}

// Suavizado independiente del framerate.
export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function angleDiff(from, to) {
  return wrapAngle(to - from);
}

// Generador pseudoaleatorio con semilla (reproducible).
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rand(rng, min, max) {
  return min + (max - min) * rng();
}

export function randInt(rng, min, max) {
  return Math.floor(rand(rng, min, max + 1));
}

export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

export function formatMoney(n) {
  const v = Math.round(n);
  return '$' + String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// Mezcla "source" sobre "base" conservando las claves de base que falten.
export function deepMerge(base, source) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return source === undefined ? base : source;
  }
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  for (const key of Object.keys(source)) {
    const b = base && typeof base === 'object' ? base[key] : undefined;
    if (
      b !== null && typeof b === 'object' && !Array.isArray(b) &&
      source[key] !== null && typeof source[key] === 'object' && !Array.isArray(source[key])
    ) {
      out[key] = deepMerge(b, source[key]);
    } else {
      out[key] = source[key];
    }
  }
  return out;
    }
