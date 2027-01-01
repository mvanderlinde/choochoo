import * as THREE from 'three';
import { TrackNetwork } from './tracks.js';
import { PlannedNetwork } from './planned.js';
import { StationManager, Person } from './stations.js';
import { QuarryWorks } from './quarry.js';
import { Terrain, CHUNK, CHUNK_R } from './terrain.js';
import { FarLand } from './farland.js';
import { Roads } from './roads.js';
import { createWorld, SKY_HORIZON } from './world.js';
import { Train } from './train.js';
import { Sound } from './audio.js';
import { Weather } from './weather.js';
import { DepotManager, PAINTS } from './depot.js';
import { DayNight } from './daynight.js';
import { setClimateSeed, WATER_Y } from './heights.js';
import { setStartBiome } from './biomes.js';
import { spanAt } from './structures.js';
import { Minimap } from './minimap.js';
import { CrossingManager, STYLES } from './crossings.js';
import { quality, stim, settings } from './settings.js';
import { startMenu } from './menu.js';
import { loading } from './loading.js';

const renderer = new THREE.WebGLRenderer({ antialias: quality.antialias });
renderer.setPixelRatio(Math.min(devicePixelRatio, quality.pixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = quality.shadows > 0;
renderer.shadowMap.type = quality.shadows >= 2048 ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY_HORIZON);
scene.fog = new THREE.Fog(SKY_HORIZON, 250, 820);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 4000);
// Fit the view to the window. Listening from the start, so turning the device while the game is still
// loading counts too, and checked every frame as well, because iOS can fire 'resize' (or none at all)
// before it reports the new size.
let redraw = false;
const viewSize = new THREE.Vector2();
const fitView = () => {
  const s = renderer.getSize(viewSize);
  if (s.x === innerWidth && s.y === innerHeight) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  redraw = true; // (resizing clears the canvas, even while paused)
};
addEventListener('resize', fitView);
addEventListener('orientationchange', () => setTimeout(fitView, 300));

const hemi = new THREE.HemisphereLight(0xdff1ff, 0x5a7a3a, 1.2);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff3dd, 2.6);
sun.castShadow = quality.shadows > 0;
sun.shadow.mapSize.set(quality.shadows || 512, quality.shadows || 512);
Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 500 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);

// ---------- build the world ----------
// new world every visit (or ?seed=123); changing the quality reloads into the same world
const keptSeed = (() => { try { const s = sessionStorage.getItem('choochoo.seed'); sessionStorage.removeItem('choochoo.seed'); return s; } catch { return null; } })();
const seed = Number(new URLSearchParams(location.search).get("seed")) || Number(keptSeed) || Math.floor(Math.random() * 1e9);
setClimateSeed(seed);
setStartBiome(new URLSearchParams(location.search).get('biome')); // e.g. ?biome=christmas
// The railway is planned for the whole world up front (planned.js); ?tracks=grown has the original
// track instead, grown out from the train (tracks.js)
const planned = new URLSearchParams(location.search).get('tracks') !== 'grown';
// (the loading screen says what's happening, and moves its bar on, as the world is built: loading.js)
if (planned) loading.phase(0.1, 0.5, 'Planning the railway…');
const net = planned ? new PlannedNetwork(scene, seed, new URLSearchParams(location.search).get('biome')) : new TrackNetwork(scene, seed);
if (planned) { net.onReady = (done, total) => loading.step(done / total); await net.ready; } // (the plan for round the start, from the background workers)
loading.phase(planned ? 0.5 : 0.1, planned ? 0.62 : 0.3, 'Laying the track…');
await loading.frame();
const stations = new StationManager(scene, seed);
const roads = new Roads(scene, net, stations, seed + 1);
const terrain = new Terrain(scene, net, stations, roads);
const depots = new DepotManager(scene, net);
const grandCrossings = new CrossingManager(scene, net, stations, depots, roads);
net.blocked = (x, z) => depots.near(x, z, 12) || grandCrossings.blocks(x, z); // new track keeps out of depot yards, rivers and highways
net.planCrossing = (c, t, rand) => grandCrossings.plan(c, t, rand);
roads.terrain = terrain; roads.depots = depots; terrain.depots = depots; stations.terrain = terrain;
roads.crossings = grandCrossings; terrain.crossings = grandCrossings; grandCrossings.terrain = terrain;
net.crossings = grandCrossings; // (the planned railway's grand bridges: planned.js)
// ?bridge=1 for lots of grand bridges, or ?bridge=suspension (cantilever, towers, arch, stayed, viaduct) for lots of one design
const bridgeParam = new URLSearchParams(location.search).get('bridge');
if (bridgeParam) { net.grandEvery = 2; if (STYLES.includes(bridgeParam)) grandCrossings.force = bridgeParam; }
// ?depot=1: a depot just after the first station, and lots more after it
if (new URLSearchParams(location.search).get('depot')) net.depotSoon = true;
net.onEdgeAdded = (e) => {
  if (e.wantsStation) {
    const st = stations.create(e);
    terrain.markDirtyArea(st.trackPos.x, st.trackPos.z, st.lift ? 420 : st.townR + 70); // (ski villages reach up the mountain)
  }
  const gone = depots.checkEdge(e, net.trainPos);
  if (gone) { terrain.markDirtyArea(gone.p.x, gone.p.z, 220); if (gone.loop) net.dropYardLoop(gone.loop); }
  if (e.wantsDepot) {
    const dp = depots.create(e);
    if (dp) terrain.markDirtyArea(dp.p.x, dp.p.z, 220);
  }
  if (e.crossing) grandCrossings.build(e);
  roads.checkEdge(e);
  if (!e.wantsStation && !e.wantsDepot && !e.yard) roads.maybeCreate(e);
  terrain.markDirtyEdge(e);
};
net.onEdgeRemoved = (e) => {
  if (e.station) stations.remove(e.station);
  if (e.depot) depots.remove(e.depot);
  roads.removeForEdge(e);
  if (e.crossing) grandCrossings.release(e.crossing, net.trainPos);
};

