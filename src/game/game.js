import { CONFIG } from '../core/config.js';
import { Storage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { clamp } from '../core/util.js';
import { GameLoop } from '../core/loop.js';
import { VEHICLES, getVehicle } from '../vehicles/catalog.js';
import { deriveStats } from '../vehicles/stats.js';
import { buildVehicleModel, setVehicleEnvironment, selfTestModels, disposeVehicleModel } from '../vehicles/models.js';
import { Vehicle } from '../vehicles/vehicle.js';
import { Renderer } from '../render/renderer.js';
import { ChaseCamera } from '../render/camera.js';
import { DayNight } from '../render/lighting.js';
import { ParticleSystem } from '../render/particles.js';
import { SkidMarks } from '../render/skidmarks.js';
import { TouchControls } from '../input/touch.js';
import { World, selfTestWorld } from '../world/world.js';
import { PoliceSystem, selfTestPolice } from '../police/police.js';
import { HeatSystem } from '../police/heat.js';
import { HelicopterSystem } from '../police/helicopter.js';
import { MissileSystem } from '../events/missiles.js';
import { EventDirector } from '../events/airstrike.js';
import { AudioManager, selfTestAudio } from '../audio/audio.js';
import { Economy, selfTestEconomy } from '../economy/economy.js';
import { PickupSystem, selfTestPickups } from '../pickups/pickups.js';
import { MissionSystem, selfTestMissions } from '../missions/missions.js';
import { HUD } from '../ui/hud.js';
import { Menus } from '../ui/menus.js';
import { Garage } from '../ui/garage.js';
import { GameState, selfTestState } from './state.js';

// Conecta todos los módulos. Es el único archivo que conoce a todos los demás.

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function showBox(text) {
  const box = document.getElementById('error-log');
  if (!box) return;
  box.style.display = 'block';
  box.textContent += text + '\n\n';
  box.onclick = () => {
    box.style.display = 'none';
    box.textContent = '';
  };
}

export class Game {
  constructor(container) {
    this.container = container;
    this.state = new GameState();
    this.warnings = [];
    this.player = null;
    this.showModel = null;
    this.showDef = null;
    this.showT = 0;
    this.showLen = 4.5;
    this.deadT = 0;
    this.starting = false;
    this._vlist = [];
    this._offs = [];
    this._env = -1;
    this._nitroKey = '';
    this._fpsT = 0;
    this._fpsEl = null;
  }

  // ---------- Arranque ----------
  _runSelfTests() {
    const out = [];
    const run = (name, fn) => {
      try {
        for (const e of fn()) out.push(name + ': ' + e);
      } catch (err) {
        out.push(name + ': excepción ' + (err && err.message ? err.message : err));
      }
    };
    run('Modelos', () => selfTestModels(VEHICLES));
    run('Mundo', selfTestWorld);
    run('Policía', selfTestPolice);
    run('Estado', selfTestState);
    run('Economía', selfTestEconomy);
    run('Objetos', selfTestPickups);
    run('Misiones', selfTestMissions);
    run('Audio', selfTestAudio);
    return out;
  }

  async init() {
    this.warnings = this._runSelfTests();
    if (this.warnings.length > 0) {
      console.warn('[EP] Autocomprobaciones con avisos:', this.warnings);
      showBox('AUTOCOMPROBACIÓN (toca para cerrar):\n' + this.warnings.slice(0, 25).join('\n'));
    }

    const settings = Storage.get().settings;
    const q = CONFIG.GRAPHICS[settings.quality] ? settings.quality : 'medium';

    this.renderer = new Renderer(this.container, q);
    this.dayNight = new DayNight(this.renderer, { startHour: 15, dayLength: 360 });
    this.dayNight.frozen = true;
    this.particles = new ParticleSystem(this.renderer);
    this.skidmarks = new SkidMarks(this.renderer);
    this.camera = new ChaseCamera(this.renderer.camera);
    this.world = new World(this.renderer, this.particles, {});

    const scene = this.renderer.scene;
    this.missiles = new MissileSystem({ scene, world: this.world, particles: this.particles });
    this.police = new PoliceSystem({
      renderer: this.renderer, world: this.world, particles: this.particles, skidmarks: this.skidmarks
    });
    this.helis = new HelicopterSystem({
      scene, world: this.world, particles: this.particles, missiles: this.missiles
    });
    this.director = new EventDirector({
      scene, world: this.world, particles: this.particles, missiles: this.missiles, helicopters: this.helis
    });
    this.heat = new HeatSystem();
    this.economy = new Economy();
    this.pickups = new PickupSystem({
      scene, world: this.world, particles: this.particles, police: this.police, economy: this.economy
    });
    this.pickups.setQuality(q);
    this.missions = new MissionSystem({ scene, world: this.world, economy: this.economy });

    this.world.getVehicles = () => {
      const a = this._vlist;
      a.length = 0;
      if (this.player) a.push(this.player);
      const us = this.police.units;
      for (let i = 0; i < us.length; i++) a.push(us[i].v);
      return a;
    };

    this.hud = new HUD(document.getElementById('hud'));
    this.touch = new TouchControls(document.getElementById('touch'));
    this.touch.autoThrottle = !!settings.autoThrottle;
    this.touch.onPause(() => this.pause());

    this.audio = new AudioManager();
    this.audio.init();

    const screens = document.getElementById('screens');
    this.menus = new Menus(screens, {
      play: () => this.startRun(),
      garage: () => this.openGarage(),
      resume: () => this.resume(),
      restart: () => this.startRun(),
      quit: () => this.quitRun(),
      menu: () => this.showMainMenu(),
      getSelected: () => getVehicle(Storage.get().selected),
      settings: {
        setQuality: (k) => this.setQuality(k),
        applyAudio: () => this.audio.applySettings(),
        setAutoThrottle: (b) => { this.touch.autoThrottle = !!b; },
        reset: () => this.resetProgress(),
        warnings: () => this.warnings
      }
    });
    this.garage = new Garage(screens, {
      onPreview: (def) => this._setShowcase(def),
      onClose: () => this.showMainMenu()
    });

    this._fpsEl = document.createElement('div');
    this._fpsEl.style.cssText =
      'position:fixed;left:50%;bottom:4px;transform:translateX(-50%);z-index:45;font:11px monospace;' +
      'color:#9f9;background:rgba(0,0,0,.5);padding:1px 6px;border-radius:4px;display:none;pointer-events:none';
    document.body.appendChild(this._fpsEl);

    this._bindEvents();

    this.world.newGame();
    this._enterMenuScene();

    this.loop = new GameLoop({
      update: (dt) => this._update(dt),
      render: (dt) => this._render(dt),
      step: 1 / 60,
      maxSteps: 5,
      fpsCap: this.renderer.gfx.fpsCap
    });
    this.loop.start();
  }

  _bindEvents() {
    this._offs.push(
      bus.on('vehicle:destroyed', (e) => this._onVehicleDestroyed(e)),
      bus.on('vehicle:collision', (e) => {
        if (e.vehicle === this.player) this.camera.shake(clamp(e.impact / 28, 0.08, 0.7));
      }),
      bus.on('world:explosion', (e) => {
        if (!this.player) return;
        const d = Math.hypot(e.x - this.player.x, e.z - this.player.z);
        if (d < 70) this.camera.shake(clamp((1 - d / 70) * 0.9 * (e.scale || 1), 0.05, 0.9));
      }),
      bus.on('jet:pass', (e) => {
        if (e.dist < 140) this.camera.shake(clamp(1 - e.dist / 140, 0.1, 0.6));
      }),
      bus.on('app:visibility', (e) => {
        if (e.hidden && this.state.is('playing')) this.pause();
      }),
      bus.on('renderer:contextlost', () => {
        if (this.state.is('playing')) this.pause();
      })
    );
    this._keyFn = (e) => {
      if (e.key === 'Escape' && this.state.is('paused')) this.resume();
    };
    window.addEventListener('keydown', this._keyFn);
  }

  // ---------- Escena de fondo (menú y garaje) ----------
  _spawn() {
    return this.world.getSpawnPoint();
  }

  _enterMenuScene() {
    this._cleanupRun();
    this.hud.hide();
    this.touch.hide();
    this.loop && this.loop.setPaused(false);
    this.audio.setPaused(false);
    this.dayNight.frozen = true;
    this.dayNight.setHour(15);
    this.camera.setBoost(false);
    const sp = this._spawn();
    this.world.prewarm(sp.x, sp.z);
    this._setShowcase(getVehicle(Storage.get().selected));
  }

  _setShowcase(def) {
    if (!def) return;
    if (this.showDef === def && this.showModel) return;
    this._removeShowcase();
    const sp = this._spawn();
    const m = buildVehicleModel(def);
    m.position.set(sp.x, 0, sp.z);
    m.rotation.y = 0.4;
    this.renderer.scene.add(m);
    this.showModel = m;
    this.showDef = def;
    this.showLen = def.dim.len;
  }

  _removeShowcase() {
    if (this.showModel) {
      this.renderer.scene.remove(this.showModel);
      disposeVehicleModel(this.showModel);
    }
    this.showModel = null;
    this.showDef = null;
  }

  _showcaseCam(dt) {
    this.showT += dt;
    const c = this.renderer.camera;
    if (Math.abs(c.fov - 38) > 0.01) {
      c.fov = 38;
      c.updateProjectionMatrix();
    }
    const sp = this._spawn();
    const R = clamp(this.showLen * 1.7, 7, 14);
    const a = this.showT * 0.35 + 0.6;
    c.position.set(sp.x + Math.sin(a) * R, R * 0.38 + 1.2, sp.z + Math.cos(a) * R);
    c.lookAt(sp.x, 0.8, sp.z);
  }

  // ---------- Pantallas ----------
  showMainMenu() {
    if (!this.state.set('menu')) return;
    this.garage.close();
    this._enterMenuScene();
    this.menus.showMain();
  }

  openGarage() {
    if (!this.state.set('garage')) return;
    this._enterMenuScene();
    this.menus.hideAll();
    this.garage.open();
  }

  // ---------- Partida ----------
  _makePlayer(def, sp) {
    const stats = deriveStats(def, Storage.getUpgrades(def.id));
    const model = buildVehicleModel(def);
    const v = new Vehicle({
      stats, model, def, particles: this.particles, skidmarks: this.skidmarks,
      owner: 'player', x: sp.x, z: sp.z, heading: sp.heading
    });
    v.attach(this.renderer.scene);
    return v;
  }

  _cleanupRun() {
    this.police.clear();
    this.helis.clear();
    this.director.reset();
    this.missiles.clear();
    this.pickups.clear();
    this.missions.clear();
    this.particles.clear();
    this.skidmarks.clear();
    if (this.player) {
      this.player.dispose();
      this.player = null;
    }
  }

  async startRun() {
    if (this.starting) return;
    this.starting = true;
    try {
      if (this.economy.run.active) this.economy.finish();
      this.garage.close();
      this.menus.hideAll();
      this.menus.showLoading('Generando mapa…');
      await nextFrame();
      await nextFrame();

      this._cleanupRun();
      this._removeShowcase();
      this.world.newGame();
      const sp = this._spawn();
      this.world.prewarm(sp.x, sp.z);

      const def = getVehicle(Storage.get().selected) || VEHICLES[0];
      this.player = this._makePlayer(def, sp);

      if (!this.state.set('playing')) throw new Error('No se puede empezar la partida desde el estado "' + this.state.state + '"');

      const hours = [7, 9, 12, 15, 17.5, 19];
      this.dayNight.frozen = false;
      this.dayNight.setHour(hours[Math.floor(Math.random() * hours.length)]);

      this.heat.reset();
      this.heat.setPlayer(this.player);
      this.economy.setPlayer(this.player);
      this.economy.start();
      this.missions.start();
      this.deadT = 0;
      this._nitroKey = '';

      this.camera.snap(this.player.getCameraTarget());
      this.camera.setBoost(false);

      this.hud.reset();
      this.hud.show();
      this.touch.autoThrottle = !!Storage.get().settings.autoThrottle;
      this.touch.show();
      this.loop.setPaused(false);
      this.audio.setPaused(false);
      this.audio.startEngine(this.player);
      this.menus.hideAll();
      this.hud.banner('¡ESCAPA!', 'Conduce, destruye y sobrevive', 'mission', 3);
    } catch (err) {
      console.error(err);
      showBox('ERROR AL EMPEZAR LA PARTIDA:\n' + (err && err.stack ? err.stack : err));
      this.state.state = 'gameover';
      this.showMainMenu();
    } finally {
      this.starting = false;
    }
  }

  pause() {
    if (!this.state.is('playing')) return;
    if (this.player && this.player.destroyed) return;
    this.state.set('paused');
    this.loop.setPaused(true);
    this.audio.setPaused(true);
    this.touch.hide();
    bus.emit('ui:pause');
    this.menus.showPause({ survival: this.economy.run.survival, earned: this.economy.run.earned });
  }

  resume() {
    if (!this.state.is('paused')) return;
    this.state.set('playing');
    this.loop.setPaused(false);
    this.audio.setPaused(false);
    this.menus.hideAll();
    this.touch.show();
    bus.emit('ui:resume');
  }

  quitRun() {
    if (this.economy.run.active) this.economy.finish();
    this.showMainMenu();
  }

  _onVehicleDestroyed(e) {
    if (e.vehicle !== this.player || !this.state.is('playing')) return;
    this.deadT = 0;
    this.touch.hide();
    this.camera.shake(0.9);
    bus.emit('game:over');
  }

  _endRun() {
    if (!this.state.is('playing')) return;
    this.state.set('gameover');
    this.touch.hide();
    this.hud.hide();
    this.missions.clear();
    const summary = this.economy.finish();
    this.menus.showGameOver(summary);
  }

  // ---------- Ajustes ----------
  setQuality(key) {
    if (!CONFIG.GRAPHICS[key]) return false;
    const restart = this.renderer.setQuality(key);
    const s = Storage.get().settings;
    s.quality = key;
    Storage.save();
    this.loop.setFpsCap(this.renderer.gfx.fpsCap);
    this.pickups.setQuality(key);
    const f = this.player || this._spawn();
    this.world.prewarm(f.x, f.z);
    return restart;
  }

  resetProgress() {
    Storage.reset();
    const s = Storage.get().settings;
    s.quality = this.renderer.qualityKey;
    Storage.save();
    this.audio.applySettings();
    this.touch.autoThrottle = false;
    this.showDef = null;
    this.showMainMenu();
    this._setShowcase(getVehicle(Storage.get().selected));
  }

  // ---------- Bucle: física (paso fijo) ----------
  _update(dt) {
    if (!this.state.is('playing')) return;
    const p = this.player;
    if (!p) return;
    const alive = !p.destroyed;

    if (alive) {
      this.touch.update(dt);
      this.touch.applyTo(p);
    }
    p.setSurface(this.world.surfaceAt(p.x, p.z));
    p.update(dt);
    this.world.collideVehicle(p);

    this.heat.update(dt, {
      speedRatio: p.speed / Math.max(1, p.stats.maxSpeed),
      policeDist: this.police.nearest,
      spotted: this.helis.hasEyes(p)
    });
    this.police.update(dt, p, this.heat.level);
    this.helis.update(dt, p, this.police.force.helis);

    const surv = this.economy.run.survival;
    this.director.update(dt, { player: p, survival: surv, running: alive });
    this.missiles.update(dt);

    const ctx = { player: p, heatLevel: this.heat.level, survival: surv, running: alive };
    this.economy.update(dt, ctx);
    this.pickups.update(dt, ctx);
    this.missions.update(dt, ctx);

    if (!alive) {
      this.deadT += dt;
      if (this.deadT > 2.2) this._endRun();
    }
  }

  // ---------- Bucle: dibujo ----------
  _render(dt) {
    const st = this.state.state;
    const inRun = !!this.player && (st === 'playing' || st === 'paused' || st === 'gameover');
    const frozen = st === 'paused';
    const sdt = frozen ? 0 : dt;
    let fx;
    let fz;

    if (inRun) {
      const p = this.player;
      this.camera.setBoost(p.nitroActive || p.boostTimer > 0);
      this.camera.update(dt, p.getCameraTarget());
      fx = p.x;
      fz = p.z;
    } else {
      this._showcaseCam(dt);
      const sp = this._spawn();
      fx = sp.x;
      fz = sp.z;
    }
    const focus = { x: fx, z: fz };

    if (!frozen) {
      this.world.update(sdt, focus);
      this.particles.update(sdt);
    }
    this.skidmarks.update(sdt, fx, fz);
    this.dayNight.update(sdt, focus);

    const n = this.dayNight.night;
    const shadows = this.renderer.gfx.shadows;
    const key = Math.round(n * 100) + (shadows ? 1000 : 0);
    if (key !== this._env) {
      this._env = key;
      this.world.setNight(n);
      this.helis.setNight(n);
      setVehicleEnvironment({ night: n, realShadows: shadows });
    }

    if (inRun && this.hud.visible) {
      const p = this.player;
      this.hud.update(dt, {
        player: p,
        money: Storage.get().money,
        survival: this.economy.run.survival,
        heatLevel: this.heat.level,
        heatProgress: this.heat.progress,
        biome: this.world.getBiomeLabel(p.x, p.z),
        mission: this.missions.current,
        effects: this.pickups.effects(),
        threat: this.missiles.threat(p)
      });
    }

    if (inRun && this.touch.visible) {
      const p = this.player;
      const k = Math.round(p.nitro) + (p.nitro > 0.5 ? 'r' : 'e');
      if (k !== this._nitroKey) {
        this._nitroKey = k;
        this.touch.setNitro(p.nitro / 100, p.nitro > 0.5);
      }
    }

    this.audio.update(dt, {
      player: this.player,
      police: this.police,
      helis: this.helis,
      director: this.director,
      missiles: this.missiles,
      running: st === 'playing',
      paused: frozen,
      cameraYaw: this.camera.yaw
    });

    if (st === 'playing') this.renderer.adaptResolution(this.loop.getFps(), dt);

    const showFps = !!Storage.get().settings.showFps;
    if (showFps) {
      this._fpsT -= dt;
      if (this._fpsT <= 0) {
        this._fpsT = 0.5;
        const i = this.renderer.getInfo();
        this._fpsEl.textContent =
          Math.round(this.loop.getFps()) + ' FPS · ' + i.calls + ' draws · ' +
          Math.round(i.triangles / 1000) + 'k tri · x' + this.renderer.ratio.toFixed(2);
      }
      this._fpsEl.style.display = 'block';
    } else {
      this._fpsEl.style.display = 'none';
    }

    this.renderer.render();
  }
  }
