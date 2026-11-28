import { CONFIG } from '../core/config.js';
import { hashString, mulberry32 } from '../core/util.js';

// Nombres inspirados en vehículos reales, pero con nombres propios
// para evitar problemas de licencias. Para renombrar, edita la primera columna.

export const CATEGORIES = [
  { id: 'sedan',      label: 'Sedanes y compactos' },
  { id: 'muscle',     label: 'Muscle cars' },
  { id: 'classic',    label: 'Clásicos' },
  { id: 'sport',      label: 'Deportivos' },
  { id: 'super',      label: 'Superdeportivos' },
  { id: 'moto_naked', label: 'Motos naked' },
  { id: 'moto_sport', label: 'Motos deportivas' },
  { id: 'offroad',    label: 'Todoterrenos' },
  { id: 'truck',      label: 'Camionetas' },
  { id: 'race',       label: 'Competición' },
  { id: 'special',    label: 'Especiales' }
];

// Dimensiones base (metros) por carrocería. models.js las usará para construir cada modelo.
export const BODY_DIMS = {
  hatch:   { len: 3.9,  wid: 1.7,  hei: 1.45 },
  sedan:   { len: 4.7,  wid: 1.85, hei: 1.4 },
  coupe:   { len: 4.4,  wid: 1.85, hei: 1.25 },
  super:   { len: 4.5,  wid: 2.0,  hei: 1.12 },
  hyper:   { len: 4.6,  wid: 2.05, hei: 1.1 },
  muscle:  { len: 4.8,  wid: 1.9,  hei: 1.35 },
  suv:     { len: 4.4,  wid: 1.9,  hei: 1.9 },
  pickup:  { len: 5.2,  wid: 2.0,  hei: 1.8 },
  van:     { len: 5.0,  wid: 2.0,  hei: 2.2 },
  buggy:   { len: 3.6,  wid: 2.0,  hei: 1.5 },
  race:    { len: 4.6,  wid: 2.0,  hei: 1.0 },
  formula: { len: 5.0,  wid: 2.0,  hei: 0.95 },
  monster: { len: 5.5,  wid: 3.0,  hei: 3.2 },
  truck:   { len: 8.0,  wid: 2.5,  hei: 3.2 },
  bus:     { len: 11.0, wid: 2.55, hei: 3.2 },
  moto:    { len: 2.1,  wid: 0.8,  hei: 1.2 },
  tuk:     { len: 2.6,  wid: 1.4,  hei: 1.7 },
  special: { len: 4.8,  wid: 2.0,  hei: 1.3 }
};

// Perfiles de motor que usará el audio procedural (Entrega 6).
export const ENGINE_KEYS = [
  'i4', 'i4t', 'i4d', 'i6', 'i6t', 'v6', 'v6t', 'v6h',
  'v8', 'v8s', 'v8t', 'v8h', 'v10', 'v12', 'v12t', 'v12h',
  'w16', 'boxer', 'boxert', 'rotary', 'ev',
  'm1', 'm2', 'm4', 'mv4'
];

const PALETTE = [
  '#d62828', '#f77f00', '#fcbf49', '#2a9d8f', '#1d70b8', '#3a0ca3',
  '#e5e5e5', '#2b2d42', '#6a994e', '#c1121f', '#00b4d8', '#ff006e'
];