// The ride starts in a depot, asleep in its sleeping shed with the shutters down. Press go and the
// shutters roll up, "Good morning!", and off you drive.
const firstEdge = net.start(), startDp = firstEdge.depot;
let train;
if (startDp) {
  const R = startDp.roads.sleep, p = new THREE.Vector3();
  let d = R.length; // (the head of the train where it stops to sleep)
  for (let x = 0; x <= R.length; x += 0.25) { R.pointAt(x, p); if (startDp.local(p.x, p.z).u >= startDp.spots.sleep) { d = x; break; } }
  train = new Train(scene, net, R, d);
  startDp.visit = { choice: 'sleep', painted: new Set(), sleep: 'waiting' };
  startDp.fan.pick = R;
  startDp.shut = startDp.shutTarget = 1;
} else train = new Train(scene, net, firstEdge, firstEdge.stationAt !== undefined ? Math.max(60, firstEdge.stationAt - 160) : firstEdge.length / 2); // (no room for the depot: just on the line; before its station, if it has one)
net.expand(train.edge, train.d);
loading.phase(planned ? 0.62 : 0.3, 0.95, 'Growing the hills and trees…');
await loading.frame();
const world = createWorld(scene);
const farLand = new FarLand(scene);
// (the land round the train, a piece at a time, letting the loading screen show between)
for (let total = 0, t = performance.now(); ;) {
  const left = terrain.update(train.loco.group.position, 1);
  total ||= left + 1;
  loading.step(1 - left / total);
  if (!left) break;
  if (performance.now() - t > 40) { await loading.frame(); t = performance.now(); }
}
const sound = new Sound();
const weather = new Weather(scene, world, { sun, hemi, sound });
const hourParam = new URLSearchParams(location.search).get('hour'); // e.g. ?hour=19 to start at dusk
const dayNight = new DayNight(scene, hourParam !== null ? Number(hourParam) % 24 : 9);
// the trucks, diggers and workers busy in the quarries near the train
const quarries = new QuarryWorks(scene, { net, roads, depots, crossings: grandCrossings, stations, terrain, Person });
const minimap = new Minimap(document.getElementById('minimap'), net, train, stations, depots, grandCrossings);
window.game = { get fuel() { return fuel; }, quarries, train, net, stations, terrain, roads, weather, dayNight, depots, minimap, crossings: grandCrossings, farLand }; // handy for debugging in the console

// ---------- input ----------
const held = new Set();
let started = false;
const startEl = document.getElementById('start');
// touch screens get big on-screen buttons (index.html shows them once body has the touch class)
let touch = false;
function useTouch() {
  if (touch) return;
  touch = true;
  document.body.classList.add('touch');
}
// the start screen: ▶ Play and ⚙️ Settings (the only way into the settings: there's no button for them in the game)
const menu0 = startMenu(startEl, {
  onPlay: () => start(),
  inGame: () => started,
  onQualityChange: () => { try { sessionStorage.setItem('choochoo.seed', seed); } catch { /* new world then */ } location.reload(); },
});
if (new URLSearchParams(location.search).has('touch') || matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches) useTouch();
addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') useTouch(); sound.ctx?.resume?.(); }, true);
// no zooming at all: iOS Safari ignores user-scalable=no, so stop pinches and double-tap zoom here
// (the buttons use pointer events, which still arrive)
for (const g of ['gesturestart', 'gesturechange', 'gestureend']) addEventListener(g, (e) => e.preventDefault(), { passive: false });
addEventListener('touchmove', (e) => { if (!e.target.closest?.('#settings')) e.preventDefault(); }, { passive: false }); // (the settings can scroll on small screens)
let lastTouchEnd = 0;
addEventListener('touchend', (e) => {
  const now = performance.now();
  if (now - lastTouchEnd < 400) e.preventDefault();
  lastTouchEnd = now;
}, { passive: false });
addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
// the stimulation level, from Settings (on Play, and again after a pause in case it changed)
function applyStim() {
  const calm = stim();
  sound.init(calm); sound.setCalm(calm);
  train.topSpeed = calm.topSpeed;
  weather.calm = calm.weather;
  roads.steady = !calm.flashing;
  mash = calm.mash;
  applyFuel();
  renderer.domElement.style.filter = calm.saturation < 1 ? `saturate(${calm.saturation}) contrast(0.95)` : ''; // muted colours
}
// Escape pauses: the world stops, the sound goes quiet and the Play and Settings buttons come back
let paused = false;
function pause() {
  if (!started || paused) return;
  paused = true;
  held.clear();
  startEl.classList.remove('hidden');
  sound.ctx?.suspend?.();
  try { speechSynthesis.cancel(); } catch { /* no speech */ }
}
function start() {
  if (menu0.open) return;
  if (paused) {
    paused = false;
    applyStim();
    startEl.classList.add('hidden');
    sound.ctx?.resume?.();
    clock.getDelta(); // (no jump for the time spent paused)
    return;
  }
  if (started) return;
  started = true;
  applyStim();
  startEl.classList.add('hidden');
  // the shutters roll up ("Good morning!" once they're up: see depotAssist)
  const v = startDp?.visit;
  if (v?.sleep === 'waiting') { v.sleep = 'opening'; startDp.shutTarget = 0; }
  else { sound.say('All aboard!'); setTimeout(() => sound.horn(true), 1100); }
}
// added to the home screen, the game still opens with no connection (see sw.js)
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

