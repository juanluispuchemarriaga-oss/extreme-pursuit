import { CONFIG } from './config.js';
import { deepClone, deepMerge } from './util.js';
import { bus } from './events.js';

function defaultSave() {
  return {
    version: CONFIG.SAVE_VERSION,
    money: CONFIG.START_MONEY,
    owned: [CONFIG.START_VEHICLE],
    selected: CONFIG.START_VEHICLE,
    upgrades: {},          // { vehId: { engine: 0, grip: 0, armor: 0, brakes: 0 } }
    settings: {
      quality: 'auto',
      masterVolume: 0.8,
      sfxVolume: 1,
      engineVolume: 1,
      uiVolume: 1,
      showFps: false
    },
    stats: {
      runs: 0,
      bestSurvival: 0,
      totalSurvival: 0,
      totalDistance: 0,
      totalEarned: 0,
      totalSpent: 0,
      bestHeat: 0,
      missionsCompleted: 0,
      vehiclesDestroyed: 0
    },
    missions: {
      completed: [],
      progress: {}
    }
  };
}

let data = defaultSave();
let saveTimer = null;
let memoryOnly = false;
let backup = null;

function hasLocalStorage() {
  try {
    const k = '__ep_test__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return true;
  } catch (e) {
    return false;
  }
}

function writeNow() {
  saveTimer = null;
  const json = JSON.stringify(data);
  if (memoryOnly) {
    backup = json;
    return;
  }
  try {
    window.localStorage.setItem(CONFIG.SAVE_KEY, json);
  } catch (e) {
    console.warn('[Storage] No se pudo guardar, usando memoria:', e);
    memoryOnly = true;
    backup = json;
  }
}

function migrate(loaded) {
  // Punto de extensión para versiones futuras del guardado.
  loaded.version = CONFIG.SAVE_VERSION;
  return loaded;
}

export const Storage = {
  load() {
    memoryOnly = !hasLocalStorage();
    let raw = null;
    if (!memoryOnly) {
      try {
        raw = window.localStorage.getItem(CONFIG.SAVE_KEY);
      } catch (e) {
        memoryOnly = true;
      }
    }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        data = deepMerge(defaultSave(), migrate(parsed));
      } catch (e) {
        console.warn('[Storage] Guardado corrupto, se reinicia:', e);
        data = defaultSave();
      }
    } else {
      data = defaultSave();
    }
    // Garantías de integridad.
    if (!Array.isArray(data.owned) || data.owned.length === 0) {
      data.owned = [CONFIG.START_VEHICLE];
    }
    if (!data.owned.includes(data.selected)) {
      data.selected = data.owned[0];
    }
    if (typeof data.money !== 'number' || !isFinite(data.money) || data.money < 0) {
      data.money = 0;
    }
    writeNow();

    const flush = () => this.flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
    return data;
  },

  get() {
    return data;
  },

  // Guarda con retardo para no escribir en cada frame.
  save() {
    if (saveTimer !== null) return;
    saveTimer = setTimeout(writeNow, 400);
  },

  flush() {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
    }
    writeNow();
  },

  isMemoryOnly() {
    return memoryOnly;
  },

  addMoney(amount, reason) {
    const a = Math.round(amount);
    if (a <= 0) return 0;
    data.money += a;
    data.stats.totalEarned += a;
    bus.emit('money:changed', { money: data.money, delta: a, reason: reason || '' });
    this.save();
    return a;
  },

  spendMoney(amount, reason) {
    const a = Math.round(amount);
    if (a < 0 || data.money < a) return false;
    data.money -= a;
    data.stats.totalSpent += a;
    bus.emit('money:changed', { money: data.money, delta: -a, reason: reason || '' });
    this.save();
    return true;
  },

  getUpgrades(vehId) {
    const u = data.upgrades[vehId] || {};
    const out = {};
    for (const k of CONFIG.UPGRADE_KEYS) out[k] = u[k] || 0;
    return out;
  },

  setUpgradeLevel(vehId, key, level) {
    if (!data.upgrades[vehId]) data.upgrades[vehId] = {};
    data.upgrades[vehId][key] = level;
    this.save();
  },

  reset() {
    data = defaultSave();
    writeNow();
    bus.emit('save:reset', null);
    return data;
  },

  snapshot() {
    return deepClone(data);
  }
};