// Columnas:
// nombre, categoría, precio, vmax(km/h), aceleración(0-10), maniobrabilidad(0-10),
// derrape(0-10), resistencia(0-10), frenado(0-10), peso(kg), carrocería, motor
const ROWS = [
  // ---- Sedanes y compactos (12) ----
  ['Urbano 1.4',            'sedan', 0,     150, 3.0, 5.0, 4.0, 5.0, 4.5, 1100, 'hatch',  'i4'],
  ['Compacto Sol',          'sedan', 1500,  160, 3.4, 5.2, 4.2, 5.0, 4.6, 1100, 'hatch',  'i4'],
  ['Berlina Norte',         'sedan', 3000,  170, 3.6, 5.0, 3.8, 5.5, 5.0, 1350, 'sedan',  'i4'],
  ['Taxi Metro',            'sedan', 4500,  165, 3.5, 4.6, 3.6, 6.5, 5.0, 1400, 'sedan',  'i4d'],
  ['Familiar Vega',         'sedan', 5500,  175, 3.8, 4.8, 3.5, 6.0, 5.0, 1450, 'sedan',  'i4'],
  ['Hatch GTI Fuego',       'sedan', 8000,  195, 5.4, 6.5, 6.0, 5.0, 6.0, 1200, 'hatch',  'i4t'],
  ['Ejecutivo Aurum',       'sedan', 9000,  210, 5.2, 5.5, 4.2, 6.0, 6.0, 1700, 'sedan',  'v6'],
  ['Hatch Rally 4x4',       'sedan', 12000, 200, 5.8, 6.8, 7.0, 5.5, 6.0, 1300, 'hatch',  'i4t'],
  ['Turbo Sedán RS',        'sedan', 14000, 235, 6.2, 6.0, 5.5, 6.0, 6.5, 1600, 'sedan',  'i4t'],
  ['Limusina Imperial',     'sedan', 18000, 190, 3.5, 3.5, 2.5, 8.0, 4.5, 2600, 'sedan',  'v8'],
  ['Gran Berlina V8',       'sedan', 22000, 250, 6.8, 5.4, 5.0, 6.5, 6.5, 1900, 'sedan',  'v8'],
  ['Sedán Eléctrico Volta', 'sedan', 26000, 230, 7.4, 6.0, 4.0, 6.0, 7.0, 1900, 'sedan',  'ev'],

  // ---- Muscle cars (10) ----
  ['Potro V8 Clásico',      'muscle', 15000, 215, 6.2, 4.5, 7.5, 6.5, 5.0, 1600, 'muscle', 'v8'],
  ['Roadrunner 440',        'muscle', 20000, 225, 6.5, 4.2, 8.0, 6.5, 4.8, 1650, 'muscle', 'v8'],
  ['Pony Bullit 68',        'muscle', 24000, 220, 6.4, 5.0, 7.0, 6.0, 5.2, 1550, 'muscle', 'v8'],
  ['Retador 392',           'muscle', 28000, 250, 7.2, 4.8, 7.8, 6.8, 5.5, 1850, 'muscle', 'v8'],
  ['Trans Firebird',        'muscle', 30000, 235, 6.9, 5.2, 7.4, 6.0, 5.5, 1650, 'muscle', 'v8'],
  ['Gran Sport 454',        'muscle', 38000, 260, 7.5, 4.6, 8.2, 6.8, 5.2, 1800, 'muscle', 'v8'],
  ['Corcel Shelby GT',      'muscle', 52000, 290, 8.2, 5.2, 8.2, 6.5, 6.0, 1750, 'muscle', 'v8s'],
  ['Camarón ZL1',           'muscle', 55000, 295, 8.3, 5.6, 8.0, 6.5, 6.2, 1800, 'muscle', 'v8s'],
  ['Retador Hellfire',      'muscle', 60000, 300, 8.4, 5.0, 8.5, 7.0, 6.0, 1950, 'muscle', 'v8s'],
  ['Charger Dragster',      'muscle', 70000, 310, 8.8, 4.4, 8.8, 6.2, 5.5, 1900, 'muscle', 'v8s'],

  // ---- Clásicos (6) ----
  ['Bavaro Sport-M E30',    'classic', 22000,  230, 6.0, 7.2, 7.0, 6.0, 6.5, 1200, 'coupe',  'i4'],
  ['Corvetta C3 Stingray',  'classic', 30000,  240, 6.6, 5.4, 7.0, 6.0, 5.5, 1450, 'muscle', 'v8'],
  ['Integrale Delta Evo',   'classic', 34000,  240, 6.8, 8.4, 7.2, 5.8, 7.0, 1300, 'hatch',  'i4t'],
  ['Ashford DB-5 Clásico',  'classic', 120000, 230, 6.0, 6.0, 6.4, 6.5, 5.8, 1500, 'coupe',  'i6'],
  ['Toro Countach 25',      'classic', 380000, 300, 8.0, 6.2, 8.0, 6.0, 6.8, 1200, 'super',  'v12'],
  ['Cavallo 250 GTO',       'classic', 500000, 270, 6.8, 6.8, 7.4, 6.8, 6.5, 1100, 'coupe',  'v12'],

  // ---- Deportivos (14) ----
  ['Subaro Rally STI',      'sport', 36000,  250, 7.1, 8.2, 8.0, 6.0, 7.2, 1450, 'sedan', 'boxert'],
  ['Evo Lancero X',         'sport', 38000,  255, 7.2, 8.0, 7.5, 6.2, 7.2, 1500, 'sedan', 'i4t'],
  ['Mazuda RX-Rotor',       'sport', 40000,  265, 7.4, 8.0, 8.4, 5.5, 7.0, 1260, 'coupe', 'rotary'],
  ['Kaze Sky-R34 Turbo',    'sport', 45000,  280, 7.8, 7.6, 7.2, 6.5, 7.5, 1560, 'coupe', 'i6t'],
  ['Mazuda RX Spirit R',    'sport', 55000,  275, 7.6, 8.2, 8.6, 5.5, 7.2, 1280, 'coupe', 'rotary'],
  ['Tomoya Supremo MK4',    'sport', 60000,  290, 8.0, 7.4, 7.5, 6.5, 7.5, 1500, 'coupe', 'i6t'],
  ['Tomoya Supremo GR',     'sport', 72000,  295, 8.0, 7.8, 7.2, 6.8, 8.0, 1500, 'coupe', 'i6t'],
  ['Bavaro M3 Competition', 'sport', 80000,  300, 8.2, 8.0, 7.8, 6.8, 8.0, 1700, 'sedan', 'i6t'],
  ['Corvetta C8',           'sport', 85000,  310, 8.6, 7.8, 7.0, 6.5, 8.0, 1530, 'coupe', 'v8'],
  ['Estrella AMX 63',       'sport', 90000,  315, 8.5, 7.4, 7.2, 7.0, 8.2, 1900, 'sedan', 'v8t'],
  ['Kaze Sky-R35',          'sport', 95000,  315, 8.8, 8.0, 6.8, 7.0, 8.5, 1740, 'coupe', 'v6t'],
  ['Akura NSX Sakura',      'sport', 110000, 305, 8.7, 8.4, 6.6, 6.4, 8.4, 1500, 'coupe', 'v6h'],
  ['Estrella AMX GT Black', 'sport', 140000, 325, 9.0, 8.0, 7.5, 7.0, 8.6, 1650, 'coupe', 'v8t'],
  ['Pórtico 911 Turbo',     'sport', 180000, 330, 8.8, 8.8, 6.5, 7.0, 8.6, 1640, 'coupe', 'boxert'],

  // ---- Superdeportivos (29) ----
  ['Pórtico GT3 RS',        'super', 210000,  320, 8.6, 9.2, 7.0, 6.8, 9.0, 1450, 'coupe', 'boxer'],
  ['Cavallo F8 Rosso',      'super', 220000,  340, 9.0, 8.2, 7.2, 6.4, 8.4, 1500, 'super', 'v8t'],
  ['Ashford Vantaje',       'super', 190000,  310, 8.6, 8.0, 7.2, 6.5, 8.3, 1530, 'super', 'v8t'],
  ['Cavallo SF Stradale',   'super', 260000,  350, 9.3, 8.0, 7.0, 6.4, 8.4, 1570, 'super', 'v8t'],
  ['Toro Huracán',          'super', 280000,  335, 9.0, 8.6, 8.0, 6.5, 8.3, 1422, 'super', 'v10'],
  ['Cavallo 812 Veloce',    'super', 300000,  340, 9.1, 7.8, 7.6, 6.5, 8.2, 1600, 'super', 'v12'],
  ['Mac Lorne 720',         'super', 320000,  340, 9.2, 8.4, 7.4, 6.2, 8.6, 1419, 'super', 'v8t'],
  ['Toro Aventador SVJ',    'super', 420000,  350, 9.4, 8.0, 8.2, 6.5, 8.5, 1525, 'super', 'v12'],
  ['Toro Revuelto',         'super', 600000,  355, 9.5, 8.2, 8.2, 6.5, 8.6, 1700, 'super', 'v12h'],
  ['Cavallo Enzo Mito',     'super', 650000,  350, 9.4, 8.0, 7.4, 6.2, 8.4, 1255, 'hyper', 'v12'],
  ['Pórtico 918 Hybrid',    'super', 600000,  345, 9.4, 8.6, 6.8, 6.8, 8.8, 1700, 'hyper', 'v8h'],
  ['Mac Lorne P1 Fury',     'super', 700000,  350, 9.6, 8.6, 7.2, 6.2, 9.0, 1490, 'hyper', 'v8h'],
  ['Ashford Vulcano',       'super', 700000,  330, 9.0, 7.6, 7.6, 6.6, 8.2, 1350, 'super', 'v12'],
  ['Cavallo LaFerra',       'super', 750000,  355, 9.6, 8.4, 7.8, 6.4, 8.8, 1255, 'hyper', 'v12h'],
  ['Toro Sián',             'super', 800000,  350, 9.5, 8.0, 8.2, 6.4, 8.6, 1700, 'hyper', 'v12h'],
  ['Mac Lorne Senna X',     'super', 850000,  340, 9.4, 9.0, 6.5, 6.0, 9.2, 1198, 'race',  'v8t'],
  ['Mac Lorne F1 Clásico',  'super', 1000000, 375, 9.2, 7.6, 6.8, 6.0, 8.4, 1138, 'hyper', 'v12'],
  ['Bugatto Veyron 16.4',   'super', 1200000, 410, 9.7, 6.8, 5.5, 7.0, 9.0, 1990, 'hyper', 'w16'],
  ['Paganelli Huaira',      'super', 1250000, 380, 9.5, 8.4, 7.4, 6.2, 8.8, 1350, 'hyper', 'v12t'],
  ['Paganelli Zonda R',     'super', 1300000, 350, 9.5, 8.8, 7.4, 6.0, 8.8, 1070, 'hyper', 'v12'],
  ['Köhnig Agera RS',       'super', 1400000, 440, 9.8, 7.6, 6.8, 6.4, 9.3, 1395, 'hyper', 'v8t'],
  ['Köhnig Regera',         'super', 1500000, 410, 9.8, 7.2, 6.0, 6.5, 9.2, 1590, 'hyper', 'v8h'],
  ['Köhnig Jesko',          'super', 1600000, 480, 10.0, 7.5, 6.8, 6.4, 9.5, 1420, 'hyper', 'v8t'],
  ['Bugatto Chirón SS',     'super', 1800000, 440, 10.0, 7.0, 5.5, 7.0, 9.2, 1995, 'hyper', 'w16'],
  ['Ashford Valkiria',      'super', 1900000, 400, 9.7, 9.0, 6.8, 6.2, 9.4, 1030, 'hyper', 'v12h'],
  ['Bugatto Bolide Pro',    'super', 2200000, 450, 10.0, 8.0, 6.0, 6.0, 9.6, 1240, 'race',  'w16'],

  // ---- Motos naked (8) ----
  ['Naked 250 Cobra',       'moto_naked', 6000,  170, 5.5, 8.0, 6.0, 3.0, 6.5, 150, 'moto', 'm1'],
  ['Naked 400 Lince',       'moto_naked', 12000, 190, 6.2, 8.0, 6.5, 3.0, 7.0, 170, 'moto', 'm2'],
  ['Café Racer Retro',      'moto_naked', 14000, 180, 5.5, 7.0, 6.5, 3.2, 6.0, 190, 'moto', 'm2'],
  ['Chopper Custom',        'moto_naked', 17000, 170, 5.0, 5.0, 5.5, 3.5, 5.0, 280, 'moto', 'm2'],
  ['Naked 600 Tigre',       'moto_naked', 20000, 225, 7.2, 8.2, 6.8, 3.0, 7.5, 185, 'moto', 'm4'],
  ['Monster Roja',          'moto_naked', 30000, 235, 7.6, 8.0, 7.2, 3.0, 7.6, 190, 'moto', 'm2'],
  ['Streetfighter V4',      'moto_naked', 48000, 270, 8.8, 8.4, 7.0, 3.0, 8.2, 199, 'moto', 'mv4'],
  ['Hypernaked 1000',       'moto_naked', 55000, 285, 9.0, 8.4, 7.2, 3.0, 8.4, 200, 'moto', 'm4'],

  // ---- Motos deportivas (9) ----
  ['Sport 300 Rayo',        'moto_sport', 15000,  195, 6.8, 8.6, 6.5, 3.0, 7.5, 165, 'moto', 'm1'],
  ['Sport 600 Halcón',      'moto_sport', 28000,  245, 8.0, 8.8, 6.8, 3.0, 8.0, 190, 'moto', 'm4'],
  ['Sport 750 Fénix',       'moto_sport', 38000,  265, 8.5, 8.8, 7.0, 3.0, 8.2, 195, 'moto', 'm4'],
  ['Eléctrica Volt R',      'moto_sport', 45000,  260, 9.0, 8.6, 6.0, 3.0, 8.4, 220, 'moto', 'ev'],
  ['Superbike R1000',       'moto_sport', 60000,  295, 9.2, 8.8, 7.0, 3.0, 8.6, 200, 'moto', 'm4'],
  ['Hayabuza 1300',         'moto_sport', 70000,  312, 9.3, 8.0, 6.5, 3.2, 8.2, 215, 'moto', 'm4'],
  ['Superbike V4 Corse',    'moto_sport', 85000,  305, 9.4, 9.0, 7.0, 3.0, 8.8, 202, 'moto', 'mv4'],
  ['Ninja Spectro H2',      'moto_sport', 120000, 330, 9.8, 8.2, 6.4, 3.0, 8.6, 238, 'moto', 'm4'],
  ['MotoGP Réplica',        'moto_sport', 250000, 340, 9.8, 9.4, 7.5, 3.0, 9.4, 160, 'moto', 'mv4'],

  // ---- Todoterrenos (9) ----
  ['Rubicón 4x4',           'offroad', 15000,  160, 4.8, 6.0, 7.0, 8.5, 5.0, 1900, 'suv',   'v6'],
  ['Buggy Desierto',        'offroad', 18000,  190, 6.5, 8.0, 8.8, 4.5, 6.0, 800,  'buggy', 'i4'],
  ['Defensor 110',          'offroad', 22000,  170, 5.0, 5.8, 6.8, 8.5, 5.0, 2100, 'suv',   'i4d'],
  ['Land Cruzero',          'offroad', 40000,  200, 5.8, 5.8, 6.5, 9.0, 5.5, 2500, 'suv',   'v8'],
  ['Raptor Baja',           'offroad', 60000,  230, 7.0, 6.6, 8.2, 8.0, 6.0, 2700, 'pickup','v6t'],
  ['Hummer Titán',          'offroad', 70000,  180, 5.5, 4.5, 5.5, 10.0, 5.0, 3300, 'suv',   'v8'],
  ['Trophy Truck',          'offroad', 90000,  250, 7.8, 7.2, 8.5, 7.0, 6.8, 1900, 'buggy', 'v8'],
  ['Clase G Bruto',         'offroad', 100000, 220, 7.0, 5.8, 6.5, 9.0, 6.0, 2600, 'suv',   'v8t'],
  ['Rally Raid Dakar',      'offroad', 110000, 235, 7.5, 7.4, 8.4, 8.0, 7.0, 2000, 'buggy', 'v6t'],

  // ---- Camionetas (7) ----
  ['Furgoneta Reparto',     'truck', 6000,  140, 3.6, 4.2, 4.0, 7.0, 4.4, 2200, 'van',    'i4d'],
  ['Camioneta Granjera',    'truck', 8000,  150, 4.0, 4.8, 4.8, 7.5, 4.5, 1800, 'pickup', 'i4d'],
  ['Pickup F-Fuerte 150',   'truck', 20000, 190, 5.8, 5.0, 6.0, 8.0, 5.2, 2300, 'pickup', 'v8'],
  ['Pickup Ram Diésel',     'truck', 30000, 185, 5.5, 4.8, 5.6, 8.6, 5.0, 2800, 'pickup', 'i6'],
  ['Pickup Lightning EV',   'truck', 55000, 210, 8.0, 5.4, 5.0, 8.0, 6.6, 2900, 'pickup', 'ev'],
  ['Monster Truck Aplasta', 'truck', 65000, 130, 4.5, 4.0, 6.5, 10.0, 4.0, 5000, 'monster','v8'],
  ['Pickup Veloz SRT',      'truck', 80000, 260, 7.8, 5.5, 7.0, 7.5, 6.5, 2500, 'pickup', 'v8'],

  // ---- Competición (7) ----
  ['NASCAR Stock',          'race', 150000, 300, 8.2, 5.6, 6.8, 7.5, 6.0, 1500, 'muscle',  'v8'],
  ['Drift Machine Pro',     'race', 160000, 250, 8.0, 8.0, 10.0, 5.5, 7.4, 1300, 'coupe',  'i6t'],
  ['Rally Grupo B',         'race', 200000, 270, 8.4, 8.6, 9.0, 6.0, 8.0, 1100, 'hatch',   'i4t'],
  ['GT3 Endurance',         'race', 300000, 300, 8.8, 9.0, 6.8, 6.0, 9.0, 1250, 'race',    'v8'],
  ['Dragster Top Fuel',     'race', 400000, 420, 10.0, 3.0, 3.0, 3.0, 5.0, 1000, 'race',   'v8s'],
  ['Fórmula Relámpago',     'race', 500000, 360, 9.6, 9.4, 5.0, 4.0, 9.6, 750,  'formula','v6h'],
  ['Le Mans Prototipo',     'race', 650000, 345, 9.4, 9.2, 6.0, 5.0, 9.4, 1030, 'race',    'v8t'],

  // ---- Especiales (7) ----
  ['Tuk-Tuk Veloz',         'special', 3000,   100, 3.0, 6.0, 6.0, 3.5, 4.0, 400,   'tuk',     'm1'],
  ['Camión de Helados',     'special', 5000,   110, 2.8, 4.0, 3.5, 6.0, 4.0, 2400,  'van',     'i4d'],
  ['Ambulancia Rescate',    'special', 12000,  170, 5.0, 4.6, 4.5, 6.5, 5.5, 2800,  'van',     'i4d'],
  ['Autobús Urbano',        'special', 25000,  120, 3.0, 3.0, 2.8, 10.0, 4.0, 11000, 'bus',     'i6'],
  ['Camión Bomberos',       'special', 30000,  140, 3.8, 3.4, 3.5, 10.0, 5.0, 7000,  'truck',   'i6'],
  ['Camión Blindado Cash',  'special', 85000,  160, 4.6, 3.6, 3.8, 10.0, 5.4, 6500,  'truck',   'i6'],
  ['Cybra Futuro EV',       'special', 300000, 320, 9.2, 8.4, 6.0, 7.5, 9.0, 1800,  'special', 'ev']
];