let camMode = 0;
const CAM_MODES = 4;
// what each key (or touch button, which pretends to be a key) does when pressed
let mash = true; // bells for key-mashing and taps on the world (not at the calmer stimulation levels)
function press(key) {
  if (fuel.ending) { if (key === 'Enter') playAgain(); return; } // (the ride's over)
  if (!started || paused) { if (key === 'Enter' || key === ' ' || key === 'ArrowUp' || key === 'Escape') start(); return; } // on the start (or pause) screen
  if (key === 'Escape') { pause(); return; }
  switch (key) {
    case ' ': // the one action button: toot, and turn on the lights at any crossing coming up
      sound.horn();
      grandCrossings.hornHeard(train.loco.group.position, sound); // a ship nearby toots back
      for (const c of crossingsAhead()) if (c.dist > -70 && c.dist < 330) roads.activate(c.road);
      break;
    case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp':
      if (menu) { // choosing what to do at a depot
        if (key === 'ArrowUp') choose(menu.sel);
        else { menu.sel = (menu.sel + (key === 'ArrowLeft' ? -1 : 1) + menu.options.length) % menu.options.length; showMenuSel(); sound.click(); }
        break;
      }
      if (key === 'ArrowLeft') { train.choose('left'); sound.click(); }
      if (key === 'ArrowRight') { train.choose('right'); sound.click(); }
      break;
    case 'ArrowDown': break;
    case 'c': case 'C': camMode = (camMode + 1) % CAM_MODES; break;
    case 'm': case 'M': minimap.toggle(); break;
    case 'f': case 'F':
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
      break;
    default: if (key.length === 1 && mash) sound.ding(); // toddler key-mashing = bell
  }
}
addEventListener('keydown', (e) => {
  if ([' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault();
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  held.add(e.key);
  if (e.repeat) return;
  press(e.key);
});
// Touch buttons: held down for as long as a finger is on them (⬆ and ⬇ work like holding the key).
for (const el of document.querySelectorAll('[data-key]')) {
  const key = el.dataset.key;
  const fingers = new Set();
  const up = (e) => {
    fingers.delete(e.pointerId);
    if (!fingers.size) { held.delete(key); el.classList.remove('down'); }
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    fingers.add(e.pointerId);
    held.add(key);
    el.classList.add('down');
    press(key);
  });
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault()); // long press would open a menu
}
// tapping anywhere else on the world rings the bell, like mashing the letter keys
renderer.domElement.addEventListener('pointerdown', (e) => { if (started && mash && e.pointerType === 'touch') sound.ding(); });
addEventListener('contextmenu', (e) => { if (touch) e.preventDefault(); });
addEventListener('keyup', (e) => held.delete(e.key));
addEventListener('blur', () => held.clear());

// ---------- HUD ----------
const arrowsEl = document.getElementById('arrows');
const aL = document.getElementById('aL'), aR = document.getElementById('aR');
const hintEl = document.getElementById('hint');
const paxEl = document.getElementById('pax');
function renderPax() {
  paxEl.textContent = train.passengers.length ? '🚃 ' + train.passengers.join('') : '🚃 (empty)';
}
renderPax();
let hintText = '';
function setHint(text) {
  if (text !== hintText) { hintText = text; if (text) hintEl.textContent = text; }
  hintEl.style.opacity = text ? 1 : 0;
}

// ---------- stations ----------
let activeStop = null, announced = null;
const stopHooks = {
  changed: renderPax,
  pop: () => sound.pop(),
  done: () => {
    activeStop = null;
    sound.say('All aboard!');
    setTimeout(() => sound.horn(true), 1300);
  },
};

// Next unvisited station on our route, with the distance from the train's head to the platform middle.
function stationAhead() {
  for (const { edge, start } of train.routeAhead(350)) {
    const st = edge.station;
    if (!st || (st.served && !fuel.out)) continue; // (out of fuel, it stops at any station, to end the ride)
    const dist = start + (edge.stationAt ?? edge.length / 2);
    if (dist > -60 && dist < 350) return { st, dist };
  }
  return null;
}

// Once the driver slows down near a station, glide in and line the coaches up with the platform.
// Any tap of ⬇ while a station is ahead (or simply driving slowly near one) latches the assist.
const STOP_OFFSET = 38.5; // head of train sits this far past the platform middle
let assisting = null;
function stopAssist(next, throttle) {
  if (next && fuel.out && next.dist + STOP_OFFSET > -15) throttle = Math.min(throttle, 0); // out of fuel: it stops at the next station by itself
  if (!next || throttle > 0) { assisting = null; return throttle; }
  const remaining = next.dist + STOP_OFFSET;
  if (remaining < -15) { assisting = null; return throttle; } // went past it
  if (assisting !== next.st) {
    const slowNear = train.speed < 5 && !(train.speed < 0.05 && remaining > 50);
    if (throttle < 0 || slowNear || fuel.out) assisting = next.st; else return throttle;
  }
  train.speed = remaining > 0.3 ? Math.min(Math.max(train.speed, 2.5), Math.sqrt(2 * 3 * remaining)) : 0;
  return 0;
}

