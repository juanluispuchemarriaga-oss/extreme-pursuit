import * as THREE from 'three';
import { mulberry32, hashString } from '../core/util.js';
import { BODY_DIMS } from './catalog.js';
import { PI, UNIT_BOX, UNIT_CYL, Builder, CAR_SPECS, buildCar } from './model-bodies.js';
import { buildFormula, buildBuggy, buildBoxy, buildMoto, buildTuk } from './model-others.js';

// Modelos low-poly procedurales. Sin texturas ni archivos externos.
// Este archivo ensambla los modelos; las carrocerías están en model-bodies.js y model-others.js.
//
// CONVENCIÓN: el vehículo mira a +Z, ancho en X, altura en Y, origen en el suelo y en el centro.
//
// Estructura devuelta por buildVehicleModel(v) (THREE.Group):
//   userData.bodyGroup : grupo con la carrocería (para balanceo/cabeceo/inclinación de motos)
//   userData.wheels    : [{ pivot, spin, front, radius, x, z }]
//                        pivot.rotation.y = giro de dirección; spin.rotation.x += v / radius * dt
//   userData.tailMat   : material de luces traseras propio (setVehicleBraking)
//   userData.siren     : { red, blue, phase } solo en policías (updatePoliceLights)
//   userData.dim       : { len, wid, hei }

const TAIL_BASE = 0.5;

// ---------- Recursos compartidos ----------
const SHARED_GEO = new Set([UNIT_BOX, UNIT_CYL]);

const MATS = {
  body: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 45, specular: 0x3a3a3a }),
  head: new THREE.MeshLambertMaterial({ color: 0xfff1c9, emissive: 0xfff1c9, emissiveIntensity: 0.25 }),
  wheel: new THREE.MeshLambertMaterial({ vertexColors: true }),
  beam: new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false, visible: false
  }),
  blob: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false })
};

