import { CONFIG, detectQuality } from './core/config.js';
import { Storage } from './core/storage.js';
import { validateCatalog, VEHICLES } from './vehicles/catalog.js';
import { Game } from './game/game.js';

function setLoadingText(text) {
  const el = document.getElementById('loading-text');
  if (el) el.textContent = text;
}

function hideLoading() {
  const el = document.getElementById('loading');
  if (!el) return;
  el.style.opacity = '0';
  setTimeout(() => el.remove(), 450);
}

async function boot() {
  setLoadingText('Leyendo progreso guardado…');
  Storage.load();

  setLoadingText('Verificando catálogo de vehículos…');
  const errors = validateCatalog();
  if (errors.length > 0) {
    throw new Error('Catálogo inválido:\n- ' + errors.join('\n- '));
  }
  console.log('[EP] Catálogo OK:', VEHICLES.length, 'vehículos');

  const settings = Storage.get().settings;
  if (settings.quality === 'auto') {
    settings.quality = detectQuality();
    Storage.save();
  }

  setLoadingText('Iniciando motor gráfico…');
  const container = document.getElementById('app');
  const game = new Game(container);
  await game.init();

  window.__EP__ = { game, CONFIG, Storage, VERSION: CONFIG.VERSION };

  hideLoading();
  game.showMainMenu();
}

boot().catch((err) => {
  console.error(err);
  const box = document.getElementById('error-log');
  if (box) {
    box.style.display = 'block';
    box.textContent += 'ERROR AL INICIAR:\n' + (err && err.stack ? err.stack : err) + '\n';
  }
  setLoadingText('Error al iniciar (ver detalle abajo)');
});