function buildVehicle(row, index) {
  const [name, category, price, vmax, acc, hand, drift, dur, brk, mass, body, engine] = row;
  const seed = hashString(name);
  const rng = mulberry32(seed);
  const base = BODY_DIMS[body];
  const jitter = () => 0.96 + rng() * 0.08;
  const color = PALETTE[seed % PALETTE.length];
  const accent = PALETTE[(seed >>> 5) % PALETTE.length];
  return {
    id: 'veh_' + String(index + 1).padStart(3, '0'),
    index,
    name,
    category,
    price,
    vmax,
    acc,
    hand,
    drift,
    dur,
    brk,
    mass,
    body,
    engine,
    wheels: body === 'moto' ? 2 : (body === 'tuk' ? 3 : 4),
    dim: {
      len: base.len * jitter(),
      wid: base.wid * jitter(),
      hei: base.hei * jitter()
    },
    color,
    accent,
    seed
  };
}

export const VEHICLES = ROWS.map(buildVehicle);

const BY_ID = new Map(VEHICLES.map((v) => [v.id, v]));

export function getVehicle(id) {
  return BY_ID.get(id) || null;
}

export function vehiclesByCategory(categoryId) {
  return VEHICLES.filter((v) => v.category === categoryId);
}

// Devuelve una lista de errores. Lista vacía = catálogo válido.
export function validateCatalog() {
  const errors = [];
  const catIds = new Set(CATEGORIES.map((c) => c.id));
  const names = new Set();

  if (VEHICLES.length < 100) {
    errors.push('El catálogo tiene ' + VEHICLES.length + ' vehículos; se requieren al menos 100.');
  }

  VEHICLES.forEach((v, i) => {
    const tag = '#' + (i + 1) + ' "' + v.name + '"';
    if (ROWS[i].length !== 12) errors.push(tag + ': la fila no tiene 12 columnas.');
    if (names.has(v.name)) errors.push(tag + ': nombre duplicado.');
    names.add(v.name);
    if (!catIds.has(v.category)) errors.push(tag + ': categoría desconocida "' + v.category + '".');
    if (!BODY_DIMS[v.body]) errors.push(tag + ': carrocería desconocida "' + v.body + '".');
    if (!ENGINE_KEYS.includes(v.engine)) errors.push(tag + ': motor desconocido "' + v.engine + '".');
    if (!(v.price >= 0)) errors.push(tag + ': precio inválido.');
    if (!(v.vmax >= 60 && v.vmax <= 500)) errors.push(tag + ': velocidad máxima fuera de rango.');
    for (const k of ['acc', 'hand', 'drift', 'dur', 'brk']) {
      if (!(v[k] >= 0 && v[k] <= 10)) errors.push(tag + ': "' + k + '" fuera de 0-10.');
    }
    if (!(v.mass >= 100 && v.mass <= 20000)) errors.push(tag + ': peso fuera de rango.');
  });

  const starter = getVehicle(CONFIG.START_VEHICLE);
  if (!starter) errors.push('START_VEHICLE "' + CONFIG.START_VEHICLE + '" no existe en el catálogo.');
  else if (starter.price !== 0) errors.push('El vehículo inicial debe costar 0.');

  return errors;
            }
