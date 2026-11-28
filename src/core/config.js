// Configuración global. Solo datos y una función de detección.
// Cualquier número de balance del juego debe vivir aquí.

export const CONFIG = {
  VERSION: '0.1.0',
  SAVE_KEY: 'extreme-pursuit-save',
  SAVE_VERSION: 1,

  START_MONEY: 500,
  START_VEHICLE: 'veh_001',

  // Escala entre velocidad "real" (km/h del catálogo) y velocidad en el juego.
  // 0.6 hace que un vehículo de 450 km/h vaya a 75 m/s: jugable en cámara aérea.
  SPEED_SCALE: 0.6,

  MAX_UPGRADE_LEVEL: 5,
  UPGRADE_KEYS: ['engine', 'grip', 'armor', 'brakes'],
  UPGRADE_LABELS: {
    engine: 'Motor',
    grip: 'Agarre',
    armor: 'Blindaje',
    brakes: 'Frenos'
  },

  WORLD: {
    CHUNK_SIZE: 120,       // metros por lado de cada sector
    ROAD_WIDTH: 14,
    MAX_ACTIVE_CHUNKS: 25
  },

  // Búsqueda policial: umbral(n) = BASE_THRESHOLD * GROWTH^(n-1)
  // El sistema es escalable: no hay nivel máximo fijo.
  HEAT: {
    BASE_THRESHOLD: 100,
    GROWTH: 1.6,
    DECAY_PER_SECOND: 2.5,
    CHAOS_COLLISION: 8,
    CHAOS_DESTROY_PROP: 3,
    CHAOS_PER_SECOND_SURVIVED: 1.2,
    CHAOS_SPEEDING_PER_SECOND: 2.0
  },

  GRAPHICS: {
    low: {
      label: 'Bajo',
      pixelRatio: 1,
      antialias: false,
      shadows: false,
      shadowMapSize: 512,
      viewDistance: 220,
      maxParticles: 150,
      maxPolice: 6,
      maxSkidMarks: 60,
      fpsCap: 30,
      reflections: false
    },
    medium: {
      label: 'Medio',
      pixelRatio: 1.25,
      antialias: false,
      shadows: true,
      shadowMapSize: 1024,
      viewDistance: 300,
      maxParticles: 400,
      maxPolice: 10,
      maxSkidMarks: 150,
      fpsCap: 60,
      reflections: false
    },
    high: {
      label: 'Alto',
      pixelRatio: 1.5,
      antialias: true,
      shadows: true,
      shadowMapSize: 2048,
      viewDistance: 400,
      maxParticles: 900,
      maxPolice: 14,
      maxSkidMarks: 300,
      fpsCap: 60,
      reflections: true
    }
  }
};

// Elige calidad inicial según el dispositivo.
// Un Android de 4 GB cae en "medium".
export function detectQuality() {
  const mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 4;
  if (mem <= 2) return 'low';
  if (mem <= 4) return 'medium';
  return 'high';
}

export function getGraphics(quality) {
  return CONFIG.GRAPHICS[quality] || CONFIG.GRAPHICS.medium;
    }