function updateStations(next, crossing) {
  const ahead = next?.st;
  if (ahead && ahead !== announced && train.speed > 0.5) { announced = ahead; sound.chime(); }

  // stopped next to a platform? let people on and off
  if (started && !activeStop && train.speed < 0.05) {
    for (const st of stations.list) {
      if (st.startStop(train, stopHooks)) { activeStop = st; sound.chime(); sound.say(`Welcome to ${st.name}!`); if (fuel.out) endRide(); break; }
    }
  }
  // (out of fuel at a station it's already been to: no one's getting on or off, but the ride ends here)
  if (started && fuel.out && !activeStop && train.speed < 0.05 && next?.st.served && Math.abs(next.dist + STOP_OFFSET) < 3) {
    sound.chime(); sound.say(`Welcome to ${next.st.name}!`); endRide();
  }

  // Only a few short hints, for grown-ups helping out: how to start, and the two things you can do.
  if (train.speed > 0.5) everMoved = true;
  if (!started || fuel.ending) setHint('');
  else if (fuel.out && !activeStop) setHint('⛽ Out of Fuel');
  else if (activeStop) setHint(`🚉 ${activeStop.name}`); // the station's name while people get on and off
  else if (drawNow && drawNow.dist > -3 && drawNow.dist < 300 && grandCrossings.drawClosed(drawNow.cr)) setHint('⛵🌉');
  else if (drawNow && drawNow.cr.draw.state === 'done' && train.speed < 0.05 && drawNow.dist > -3 && drawNow.dist < 5) setHint(touch ? 'Tap ⬆️ to go!' : 'Press ⬆️ to go!');
  else if (menu) setHint(''); // (the depot's choices are on screen)
  else if (yard?.dp.visit?.sleep && yard.dp.visit.sleep !== 'awake' && yard.dp.visit.sleep !== 'going') setHint('😴 💤');
  else if (yard?.dp.visit?.sleep === 'awake' && train.speed < 0.05) setHint(touch ? 'Tap ⬆️ to go!' : 'Press ⬆️ to go!');
  else if (!everMoved) setHint(touch ? 'Tap ⬆️ to go!' : 'Press ⬆️ to go!');
  else if (crossing && !crossing.road.active && crossing.dist > 0 && crossing.dist < 200 && (!ahead || crossing.dist < next.dist) && train.speed > 0.05) setHint(touch ? '🚗 Tap 📯' : '🚗 Press SPACE');
  else if (ahead && next.dist < 250 && train.speed > 0.05) setHint(touch ? '🚉 Tap ⬇️' : '🚉 Press ⬇️');
  else setHint('');
}
let everMoved = false;

// ---------- depots ----------
// Turn into a depot's yard and the train stops just inside it, where its track splits three ways; then
// you pick what to do there (⬅ ➡ to choose, ⬆ to go, or tap one), and that picks the way: through the
// train wash, through the paint shop (in one end, out of the other in new colours), or into the
// sleeping shed until morning. Each runs through its own bay of the depot building. The train drives
// itself the rest of the way through (⬇ still stops it).
const WASH_AT = 0.5;     // a train dirtier than this heads for the nearest depot's wash
const DEPOT_SPEED = 4;   // m/s through the wash and the depot house
const DEPOT_BRAKE = 2.5; // gentle braking down to it
const lastCar = train.cars[train.cars.length - 1];
const TRAIN_LEN = -(lastCar.center - lastCar.length / 2);
const OPTIONS = { wash: '🫧 Train Wash', paint: '🎨 Repaint Train', sleep: '😴 Sleep Until Morning' };
const menuEl = document.getElementById('depotMenu');
let menu = null; // { dp, options, sel } while the choice is on screen
let paintNo = 0;  // which paint scheme the train's wearing (depot.js PAINTS)

function openMenu(dp) {
  if (fuel.out) return endRide(); // (no fuel left: the ride ends here)
  if (menu) return;
  const options = ['wash', 'paint', 'sleep'];
  menu = { dp, options, sel: 0 };
  menuEl.replaceChildren(...options.map((o, i) => {
    const b = document.createElement('button');
    b.textContent = OPTIONS[o];
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); start(); choose(i); });
    return b;
  }));
  menuEl.classList.add('on');
  showMenuSel();
  sound.chime();
}
function showMenuSel() { [...menuEl.children].forEach((b, i) => b.classList.toggle('sel', i === menu.sel)); }
function closeMenu() { menu = null; menuEl.classList.remove('on'); }
function choose(i) {
  if (!menu) return;
  const dp = menu.dp, choice = menu.options[i];
  dp.visit = { choice, painted: new Set() };
  dp.fan.pick = dp.roads[choice]; // (which way the train goes at the split)
  if (choice === 'paint') {
    paintNo = (paintNo + 1 + Math.floor(Math.random() * (PAINTS.length - 1))) % PAINTS.length; // (never the same again)
    dp.visit.scheme = PAINTS[paintNo];
  }
  if (choice === 'sleep') dp.visit.sleep = 'going';
  closeMenu();
  sound.ding();
}

// Once we've turned into a depot (the train's on its approach or one of its roads): how far the
// train's head is from the place to stop and choose, the wash and the depot building, and how far
// until the tail's out of them. (Measured along the yard, which the roads run nearly straight along.)
function yardAhead() {
  const dp = train.edge.yard;
  if (!dp) return null;
  const p = train.loco.group.position, head = dp.local(p.x, p.z).u + train.loco.length / 2, sp = dp.spots;
  return { dp, toMenu: sp.menu - head, toWash: sp.wash[0] - head, washLeft: sp.wash[1] + TRAIN_LEN - head,
    toHouse: sp.house[0] - head, houseLeft: sp.house[1] + TRAIN_LEN - head, toSleep: sp.sleep - head };
}