function makeBeamGeometry() {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array([-0.6, 0.04, 0, 0.6, 0.04, 0, 4.2, 0.04, 16, -4.2, 0.04, 16]);
  const col = new Float32Array([0.8, 0.75, 0.5, 0.8, 0.75, 0.5, 0, 0, 0, 0, 0, 0]);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

const BEAM_GEO = makeBeamGeometry();
const BLOB_GEO = new THREE.CircleGeometry(1, 14).rotateX(-PI / 2);
SHARED_GEO.add(BEAM_GEO);
SHARED_GEO.add(BLOB_GEO);

// Llamar cuando cambie la hora del día o la calidad de sombras.
export function setVehicleEnvironment({ night = 0, realShadows = true } = {}) {
  MATS.head.emissiveIntensity = 0.25 + 1.0 * night;
  MATS.beam.opacity = night * 0.55;
  MATS.beam.visible = night > 0.03;
  MATS.blob.opacity = realShadows ? 0.18 : 0.4;
}

export function setVehicleBraking(model, on) {
  const m = model.userData.tailMat;
  if (m) m.emissiveIntensity = on ? 2.0 : TAIL_BASE;
}

// Giro y rotación de las ruedas. steer en radianes (solo ruedas delanteras).
export function animateWheels(model, speed, steer, dt) {
  const wheels = model.userData.wheels;
  for (let i = 0; i < wheels.length; i++) {
    const w = wheels[i];
    w.spin.rotation.x = (w.spin.rotation.x + (speed / w.radius) * dt) % (PI * 2);
    if (w.front) w.pivot.rotation.y = steer;
  }
}

export function updatePoliceLights(model, t) {
  const s = model.userData.siren;
  if (!s) return;
  const on = Math.sin(t * 14 + s.phase) > 0;
  s.red.emissiveIntensity = on ? 2.5 : 0.1;
  s.blue.emissiveIntensity = on ? 0.1 : 2.5;
}

export function disposeVehicleModel(model) {
  const ud = model.userData;
  if (ud.ownGeos) for (const g of ud.ownGeos) if (!SHARED_GEO.has(g)) g.dispose();
  if (ud.ownMats) for (const m of ud.ownMats) m.dispose();
}

// ---------- Ruedas ----------
const wheelGeoCache = new Map();

function wheelGeometry(r, w, rimHex) {
  const key = r.toFixed(2) + '_' + w.toFixed(2) + '_' + rimHex;
  let g = wheelGeoCache.get(key);
  if (g) return g;
  const b = new Builder();
  b.cylX('w', '#17181c', 0, 0, 0, r, w);
  b.cylX('w', rimHex, 0, 0, 0, r * 0.62, w * 1.04);
  for (let i = 0; i < 3; i++) {
    b.box('w', '#2a2c31', 0, 0, 0, w * 1.1, r * 1.18, r * 0.13, (i * PI) / 3, 0, 0);
  }
  g = b.geometry('w');
  SHARED_GEO.add(g);
  wheelGeoCache.set(key, g);
  return g;
}

// ---------- Variaciones por vehículo ----------
const OVERRIDES = {
  'Limusina Imperial':     { lenMul: 1.5, color: '#15151a', accent: '#c9a227' },
  'Taxi Metro':            { color: '#ffc300', accent: '#111111' },
  'Ambulancia Rescate':    { color: '#f5f5f5', accent: '#d00000' },
  'Camión de Helados':     { color: '#ffd6e8', accent: '#4cc9f0' },
  'Autobús Urbano':        { color: '#2a9d8f', accent: '#f4f1de' },
  'Camión Bomberos':       { color: '#c1121f', accent: '#f5f5f5' },
  'Camión Blindado Cash':  { color: '#4a5058', accent: '#222222' },
  'Tuk-Tuk Veloz':         { color: '#2a9d8f', accent: '#ffd60a' },
  'Monster Truck Aplasta': { color: '#2d6a4f', accent: '#ffb703' }
};

function makeLook(v) {
  const o = OVERRIDES[v.name] || {};
  return Object.assign({}, v, {
    dim: { len: v.dim.len * (o.lenMul || 1), wid: v.dim.wid, hei: v.dim.hei },
    color: o.color || v.color,
    accent: o.accent || v.accent
  });
}

function chooseFeatures(v) {
  const rng = mulberry32((v.seed ^ 0x9e3779b1) >>> 0);
  const pickW = (arr) => arr[Math.floor(rng() * arr.length) % arr.length];
  const cat = v.category;
  const sporty = cat === 'super' || cat === 'race' || cat === 'sport';
  const f = {};
  f.spoiler = sporty ? pickW(['wing', 'wing', 'lip', 'duck', 'big', 'none'])
    : cat === 'muscle' ? pickW(['lip', 'duck', 'none', 'none'])
    : cat === 'sedan' ? pickW(['none', 'none', 'none', 'lip']) : 'none';
  if (v.body === 'race') f.spoiler = 'big';
  f.scoop = (sporty || cat === 'muscle') && rng() < 0.45;
  f.stripes = (sporty || cat === 'muscle') ? pickW(['none', 'center', 'dual', 'side', 'center'])
    : (rng() < 0.12 ? 'side' : 'none');
  f.headStyle = v.engine === 'ev' ? 'strip' : pickW(['pair', 'pair', 'strip', 'quad']);
  f.rim = pickW(['#c7ccd1', '#c7ccd1', '#222428', '#d4af37', v.accent]);
  f.exhaust = v.engine === 'ev' ? 0 : ((sporty || cat === 'muscle') ? pickW([2, 2, 4]) : 2);
  f.rack = (cat === 'offroad' || v.body === 'suv' || v.body === 'pickup') && rng() < 0.7;
  f.lightbar = cat === 'offroad' && rng() < 0.6;
  f.spare = v.body === 'suv' && cat === 'offroad';
  if (v.police) { f.rack = false; f.lightbar = false; f.spare = false; f.spoiler = 'none'; f.stripes = 'none'; }
  return f;
}

// ---------- Detalles propios de ciertos vehículos ----------
function nameExtras(b, look, meta) {
  const roof = meta.roof;
  const s = meta.side;
  if (!roof) return;
  switch (look.name) {
    case 'Taxi Metro':
      b.box('head', '#ffffff', 0, roof.y + 0.1, roof.z, 0.55, 0.16, 0.22);
      break;
    case 'Ambulancia Rescate':
      b.box('body', '#d00000', -roof.w * 0.2, roof.y + 0.07, roof.z, roof.w * 0.35, 0.1, 0.24);
      b.box('body', '#1d70b8', roof.w * 0.2, roof.y + 0.07, roof.z, roof.w * 0.35, 0.1, 0.24);
      for (const sx of [-1, 1]) b.box('body', '#d00000', sx * (s.x + 0.008), s.y, s.z, 0.012, s.h * 0.4, s.len * 1.6);
      break;
    case 'Camión de Helados':
      b.cylY('body', '#f4e3c3', 0, roof.y + 0.35, roof.z - 0.2, 0.45, 0.7);
      b.box('body', '#d62828', 0, roof.y + 0.8, roof.z - 0.2, 0.18, 0.18, 0.18);
      break;
    case 'Camión Bomberos':
      for (const sx of [-1, 1]) b.box('body', '#d4af37', sx * 0.35, roof.y + 0.08, roof.z, 0.06, 0.06, meta.cargoL * 0.9);
      for (let i = 0; i < 7; i++) b.box('body', '#d4af37', 0, roof.y + 0.08, roof.z - meta.cargoL * 0.4 + i * meta.cargoL * 0.13, 0.7, 0.04, 0.05);
      b.box('body', '#d00000', -0.5, roof.y + 0.1, roof.z + meta.cargoL * 0.5 + 0.9, 0.35, 0.1, 0.2);
      break;
    case 'Limusina Imperial':
      for (const sx of [-1, 1]) b.box('body', look.accent, sx * (s.x + 0.008), s.y, 0, 0.012, 0.05, look.dim.len * 0.8);
      break;
    default:
      break;
  }
}

// ---------- Policía ----------
const POLICE_SPECS = {
  patrol:  { label: 'Patrulla',        body: 'sedan',   scale: 1.0,  color: '#f1f3f5', accent: '#1d3557' },
  fast:    { label: 'Interceptor',     body: 'coupe',   scale: 1.0,  color: '#0f1623', accent: '#e8e8e8' },
  armored: { label: 'Blindado',        body: 'suv',     scale: 1.12, color: '#2d3540', accent: '#10141a' },
  swat:    { label: 'SWAT',            body: 'van',     scale: 1.0,  color: '#14181f', accent: '#e8e8e8' },
  special: { label: 'Unidad Especial', body: 'special', scale: 1.0,  color: '#0a0a0f', accent: '#1d70b8' }
};

export const POLICE_KINDS = Object.keys(POLICE_SPECS);

export function policeLabel(kind) {
  return POLICE_SPECS[kind] ? POLICE_SPECS[kind].label : kind;
}

function policeLook(kind) {
  const p = POLICE_SPECS[kind];
  if (!p) throw new Error('Tipo de policía desconocido: ' + kind);
  const d = BODY_DIMS[p.body];
  return {
    id: 'police_' + kind,
    name: 'Policía ' + p.label,
    category: 'police',
    body: p.body,
    engine: 'i4t',
    wheels: 4,
    dim: { len: d.len * p.scale, wid: d.wid * p.scale, hei: d.hei * p.scale },
    color: p.color,
    accent: p.accent,
    seed: hashString(kind),
    police: kind
  };
}

function policeExtras(b, look, meta) {
  const roof = meta.roof;
  const s = meta.side;
  const k = look.police;
  const bw = roof.w * 0.8;
  b.box('body', '#111111', 0, roof.y + 0.05, roof.z, bw, 0.05, 0.28);
  b.box('sirenR', '#ff0000', -bw * 0.25, roof.y + 0.11, roof.z, bw * 0.46, 0.09, 0.22);
  b.box('sirenB', '#0000ff', bw * 0.25, roof.y + 0.11, roof.z, bw * 0.46, 0.09, 0.22);
  for (const sx of [-1, 1]) {
    const x = sx * (s.x + 0.008);
    if (k === 'patrol') b.box('body', '#14171c', x, s.y, s.z, 0.012, s.h, s.len);
    else if (k === 'fast') b.box('body', '#e8e8e8', x, s.y, s.z, 0.012, s.h * 0.3, s.len * 1.4);
    else if (k === 'armored') b.box('body', '#10141a', x, s.y, s.z, 0.02, s.h * 0.9, s.len * 0.9);
    else if (k === 'swat') b.box('body', '#e8e8e8', x, s.y, s.z, 0.012, s.h * 0.35, s.len * 0.5);
    else if (k === 'special') b.box('body', '#1d70b8', x, s.y, s.z, 0.012, s.h * 0.25, s.len * 1.3);
  }
  if (k === 'armored') b.box('body', '#10141a', 0, 0.45, look.dim.len / 2 + 0.05, look.dim.wid * 0.9, 0.35, 0.12);
}

// ---------- Ensamblado ----------
function assemble(b, look, meta, f) {
  const root = new THREE.Group();
  root.name = look.name;
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);
  const ownGeos = [];
  const ownMats = [];

  const mk = (layer, mat, shadow) => {
    const g = b.geometry(layer);
    if (!g) return null;
    ownGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = !!shadow;
    bodyGroup.add(m);
    return m;
  };

  mk('body', MATS.body, true);
  mk('head', MATS.head, false);

  const tailMat = new THREE.MeshLambertMaterial({ color: 0x401010, emissive: 0xff1a1a, emissiveIntensity: TAIL_BASE });
  ownMats.push(tailMat);
  mk('tail', tailMat, false);

  let siren = null;
  if (look.police) {
    const red = new THREE.MeshLambertMaterial({ color: 0x550000, emissive: 0xff1111, emissiveIntensity: 0.1 });
    const blue = new THREE.MeshLambertMaterial({ color: 0x000055, emissive: 0x2244ff, emissiveIntensity: 0.1 });
    ownMats.push(red, blue);
    mk('sirenR', red, false);
    mk('sirenB', blue, false);
    siren = { red, blue, phase: Math.random() * PI * 2 };
  }

  const wheels = [];
  const wheelParent = meta.wheelsInBody ? bodyGroup : root;
  for (const w of meta.wheels) {
    const pivot = new THREE.Group();
    pivot.position.set(w.x, w.r, w.z);
    const spin = new THREE.Mesh(wheelGeometry(w.r, w.w, f.rim), MATS.wheel);
    spin.castShadow = true;
    pivot.add(spin);
    wheelParent.add(pivot);
    wheels.push({ pivot, spin, front: w.front, radius: w.r, x: w.x, z: w.z });
  }

  const beam = new THREE.Mesh(BEAM_GEO, MATS.beam);
  beam.position.set(0, 0, meta.lightZ);
  beam.scale.set(meta.beamWidth || 1, 1, 1);
  beam.renderOrder = 2;
  root.add(beam);

  const blob = new THREE.Mesh(BLOB_GEO, MATS.blob);
  blob.position.y = 0.03;
  blob.scale.set(look.dim.wid * 0.62, 1, look.dim.len * 0.62);
  blob.renderOrder = 1;
  root.add(blob);

  root.userData = {
    id: look.id,
    dim: look.dim,
    radius: Math.max(look.dim.len, look.dim.wid) / 2,
    bodyGroup,
    wheels,
    tailMat,
    siren,
    ownGeos,
    ownMats
  };
  return root;
}

