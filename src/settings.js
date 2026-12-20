// Grown-up settings (picked on the start screen and kept in this browser), plus an optional
// 4-digit PIN so little hands can't change them.
const KEY = 'choochoo.settings';

export const QUALITY_LEVELS = ['low', 'medium', 'high'];
export const STIM_LEVELS = ['normal', 'less', 'least'];
export const FUEL_MIN = 5, FUEL_MAX = 20; // minutes a tank of fuel can be set to last

const stored = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
export const settings = {
  quality: QUALITY_LEVELS.includes(stored.quality) ? stored.quality : 'high',
  stim: STIM_LEVELS.includes(stored.stim) ? stored.stim : 'normal',
  pin: /^\d{4}$/.test(stored.pin ?? '') ? stored.pin : null,
  // Fuel: a tank lasts fuelMinutes of play; once it's empty, the ride ends at the next station or depot
  fuel: stored.fuel === true,
  fuelMinutes: Number.isInteger(stored.fuelMinutes) ? Math.min(FUEL_MAX, Math.max(FUEL_MIN, stored.fuelMinutes)) : 15,
};
// forgot the PIN? open the game with ?resetpin to remove it
if (new URLSearchParams(location.search).has('resetpin')) { settings.pin = null; save(); }

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* no storage: settings last until the page closes */ }
}

// How hard the device works. Read once when the game loads, so a change reloads the page.
//   pixelRatio: the most screen pixels per CSS pixel; shadows: shadow map size (0 = none);
//   flora: how many trees and props; particles: how much rain, snow and falling leaves
const QUALITY = {
  low: { pixelRatio: 1, antialias: false, shadows: 0, flora: 0.45, particles: 0.4 },
  medium: { pixelRatio: 1.5, antialias: true, shadows: 1024, flora: 0.7, particles: 0.7 },
  high: { pixelRatio: 2, antialias: true, shadows: 2048, flora: 1, particles: 1 },
};
export const quality = QUALITY[settings.quality];

// How busy and loud the game is. Applied when Play is pressed (and again after a pause).
//   volume: overall loudness; speech: the spoken lines ("Welcome to ...!"); mash: bells for mashed keys
//   and taps on the world; horn: the train's horn loudness; autoHorns: the horns nobody pressed for
//   (leaving stations and depots, at drawbridges); bells: crossing and drawbridge bell loudness (0 = none);
//   ships: ships' foghorns; flashing: crossing lights flash (or just stay on); topSpeed: the train's top
//   speed (m/s); weather: how much rain, snow and falling leaves (0 = none); saturation: colour (1 = full)
const STIM = {
  normal: { volume: 0.7, speech: true, mash: true, horn: 1, autoHorns: true, bells: 1, ships: true, flashing: true, topSpeed: 20, weather: 1, saturation: 1 },
  less: { volume: 0.5, speech: true, mash: false, horn: 0.6, autoHorns: false, bells: 0.5, ships: true, flashing: true, topSpeed: 15, weather: 0.5, saturation: 0.85 },
  least: { volume: 0.4, speech: false, mash: false, horn: 0.35, autoHorns: false, bells: 0, ships: false, flashing: false, topSpeed: 11, weather: 0, saturation: 0.55 },
};
export const stim = () => STIM[settings.stim];