// Roll gently up to `to` and through at a walking pace until the tail's out (`left` metres more).
function creep(to, left, throttle, stopAt = Infinity) {
  if (left < 0) return throttle;
  let limit = Math.sqrt(DEPOT_SPEED ** 2 + 2 * DEPOT_BRAKE * Math.max(0, to - 5));
  limit = Math.min(limit, Math.sqrt(2 * DEPOT_BRAKE * Math.max(0, stopAt - 0.2)));
  train.speed = Math.min(train.speed, limit);
  if (throttle < 0) return throttle;
  return train.speed < Math.min(limit, 9) - 0.05 ? 1 : 0;
}

function depotAssist(y, throttle, dt) {
  if (!y) { if (menu) closeMenu(); return throttle; }
  const dp = y.dp, v = dp.visit;
  // out of fuel, the ride ends at any depot, even one it's been to: it stops where the menu would be;
  // or, in the middle of a visit, once that's done
  if (fuel.out && v && y.toMenu <= -3) {
    if (v.choice === 'wash' ? y.washLeft < 0 : v.choice === 'paint' ? y.houseLeft < 0 : v.sleep === 'awake') endRide();
  } else if (fuel.out || !v) {
    if (y.toMenu < -3) return throttle; // (somehow past it already)
    train.speed = Math.min(train.speed, Math.sqrt(2 * 4 * Math.max(0, y.toMenu - 0.2)));
    if (train.speed < 0.05 && y.toMenu < 3) openMenu(dp);
    return Math.min(throttle, 0);
  }
  if (v.choice === 'wash') return creep(y.toWash, y.washLeft, throttle);
  if (v.choice === 'paint') return creep(y.toHouse, y.houseLeft, throttle);
  // sleep: into the depot house and stop; the shutters come down, and time flies until morning
  if (v.sleep === 'going') {
    const t = creep(y.toSleep - 30, Infinity, throttle, y.toSleep); // (no need to dawdle: it's going to bed)
    if (train.speed < 0.05 && y.toSleep < 1) { v.sleep = 'closing'; dp.shutTarget = 1; sound.say('Good night!'); }
    return t;
  }
  if (v.sleep === 'closing' && dp.shut >= 1) {
    // sleep until 7 in the morning, whatever the time now: the hours fly by in about 8 seconds
    v.sleep = 'sleeping';
    v.hours = (7 - dayNight.hour + 24) % 24 || 24;
    v.rate = Math.max(1, v.hours / 8);
  }
  if (v.sleep === 'sleeping') {
    const h = Math.min(v.hours, v.rate * dt);
    dayNight.hour = (dayNight.hour + h) % 24; v.hours -= h;
    if (v.hours <= 0) { v.sleep = 'opening'; dp.shutTarget = 0; }
  }
  if (v.sleep === 'opening' && dp.shut <= 0) { v.sleep = 'awake'; sound.say('Good morning!'); setTimeout(() => sound.horn(true), 1200); }
  if (v.sleep !== 'awake') { train.speed = 0; return 0; }
  return throttle;
}

// Watch from somewhere good: over the yard while choosing, by the wash, by the depot house's far
// door as the newly painted train comes out, or the whole house while the train sleeps.
function depotView(pos, look) {
  if (!yard) return false;
  const { dp } = yard, v = dp.visit;
  if (menu) { dp.menuView(pos, look); return true; }
  if (v?.choice === 'wash' && yard.toWash < 70 && yard.washLeft > 0) { dp.washView(pos, look, dp.spots.wash[0] - yard.toWash); return true; }
  if (v?.choice === 'paint' && yard.toHouse < 30 && yard.houseLeft > 0) { dp.houseView(pos, look); return true; }
  // (and after waking up, until the engine's well out of the shed: the usual camera behind it would be up in the roof)
  if (v?.choice === 'sleep' && yard.toHouse < 30 && (v.sleep !== 'awake' || dp.spots.house[1] + 24 - (dp.spots.house[0] - yard.toHouse) > 0)) { dp.sleepView(pos, look); return true; }
  return false;
}

// ---------- drawbridges ----------
// The drawbridge on our route ahead (if any), with how far the head of the train is from the place
// to wait for it (in front of its signal).
function drawbridgeAhead() {
  for (const { edge, start } of train.routeAhead(600)) {
    const cr = edge.crossing;
    if (cr?.draw && cr.leaves) return { cr, dist: start + edge.length / 2 + cr.draw.stop, side: edge === cr.edge ? 1 : -1 };
  }
  return null;
}
// While it's up (or about to go up), brake gently to a stop at the signal.
function drawAssist(db, throttle) {
  if (!db || db.dist < -3 || !grandCrossings.drawClosed(db.cr)) return throttle;
  const limit = Math.sqrt(2 * 2.5 * Math.max(0, db.dist - 0.3));
  if (train.speed < limit - 0.3) return throttle;
  train.speed = Math.min(train.speed, limit);
  return Math.min(throttle, 0);
}
let drawNow = null;
// Watch the show from out over the river, from when the train's nearly stopped until it's done.
const drawCamOn = () => drawNow && drawNow.dist > -3 && grandCrossings.drawClosed(drawNow.cr) && (drawNow.dist < 140 || drawNow.cr.draw.state !== 'waiting');

