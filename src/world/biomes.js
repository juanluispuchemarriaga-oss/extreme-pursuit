// Definición de biomas. Solo datos.
// surface: debe existir en SURFACES (vehicle.js): asphalt, concrete, dirt, grass, sand.

export const BIOMES = {
  residential: {
    id: 'residential', label: 'Barrio residencial', weight: 22,
    ground: '#6f9a54', groundAlt: '#7aa75d', surface: 'grass', dirtRoads: false,
    lamp: 30, treeP: 0.6, parkedP: 0.3,
    palette: ['#e8d9b8', '#d9a066', '#cfe0e8', '#e6b8b8', '#c9d6a8', '#f0e6d2'],
    roofs: ['#8a3b2e', '#4b4f5c', '#6b4a3a', '#2f3a4a']
  },
  commercial: {
    id: 'commercial', label: 'Zona comercial', weight: 14,
    ground: '#9a9da3', groundAlt: '#a6a9ae', surface: 'concrete', dirtRoads: false,
    lamp: 30, treeP: 0.25, parkedP: 0.1,
    palette: ['#d6d2c4', '#b8c4cf', '#e0c9a6', '#c9b8d6'],
    roofs: ['#666a72']
  },
  downtown: {
    id: 'downtown', label: 'Ciudad moderna', weight: 12,
    ground: '#8b8f96', groundAlt: '#969aa1', surface: 'concrete', dirtRoads: false,
    lamp: 30, treeP: 0.35, parkedP: 0.0,
    palette: ['#9fb4c7', '#7f93a8', '#b8c2cc', '#6f7f8f', '#a8b5a0'],
    roofs: ['#59606a']
  },
  industrial: {
    id: 'industrial', label: 'Zona industrial', weight: 12,
    ground: '#7b7468', groundAlt: '#867f72', surface: 'concrete', dirtRoads: false,
    lamp: 40, treeP: 0.05, parkedP: 0.0,
    palette: ['#8d96a1', '#a3a69b', '#7b8fa3', '#b0a08c'],
    roofs: ['#5b5f66']
  },
  rural: {
    id: 'rural', label: 'Carretera rural', weight: 16,
    ground: '#8bb35c', groundAlt: '#7fa650', surface: 'grass', dirtRoads: true,
    lamp: 0, treeP: 0.35, parkedP: 0.0,
    palette: ['#d9c9a0', '#cfd6d9', '#e0b9a0'],
    roofs: ['#7a4a3a', '#5a5f66']
  },
  desert: {
    id: 'desert', label: 'Desierto', weight: 14,
    ground: '#dcbc7e', groundAlt: '#d2b070', surface: 'sand', dirtRoads: true,
    lamp: 0, treeP: 0, parkedP: 0.0,
    palette: ['#c9a36a', '#d2b183'],
    roofs: ['#a88458']
  },
  facility: {
    id: 'facility', label: 'Instalación especial', weight: 6,
    ground: '#7d8570', groundAlt: '#868e79', surface: 'dirt', dirtRoads: false,
    lamp: 40, treeP: 0.1, parkedP: 0.0,
    palette: ['#70786a', '#8a9199', '#7a8470'],
    roofs: ['#4f5560']
  }
};

export const BIOME_LIST = Object.values(BIOMES);

// r en [0,1) -> id de bioma según pesos.
export function pickBiome(r) {
  let total = 0;
  for (const b of BIOME_LIST) total += b.weight;
  let t = r * total;
  for (const b of BIOME_LIST) {
    t -= b.weight;
    if (t < 0) return b.id;
  }
  return BIOME_LIST[0].id;
    }