function constructModel(look) {
  const b = new Builder();
  const f = chooseFeatures(look);
  let meta;
  switch (look.body) {
    case 'hatch': case 'sedan': case 'coupe': case 'super': case 'hyper':
    case 'muscle': case 'suv': case 'pickup': case 'race': case 'special': case 'monster':
      meta = buildCar(b, look, f, CAR_SPECS[look.body]);
      break;
    case 'formula': meta = buildFormula(b, look, f); break;
    case 'buggy': meta = buildBuggy(b, look, f); break;
    case 'van': case 'bus': case 'truck': meta = buildBoxy(b, look, f); break;
    case 'moto': meta = buildMoto(b, look, f); break;
    case 'tuk': meta = buildTuk(b, look, f); break;
    default: throw new Error('Carrocería sin constructor: ' + look.body);
  }
  if (look.police) policeExtras(b, look, meta);
  else nameExtras(b, look, meta);
  return assemble(b, look, meta, f);
}

export function buildVehicleModel(v) {
  return constructModel(makeLook(v));
}

export function buildPoliceModel(kind) {
  return constructModel(policeLook(kind));
}

// Construye todos los modelos y devuelve una lista de errores (vacía = todo correcto).
export function selfTestModels(vehicles) {
  const errors = [];
  const check = (name, model, expectedWheels) => {
    const ud = model.userData;
    if (ud.wheels.length !== expectedWheels) errors.push(name + ': tiene ' + ud.wheels.length + ' ruedas, se esperaban ' + expectedWheels);
    if (!ud.bodyGroup || ud.bodyGroup.children.length === 0) errors.push(name + ': carrocería vacía');
    ud.bodyGroup.traverse((o) => {
      if (o.geometry && o.geometry.attributes.position) {
        const arr = o.geometry.attributes.position.array;
        for (let i = 0; i < arr.length; i++) {
          if (!Number.isFinite(arr[i])) { errors.push(name + ': geometría con valores no válidos'); return; }
        }
      }
    });
  };
  for (const v of vehicles) {
    try {
      const m = buildVehicleModel(v);
      check(v.name, m, v.wheels || 4);
      disposeVehicleModel(m);
    } catch (e) {
      errors.push(v.name + ': ' + e.message);
    }
  }
  for (const kind of POLICE_KINDS) {
    try {
      const m = buildPoliceModel(kind);
      check('Policía ' + kind, m, 4);
      if (!m.userData.siren) errors.push('Policía ' + kind + ': sin luces de emergencia');
      disposeVehicleModel(m);
    } catch (e) {
      errors.push('Policía ' + kind + ': ' + e.message);
    }
  }
  return errors;
}
// FIN