// ---------- level crossings ----------
// Crossings on our route ahead, with the distance from the train's head to each.
function crossingsAhead() {
  const out = [];
  for (const { edge, start } of train.routeAhead(400)) {
    // (planned track: a road belongs to one of the twin edges, the same rails each way)
    const on = [...(edge.roads ?? []).map((road) => [road, road.d]), ...(edge.twin?.roads ?? []).map((road) => [road, edge.length - road.d])];
    for (const [road, d] of on) {
      const dist = start + d;
      if (dist > -70 && dist < 400) out.push({ road, dist });
    }
  }
  return out.sort((a, b) => a.dist - b.dist);
}

let bellTimer = 0;
function updateCrossings(dt, ahead) {
  const aheadSet = new Set(ahead.filter((c) => c.dist > -2).map((c) => c.road));
  const sfx = (name) => sound[name]();
  const bellDist = roads.update(dt, train, aheadSet, sfx);
  if (bellDist < 300 && (bellTimer -= dt) <= 0) { bellTimer = 0.42; sound.bell(1 - bellDist / 300); }
}

// ---------- camera ----------
// Is the track at offset o metres from the train's head (negative = behind) inside a tunnel?
function tunnelAt(o) {
  let d = train.d + o, e = train.edge;
  while (d > e.length) { d -= e.length; e = train.nextEdge(e); }
  for (let i = train.history.length - 1; d < 0 && i >= 0; i--) { e = train.history[i]; d += e.length; }
  return spanAt(e, Math.max(0, d))?.type === 'tunnel';
}
// Ride up front from just before the portal until the engine is well clear of the exit,
// so the chase camera never ends up buried in the mountain.
const inTunnelZone = () => [30, 15, 0, -15, -30, -45].some(tunnelAt);
let tunnelBlend = 0;
const frontPos = new THREE.Vector3(), frontLook = new THREE.Vector3();

// Grand bridges: while the engine is on one, the camera swoops off to a cinematic view of the whole
// bridge with the train going over it, and swoops back once the engine reaches the far end. Each
// bridge gets one of two shots: low down off to the side (out on the river, or above the highway),
// slowly panning to follow the train, or high up alongside the train like a helicopter.
let bridgeBlend = 0, bridgeCr = null, drawBlend = 0, drawCr = null;
const shotPos = new THREE.Vector3(), shotLook = new THREE.Vector3();
// The grand bridge the engine is on, from a little way onto it until the end of it.
function grandBridgeNow() {
  for (const cr of grandCrossings.list) {
    if (!cr.edge || !cr.span || (cr.edge !== train.edge && cr.edge.twin !== train.edge)) continue; // (planned track: either way over it)
    const mid = cr.edge.length / 2, z = bridgeZ(cr);
    if (z > cr.span.a - mid + 15 && z < cr.span.b - mid - 4) return cr;
  }
  return null;
}
// how far the engine is along the bridge from its middle (m)
function bridgeZ(cr) {
  const p = train.loco.group.position;
  return (p.x - cr.c.x) * cr.t.x + (p.z - cr.c.z) * cr.t.z;
}
function bridgeShot(cr, fwdDir) {
  const z = bridgeZ(cr), side = cr.seed % 2 ? 1 : -1, high = (cr.seed >> 1) % 2 === 1;
  if (high) cr.at(side * 55, z - 30, cr.c.y + 24, shotPos);
  else cr.at(side * (cr.river ? 100 : 72), z * 0.45, cr.c.y + (cr.river ? -15 : -10), shotPos);
  shotPos.y = Math.max(shotPos.y, terrain.heightAt(shotPos.x, shotPos.z) + 3, WATER_Y + 2.5);
  shotLook.copy(train.loco.group.position).addScaledVector(fwdDir, high ? 14 : 6);
  shotLook.y += 2;
}

const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
const desired = new THREE.Vector3(), look = new THREE.Vector3();
let orbit = 0;

