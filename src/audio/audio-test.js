import { ENGINE_KEYS, VEHICLES } from '../vehicles/catalog.js';
import { Listener, SfxEngine, SOUNDS, makeNoiseBuffers } from './sfx.js';
import { EngineSynth, TireSound, ENGINE_PROFILES, ENGINE_FIELDS } from './engine-synth.js';
import { SirenBank, HeliBank, JetBank, MissileBank } from './siren.js';
import { POLICE_ENGINE, USED_SOUNDS } from './audio-config.js';

// Autocomprobación para el arranque. Devuelve una lista de errores (vacía = correcto).
// Construye cada sonido, motor y banco de voces con un contexto sin conexión para detectar
// errores de código. No puede juzgar cómo suena.
export function selfTestAudio() {
  const errors = [];

  for (const k of ENGINE_KEYS) {
    const p = ENGINE_PROFILES[k];
    if (!p) { errors.push('Sin perfil de motor "' + k + '"'); continue; }
    for (const f of ENGINE_FIELDS) {
      if (!Number.isFinite(p[f])) errors.push('Motor "' + k + '": "' + f + '" no es un número válido');
    }
    if (!(p.idle > 0 && p.max > p.idle)) errors.push('Motor "' + k + '": régimen no válido');
  }
  for (const k of Object.keys(ENGINE_PROFILES)) {
    if (!ENGINE_KEYS.includes(k)) errors.push('Perfil de motor "' + k + '" no existe en ENGINE_KEYS');
  }
  for (const v of VEHICLES) {
    if (!ENGINE_PROFILES[v.engine]) errors.push('Vehículo "' + v.name + '": motor "' + v.engine + '" sin perfil de audio');
  }
  for (const k of Object.keys(POLICE_ENGINE)) {
    if (!ENGINE_PROFILES[POLICE_ENGINE[k]]) errors.push('Policía "' + k + '": motor sin perfil');
  }
  for (const n of USED_SOUNDS) {
    if (!SOUNDS[n]) errors.push('Sonido usado pero no definido: "' + n + '"');
  }
  for (const n of Object.keys(SOUNDS)) {
    const d = SOUNDS[n];
    if (typeof d.fn !== 'function') errors.push('Sonido "' + n + '": sin función');
    for (const f of ['prio', 'cd', 'max', 'range']) {
      if (!Number.isFinite(d[f])) errors.push('Sonido "' + n + '": "' + f + '" no válido');
    }
    if (d.bus !== 'sfx' && d.bus !== 'ui') errors.push('Sonido "' + n + '": bus desconocido');
  }

  if (typeof OfflineAudioContext === 'undefined') return errors;
  try {
    const ctx = new OfflineAudioContext(2, 4410, 44100);
    const noise = makeNoiseBuffers(ctx);
    const dest = ctx.createGain();
    dest.connect(ctx.destination);
    const listener = new Listener();

    const sfx = new SfxEngine(ctx, { sfx: dest, ui: dest }, noise, listener);
    sfx.force = true;
    sfx.setMaxVoices(500);
    for (const name of Object.keys(SOUNDS)) {
      sfx.lastError = '';
      if (!sfx.play(name, { rate: 1, power: 1 })) errors.push('No se pudo construir el sonido "' + name + '" ' + sfx.lastError);
    }

    const st = { rpm: 0.6, thr: 1, nitro: true, boost: true, level: 1, pan: 0, dop: 1, mute: false };
    for (const k of Object.keys(ENGINE_PROFILES)) {
      try {
        const full = new EngineSynth(ctx, dest, noise, k, { lite: false });
        full.crank();
        full.update(0.016, st);
        full.onShift(-1);
        full.update(0.016, st);
        full.dispose();
        const lite = new EngineSynth(ctx, dest, noise, k, { lite: true });
        lite.update(0.016, st);
        lite.dispose();
      } catch (e) {
        errors.push('Motor "' + k + '": ' + e.message);
      }
    }

    const tire = new TireSound(ctx, dest, noise, { wind: true });
    const fakeVeh = { speed: 22, surfaceKey: 'dirt', slip: 0.5, skidAmount: 0.6, braking: true, destroyed: false, input: { brake: 1 } };
    for (const sk of ['asphalt', 'dirt', 'grass', 'sand', 'concrete']) {
      fakeVeh.surfaceKey = sk;
      tire.update(0.016, fakeVeh, { level: 1, pan: 0, mute: false });
    }
    tire.dispose();

    const fakeUnit = { kind: 'patrol', v: { x: 10, z: 10, vx: 5, vz: 0, destroyed: false, disabled: 0 } };
    const sb = new SirenBank(ctx, dest, 2);
    sb.update(0.016, [fakeUnit], listener);
    sb.update(0.016, [fakeUnit], listener);
    sb.dispose();
    const hb = new HeliBank(ctx, dest, noise, 1);
    hb.update(0.016, [{ kind: 'attack', x: 20, z: 20, vx: 3, vz: 0 }], listener);
    hb.dispose();
    const jb = new JetBank(ctx, dest, noise, 1);
    jb.update(0.016, [{ x: 30, z: 0, dx: 1, dz: 0, speed: 150 }], listener);
    jb.dispose();
    const mb = new MissileBank(ctx, dest, noise, 1);
    mb.update(0.016, [{ x: 15, z: 5, dx: 0, dz: 1, speed: 60 }], listener);
    mb.dispose();
  } catch (e) {
    errors.push('Prueba de audio sin conexión: ' + e.message);
  }
  return errors;
}
// FIN 
