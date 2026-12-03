// Constantes del gestor de audio.

export const EMPTY = [];
export const MUTE = { level: 0, pan: 0, mute: true };

// Motor que se oye en cada tipo de policía
export const POLICE_ENGINE = { patrol: 'i4', fast: 'v6t', armored: 'v8', swat: 'v8', special: 'v8t' };

export const QUALITY = {
  low:    { voices: 12, sirens: 2, helis: 2, jets: 1, missiles: 2, pEngines: 1, pTires: 0 },
  medium: { voices: 20, sirens: 3, helis: 3, jets: 2, missiles: 3, pEngines: 2, pTires: 1 },
  high:   { voices: 28, sirens: 4, helis: 3, jets: 2, missiles: 3, pEngines: 3, pTires: 2 }
};

// Eventos de interfaz que otros módulos emiten con bus.emit(evento)
export const UI_EVENTS = {
  'ui:click': 'click', 'ui:back': 'back', 'ui:open': 'open', 'ui:select': 'select',
  'ui:tab': 'tab', 'ui:buy': 'buy', 'ui:deny': 'deny', 'ui:pause': 'pause', 'ui:resume': 'resume',
  'reward:small': 'coin', 'reward:big': 'reward_big',
  'mission:started': 'mission_start', 'mission:completed': 'mission_done',
  'mission:failed': 'mission_fail', 'mission:tick': 'tick',
  'game:over': 'game_over'
};

export const PICKUP_TYPES = ['turbo', 'shield', 'repair', 'emp', 'invuln', 'money', 'nitro'];

// Todos los nombres de sonido que el gestor reproduce (los verifica selfTestAudio)
export const USED_SOUNDS = [
  'click', 'back', 'open', 'select', 'tab', 'buy', 'deny', 'pause', 'resume', 'coin', 'reward_big',
  'mission_start', 'mission_done', 'mission_fail', 'tick', 'game_over', 'scrape', 'hit_light',
  'hit_medium', 'hit_heavy', 'explosion', 'missile_launch', 'jet_pass', 'nitro_on', 'nitro_off',
  'heat_up', 'escaped', 'emp_blast', 'warning', 'powerup_end', 'blowoff', 'shift_pop', 'alarm_low',
  'prop_plastic', 'prop_wood', 'prop_metal', 'prop_stone', 'prop_tree',
  'pickup_turbo', 'pickup_shield', 'pickup_repair', 'pickup_emp', 'pickup_invuln',
  'pickup_money', 'pickup_nitro'
];
// FIN