function updateCamera(dt, snap) {
  const loco = train.loco.group;
  const p = loco.position;
  fwd.set(0, 0, 1).applyQuaternion(loco.quaternion); fwd.y = 0; fwd.normalize();
  right.crossVectors(fwd, up);
  let k = 1 - Math.exp(-dt * 3);
  switch (camMode) {
    case 0: // chase, from above and to the side
      desired.copy(p).addScaledVector(fwd, -14).addScaledVector(right, 10).add({ x: 0, y: 11, z: 0 });
      look.copy(p).addScaledVector(fwd, 9).add({ x: 0, y: 1.5, z: 0 });
      break;
    case 1: // slow orbit
      orbit += dt * 0.25;
      desired.copy(p).addScaledVector(fwd, Math.cos(orbit) * 22).addScaledVector(right, Math.sin(orbit) * 22).add({ x: 0, y: 6, z: 0 });
      look.copy(p).add({ x: 0, y: 2, z: 0 });
      break;
    case 2: // cab
      loco.localToWorld(desired.set(0.7, 4.0, -2.2));
      loco.localToWorld(look.set(0.7, 3.4, 30));
      k = 1;
      break;
    case 3: // high
      desired.copy(p).addScaledVector(fwd, -45).add({ x: 0, y: 40, z: 0 });
      look.copy(p);
      break;
  }
  // Tunnels: fade to a camera fixed just above the front of the engine, looking down the tunnel.
  // It's attached rigidly (no lag) so it can't drift into the tunnel walls or behind the chimney.
  const tunnelCam = camMode !== 2 && inTunnelZone();
  tunnelBlend = THREE.MathUtils.clamp(tunnelBlend + (tunnelCam ? dt * 2 : -dt * 1.5), 0, 1);
  if (tunnelBlend > 0) {
    const b = THREE.MathUtils.smoothstep(tunnelBlend, 0, 1);
    desired.lerp(loco.localToWorld(frontPos.set(0, 4.9, 6.4)), b);
    look.lerp(loco.localToWorld(frontLook.set(0, 3.2, 40)), b);
    k = THREE.MathUtils.lerp(k, 1, b);
  }
  const onDraw = camMode !== 2 && !tunnelCam && drawCamOn();
  const onBridge = camMode !== 2 && !tunnelCam && !activeStop && !onDraw ? grandBridgeNow() : null;
  if (onBridge) bridgeCr = onBridge;
  bridgeBlend = THREE.MathUtils.clamp(bridgeBlend + (onBridge ? dt * 0.7 : -dt * 0.7), 0, 1);
  if (bridgeBlend > 0 && bridgeCr && grandCrossings.list.has(bridgeCr)) {
    const b = THREE.MathUtils.smoothstep(bridgeBlend, 0, 1);
    bridgeShot(bridgeCr, fwd);
    desired.lerp(shotPos, b);
    look.lerp(shotLook, b);
  } else if (bridgeBlend === 0) bridgeCr = null;
  // a drawbridge lifting: pull right back for the whole scene
  if (onDraw) drawCr = drawNow.cr;
  drawBlend = THREE.MathUtils.clamp(drawBlend + (onDraw ? dt * 0.5 : -dt * 0.6), 0, 1);
  if (drawBlend > 0 && drawCr && grandCrossings.list.has(drawCr)) {
    const b = THREE.MathUtils.smoothstep(drawBlend, 0, 1);
    grandCrossings.drawShot(drawCr, camera.aspect, shotPos, shotLook);
    desired.lerp(shotPos, b);
    look.lerp(shotLook, b);
  } else if (drawBlend === 0) drawCr = null;
  if (activeStop && camMode !== 2) { // watch the people getting on and off
    const st = activeStop;
    desired.copy(st.platform).addScaledVector(st.s, 13).addScaledVector(st.t, -26).add({ x: 0, y: 6, z: 0 });
    look.copy(st.trackPos).add({ x: 0, y: 1.5, z: 0 });
    k = 1 - Math.exp(-dt * 1.5);
  }
  if (camMode !== 2 && depotView(desired, look)) { // watch what's going on at the depot
    k = 1 - Math.exp(-dt * 1.2);
  }
  if (snap) k = 1;
  camPos.lerp(desired, k);
  camLook.lerp(look, k);
  if (camMode !== 2 && !tunnelCam) camPos.y = Math.max(camPos.y, terrain.heightAt(camPos.x, camPos.z) + 2);
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

// ---------- fuel ----------
// With Fuel on in Settings, a gauge runs down over the fuel limit's minutes of play. Once it's empty
// the train carries on at full speed to the next station or depot, stops there by itself, and the ride ends.
const fuelEl = document.getElementById('fuel'), fuelFill = fuelEl.querySelector('.fill');
const thanksEl = document.getElementById('thanks');
// ▶ Play Again on the end screen: a new ride, as if the game had just been opened (after the PIN, if
// there is one, so it's the grown-ups who decide)
const againEl = document.getElementById('again');
const playAgain = () => { if (thanksEl.classList.contains('on') && !menu0.open) menu0.askPin('Enter the PIN to play again', () => location.reload()); };
againEl.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); playAgain(); });
againEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); playAgain(); } });
const fuel = { used: 0, out: false, ending: false, on: false };
// (on Play and after a pause: a full tank whenever Fuel's just been turned on)
function applyFuel() {
  if (settings.fuel && !fuel.on) { fuel.used = 0; fuel.out = false; }
  fuel.on = settings.fuel;
  if (!fuel.on) fuel.out = false;
  fuelEl.classList.toggle('on', fuel.on);
}
function updateFuel(dt) {
  if (!fuel.on || !started || fuel.ending) return;
  fuel.used += dt;
  const left = Math.max(0, 1 - fuel.used / (settings.fuelMinutes * 60));
  fuelFill.style.width = `${left * 100}%`;
  fuelEl.classList.toggle('low', left > 0 && left < 0.25);
  fuelEl.classList.toggle('empty', left <= 0);
  if (left <= 0) fuel.out = true;
  if (fuel.out && (activeStop || menu)) endRide(); // (already at a station or a depot)
}
// The end: a moment to hear the welcome, then a fade to "Thanks for playing!" and everything stops.
function endRide() {
  if (fuel.ending) return;
  fuel.ending = true;
  closeMenu(); held.clear();
  setTimeout(() => {
    thanksEl.classList.add('on');
    const ctx = sound.ctx;
    if (ctx) sound.master.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
    setTimeout(() => { ended = true; sound.ctx?.suspend?.(); }, 2600);
  }, 2500);
}
let ended = false;

// ---------- loop ----------
const clock = new THREE.Clock();
let time = 0, chuffAcc = 0, chuffBeat = 0, pruneTimer = 0, yard = null;
updateCamera(0, true);
// (the shaders, before the first frame: then the loading screen fades away to show the world)
loading.phase(0.95, 1, 'Warming up the engine…');
await loading.frame();
try { await renderer.compileAsync(scene, camera); } catch { /* compiled on the first frame instead */ }
let shown = false;

renderer.setAnimationLoop(() => {
  fitView();
  if (paused || ended) { clock.getDelta(); if (redraw) { redraw = false; renderer.render(scene, camera); } return; } // (the canvas keeps the last frame)
  const dt = Math.min(clock.getDelta(), 0.05);
  time += dt;
  updateFuel(dt);
  const next = stationAhead();
  let throttle = !started ? 0 : held.has('ArrowUp') ? 1 : held.has('ArrowDown') ? -1 : 0;
  throttle = stopAssist(next, throttle);
  yard = yardAhead();
  throttle = depotAssist(yard, throttle, dt);
  drawNow = drawbridgeAhead();
  if (drawNow) grandCrossings.trainAt(drawNow.cr, drawNow.dist, train.speed, drawNow.side);
  throttle = drawAssist(drawNow, throttle);
  train.update(dt, throttle);
  net.dirt = train.dirt.amount;
  net.expand(train.edge, train.d);
  if ((pruneTimer += dt) > 1) { pruneTimer = 0; net.prune(train, train.loco.group.position); }
  terrain.update(train.loco.group.position, 1);
  {
    // the far-off land, sunk out of sight where the detailed tiles are (less a margin, as the newest are still being built)
    const p = train.loco.group.position, cx = Math.floor(p.x / CHUNK), cz = Math.floor(p.z / CHUNK), m = 60;
    farLand.update(p, [(cx - CHUNK_R) * CHUNK + m, (cz - CHUNK_R) * CHUNK + m, (cx + CHUNK_R + 1) * CHUNK - m, (cz + CHUNK_R + 1) * CHUNK - m]);
  }
  stations.update(dt, train, dayNight.lights);
  quarries.update(dt, train, sound);
  depots.update(dt, train.loco.group.position, train, dayNight.lights);
  grandCrossings.update(dt, train.loco.group.position, sound);
  const crossings = crossingsAhead();
  updateCrossings(dt, crossings);
  updateStations(next, crossings.find((c) => c.dist > 0));

  if (train.speed > 0.3) {
    // 4 chuffs per driver wheel turn, but no more than 8 a second so it never turns into a buzz
    chuffAcc += dt * Math.min(train.speed / (2 * Math.PI * 0.8 / 4), 8);
    if (chuffAcc >= 1) { chuffAcc %= 1; sound.chuff(Math.min(1, train.speed / 20), chuffBeat++, Math.min(1, Math.max(0, train.grade) * 10)); }
  }

  // a dirty train heads for the wash: at each junction it goes the way to the nearest depot (unless you
  // pick), and that arrow has bubbles on it (worked out once per junction, as the train nears it)
  // and a train out of fuel heads for the nearest station or depot, where the ride ends (whichever way
  // you pick), with a fuel pump on that arrow
  train.wantsEnd = fuel.out && !fuel.ending && !yard;
  train.wantsWash = train.dirt.amount > WASH_AT && !yard && !train.wantsEnd;
  let jn = train.upcomingJunction();
  if (jn && train.wantsEnd && jn.node.endWay === undefined && net.endWay) { jn.node.endWay = net.endWay(jn.node); jn = train.upcomingJunction(); }
  if (jn && train.wantsWash && jn.node.washWay === undefined && net.washWay) { jn.node.washWay = net.washWay(jn.node); jn = train.upcomingJunction(); }
  const side = train.resolvedSide(jn?.node), washSide = train.wantsWash ? jn?.node.washWay : null, endSide = train.wantsEnd ? jn?.node.endWay : null;
  aL.classList.toggle('wash', washSide === 'left');
  aR.classList.toggle('wash', washSide === 'right');
  aL.classList.toggle('fuelOut', endSide === 'left');
  aR.classList.toggle('fuelOut', endSide === 'right');
  net.updateSigns(jn?.node, side, time);
  arrowsEl.style.opacity = jn && jn.dist < 260 ? 1 : 0.3;
  aL.classList.toggle('on', side === 'left');
  aR.classList.toggle('on', side === 'right');

  updateCamera(dt);
  minimap.update();
  world.update(dt, camera);
  dayNight.update(dt, camera, weather.overcast ?? 0, tunnelBlend);
  { // the engine's lamps go off while it's asleep in a depot
    const v = yard?.dp.visit, asleep = !!v?.sleep && v.sleep !== 'going' && v.sleep !== 'awake', L = train.loco.lamps;
    L.glow.visible = L.beam.visible = !asleep;
    if (asleep) L.spot.intensity = 0;
  }
  train.steamShade = 1 - 0.6 * dayNight.night;
  weather.update(dt, train.loco.group.position, camera, tunnelBlend, dayNight);
  train.dirt.update(dt, train.ds, (weather.s?.rain ?? 0) * (1 - tunnelBlend), weather.bw?.w, depots.washPoints(train.loco.group.position));
  weather.extraWater = train.dirt.washing ? 1 : 0; // the splashing of the wash (played with the rain sound)
  if (train.dirt.washDone) sound.ding();
  for (const dp of depots.list) if (dp.justPainted) { dp.justPainted = false; sound.squish(); }
  const lp = train.loco.group.position;
  sun.position.copy(lp).addScaledVector(dayNight.sunDir, dayNight.sunHeight >= 0 ? 250 : -250); // sun or moon
  sun.target.position.copy(lp);
  window.game.debugCamera?.(camera); // console hook for looking around while testing
  renderer.render(scene, camera);
  if (!shown) { shown = true; loading.done(); }
});
