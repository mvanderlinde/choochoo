import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { carvers, naturalHeight, smooth, mix, WATER_Y, mulberry32, biomeWeights, snowiness } from './heights.js';
import { rightOf, sweep } from './structures.js';
import { buildGrandBridge, designReach, RIVER_STYLES, HIGHWAY_STYLES, STYLES } from './grandbridges.js';
import { makeShip, makeTallShip } from './ships.js';
import { TYPES } from './roads.js';
import { nightGlow } from './daynight.js';
import { highwayTexture, textTexture, wakeTexture } from './textures.js';

// Grand crossings: now and then the line climbs up onto a big famous-looking bridge (grandbridges.js)
// high over a wide river with big ships sailing along it, or over a busy six-lane highway. The river
// or highway is a long straight corridor across the line, carved into the land (through
// heights.js's carvers, so everything that looks at the land sees it); other track and roads keep
// out of it. A crossing is planned when its track edge is generated (tracks.js asks planCrossing),
// and lasts until the train is well away from it.

const V3 = THREE.Vector3;
const clamp = THREE.MathUtils.clamp;
const RIVER = { W: 52, S: 60, bed: WATER_Y - 5, min: 320 };   // water ~150 m wide, banks blending over 60 m
const HIGHWAY = { W: 17, S: 30, min: 450 };                    // flat bed 34 m wide, cut or bank beside it
const HW_HALF = 14.4;           // half the highway's width (three 3.6 m lanes each way, median, shoulders)
const MAX_LEN = 1500;           // how far the corridor reaches either side of the line (at most)
const SHIP_LANE = 12;           // ships keep this far to the right of the middle of the river
// Drawbridges (the river version of the 'towers' bridge): the first time the train comes up to one,
// it stops at a red signal, the bridge lifts, a tall sailing ship goes through, and it comes down.
const DRAW = { Zl: 38, stop: -70, lift: THREE.MathUtils.degToRad(78), time: 8, trigger: 450 };
const TRAFFIC_REACH = 620;      // highway traffic is simulated this far either side of the bridge
const LANE_SPEED = [24, 20, 16]; // m/s, inside lane to outside lane
const DESTINATIONS = ['Teddy Town', 'Choo Choo City', 'Lollipop Lane', 'Seaside', 'Puddle Park', 'Big Hill', 'Moon Base',
  'Rainbow Road', 'Sleepy Hollow', 'Jellybean Junction', 'Toy Town', 'Sandcastle Bay'];

let MATS = null;
function mats() {
  if (MATS) return MATS;
  MATS = {
    ship: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }),
    windows: nightGlow(new THREE.MeshStandardMaterial({ color: 0x2e4560, emissive: 0xffd890, roughness: 0.3 }), 'emissiveIntensity', 2.2),
    wake: new THREE.MeshBasicMaterial({ map: wakeTexture(), transparent: true, depthWrite: false, opacity: 0.8 }),
    road: new THREE.MeshStandardMaterial({ map: highwayTexture(), roughness: 0.9 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xc4c1b8, roughness: 0.95 }),
    pole: new THREE.MeshStandardMaterial({ color: 0x8a9096, metalness: 0.4, roughness: 0.5 }),
    lamp: nightGlow(new THREE.MeshStandardMaterial({ color: 0xfff1c8, emissive: 0xffdc8a }), 'emissiveIntensity', 4),
    navRed: nightGlow(new THREE.MeshBasicMaterial({ color: 0xff2a1a }), 'opacity', 1),
    navGreen: nightGlow(new THREE.MeshBasicMaterial({ color: 0x2aff5a }), 'opacity', 1),
  };
  MATS.navRed.transparent = MATS.navGreen.transparent = true;
  return MATS;
}

class Crossing {
  constructor(kind, c, t, opts) {
    this.kind = kind; this.river = kind === 'river';
    this.c = c; this.t = t; this.a = rightOf(t); // a: along the river / highway; t: along the track
    Object.assign(this, opts); // L1, L2 (reach either way along a), W, S, style, colours, profile...
    const R = Math.max(this.L1, this.L2) + this.W + this.S;
    this.minX = c.x - R; this.maxX = c.x + R; this.minZ = c.z - R; this.maxZ = c.z + R;
    this.objects = [];
    this.ships = [];
    this.vehicles = [];
    this.lanes = [];
  }

  // (s along the corridor, w across it)
  local(x, z) {
    const dx = x - this.c.x, dz = z - this.c.z;
    return { s: dx * this.a.x + dz * this.a.z, w: dx * this.t.x + dz * this.t.z };
  }
  at(s, w, y, out = new V3()) {
    return out.set(this.c.x + this.a.x * s + this.t.x * w, y, this.c.z + this.a.z * s + this.t.z * w);
  }
  // distance from the corridor's middle line (rounded at its ends)
  dist(x, z) {
    const { s, w } = this.local(x, z);
    return Math.hypot(w, s - clamp(s, -this.L1, this.L2));
  }
  profAt(s) { // the highway's road height at s
    const f = clamp((s + this.L1) / 8, 0, this.prof.length - 1), i = Math.min(Math.floor(f), this.prof.length - 2);
    return mix(this.prof[i], this.prof[i + 1], f - i);
  }

  carve(x, z, h) {
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return h;
    const { s, w } = this.local(x, z), sc = clamp(s, -this.L1, this.L2), d = Math.hypot(w, s - sc);
    if (d >= this.W + this.S) return h;
    const k = smooth(this.W, this.W + this.S, d);
    if (this.river) return Math.min(h, mix(RIVER.bed, h, k * k * (1.6 - 0.6 * k)));
    return mix(this.profAt(sc) - 0.12, h, k);
  }
}

export class CrossingManager {
  constructor(scene, net, stations, depots, roads) {
    this.scene = scene; this.net = net; this.stations = stations; this.depots = depots; this.roads = roads;
    this.terrain = null; // set by main
    this.list = new Set();
    this.last = null;
    this.force = null; // ?bridge=arch etc: every grand bridge is that design (for trying them out)
    this._v = new V3(); this._w = new V3();
  }

  // ---------- planning (called by the track generator) ----------
  plan(c, t, rand) {
    const bw = biomeWeights(c.x, c.z), a = rightOf(t);
    // frozen lakes mean frozen rivers in the snow, so it's a highway there
    let kind = snowiness(bw) > 0.08 ? 'highway' : rand() < 0.62 ? 'river' : 'highway';
    if (this.force && !HIGHWAY_STYLES.includes(this.force)) kind = snowiness(bw) > 0.08 ? null : 'river';
    if (!kind) return null;
    let K = kind === 'river' ? RIVER : HIGHWAY;
    let ext = [-1, 1].map((sg) => this.scan(c, a, sg, K, kind));
    if (kind === 'river' && ext.some((L) => L < K.min) && snowiness(bw) <= 0.08 && !this.force) { // no room for a river: try a highway
      kind = 'highway'; K = HIGHWAY;
      ext = [-1, 1].map((sg) => this.scan(c, a, sg, K, kind));
    }
    if (ext.some((L) => L < K.min)) return null;
    const river = kind === 'river';
    const styles = this.force ? [this.force] : (river ? RIVER_STYLES : HIGHWAY_STYLES).filter((s) => s !== this.last);
    const style = styles[Math.floor(rand() * styles.length)];
    this.last = style;
    const opts = {
      L1: ext[0], L2: ext[1], W: K.W, S: K.S, style,
      color: style === 'suspension' ? ['orange', 'orange', 'red', 'blue'][Math.floor(rand() * 4)] : style === 'viaduct' ? (rand() < 0.6 ? 'stone' : 'brick') : null,
      approach: style === 'towers' || style === 'arch' ? 'granite' : rand() < 0.3 ? 'brick' : 'stone',
      need: designReach(style, river),
      draw: river && style === 'towers' ? { Zl: DRAW.Zl, stop: DRAW.stop, state: 'down', angle: 0, t: 0 } : null,
      seed: Math.floor(rand() * 1e9),
    };
    if (!river) opts.prof = this.highwayProfile(c, a, opts.L1, opts.L2);
    const cr = new Crossing(kind, c, t, opts);
    cr.gy = (river ? WATER_Y : cr.profAt(0)) - c.y;
    carvers.add(cr);
    this.list.add(cr);
    return cr;
  }

  // A grand bridge's river or highway from the planned railway (plan.js: where it is, which way the
  // line crosses it, how far it reaches either side, and the bridge's height), for the line `key`. The
  // design is picked from the line, so it's the same whenever the line's built again; if its river or
  // highway is still there from last time, it's that one.
  place(g, key) {
    for (const cr of this.list) if (cr.key === key) { cr.released = false; return cr; }
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
    const rand = mulberry32((h ^ 0x5bd1e995) >>> 0), river = g.kind === 'river';
    const styles = this.force && (river || HIGHWAY_STYLES.includes(this.force)) ? [this.force] : river ? RIVER_STYLES : HIGHWAY_STYLES;
    const style = styles[Math.floor(rand() * styles.length)];
    const K = river ? RIVER : HIGHWAY, c = new V3(g.x, g.y, g.z), t = new V3(g.t[0], 0, g.t[1]);
    const opts = {
      L1: Math.min(g.L1, MAX_LEN), L2: Math.min(g.L2, MAX_LEN), W: g.W ?? K.W, S: g.S ?? K.S, style, key,
      color: style === 'suspension' ? ['orange', 'orange', 'red', 'blue'][Math.floor(rand() * 4)] : style === 'viaduct' ? (rand() < 0.6 ? 'stone' : 'brick') : null,
      approach: style === 'towers' || style === 'arch' ? 'granite' : rand() < 0.3 ? 'brick' : 'stone',
      need: designReach(style, river),
      draw: river && style === 'towers' ? { Zl: DRAW.Zl, stop: DRAW.stop, state: 'down', angle: 0, t: 0 } : null,
      seed: Math.floor(rand() * 1e9),
    };
    const a = rightOf(t);
    if (!river) opts.prof = this.highwayProfile(c, a, opts.L1, opts.L2);
    const cr = new Crossing(g.kind, c, t, opts);
    cr.gy = (river ? WATER_Y : cr.profAt(0)) - c.y;
    carvers.add(cr);
    this.list.add(cr);
    if (this.terrain) this.markDirty(cr);
    return cr;
  }

  // How far the corridor can reach from c in direction sg*a before it would run into other track,
  // a town, a depot, a road or another crossing (or, for a highway, a lake).
  scan(c, a, sg, K, kind) {
    const pad = K.W + K.S + 25, STEP = 15;
    for (let s = 0; s <= MAX_LEN; s += STEP) {
      const x = c.x + a.x * s * sg, z = c.z + a.z * s * sg;
      let hit = !!this.net.nearest(x, z, pad) || !!this.depots.near(x, z, pad) || this.roads.near(x, z, pad);
      for (const st of this.stations.list) if (!hit && Math.hypot(x - st.trackPos.x, z - st.trackPos.z) < st.townR + pad) hit = true;
      for (const o of this.list) if (!hit && o.dist(x, z) < pad + o.W + o.S) hit = true;
      if (!hit && kind === 'highway' && naturalHeight(x, z) < WATER_Y + 1.5) hit = true;
      if (!hit && (biomeWeights(x, z).w.mountain ?? 0) > 0.5) hit = true;
      if (hit) return s - STEP - 20;
    }
    return MAX_LEN;
  }

  // The highway's height along its length: level under the bridge (deep enough to give the bridge
  // its height), then easing towards the lie of the land at no more than about 4%.
  highwayProfile(c, a, L1, L2) {
    const y0 = Math.max(c.y - 17, WATER_Y + 2), n = Math.ceil((L1 + L2) / 8), prof = new Array(n + 1);
    const i0 = Math.round(L1 / 8);
    const nat = (i) => naturalHeight(c.x + a.x * (-L1 + i * 8), c.z + a.z * (-L1 + i * 8));
    prof[i0] = y0;
    for (const dir of [-1, 1]) {
      let prev = y0;
      for (let i = i0 + dir; i >= 0 && i <= n; i += dir) {
        const s = Math.abs(i - i0) * 8;
        const h = s < 70 ? y0 : clamp(nat(i), prev - 0.35, prev + 0.35);
        prof[i] = prev = Math.max(h, WATER_Y + 1.5);
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      const src = prof.slice();
      for (let i = 1; i < n; i++) if (Math.abs(i - i0) * 8 > 70) prof[i] = (src[i - 1] + 2 * src[i] + src[i + 1]) / 4;
    }
    return prof;
  }

  // ---------- queries ----------
  // new track keeps well out of the rivers and highways
  blocks(x, z) { for (const c of this.list) if (c.dist(x, z) < c.W + c.S + 20) return true; return false; }
  near(x, z, pad) { for (const c of this.list) if (c.dist(x, z) < c.W + pad) return c; return null; }
  // no plants in the water or on the highway, and no little sailing boats in the way of the ships
  noPlants(x, z, boat) {
    for (const c of this.list) {
      const d = c.dist(x, z);
      if (d < c.W + (c.river ? 24 : 3) || (boat && c.river && d < c.W + c.S + 40)) return true;
    }
    return false;
  }

  // ---------- building ----------
  build(e) {
    const cr = e.crossing;
    cr.edge = e;
    const rand = mulberry32(cr.seed);
    const bridge = buildGrandBridge(e, cr.span, { river: cr.river, gy: cr.gy, style: cr.style, color: cr.color, approach: cr.approach, draw: cr.draw }, naturalHeight);
    this.add(cr, bridge);
    if (cr.draw) { cr.leaves = bridge.userData.leaves; cr.signals = bridge.userData.signals; this.setDraw(cr, 0); }
    if (cr.river) this.launchShips(cr, rand);
    else this.buildHighway(cr, rand);
    this.markDirty(cr);
  }

  add(cr, o) { this.scene.add(o); cr.objects.push(o); }

  markDirty(cr) {
    if (!this.terrain) return;
    const r = cr.W + cr.S + 25;
    for (let s = -cr.L1 - r; s <= cr.L2 + r; s += 60) {
      const p = cr.at(s, 0, 0, this._v);
      this.terrain.markDirtyArea(p.x, p.z, r);
    }
  }

  // The track edge has gone (pruned behind the train, or taken away far ahead). The river or highway
  // stays while the train is still near enough to see it, and goes once it's well away.
  release(cr, trainPos) {
    cr.edge = null;
    cr.released = true;
    if (!trainPos || cr.c.distanceTo(trainPos) > 1000) this.dispose(cr);
  }

  dispose(cr) {
    if (!this.list.has(cr)) return;
    this.list.delete(cr);
    carvers.delete(cr);
    for (const o of cr.objects) {
      this.scene.remove(o);
      o.traverse((m) => { if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose(); });
    }
    for (const sh of cr.ships) this.scene.remove(sh.group);
    if (cr.tall) this.removeTall(cr);
    for (const v of cr.vehicles) this.scene.remove(v.mesh);
    this.markDirty(cr);
  }

  // ---------- ships ----------
  launchShips(cr, rand) {
    const clearance = cr.c.y - 5 - WATER_Y; // (under the deck and its trusses)
    const n = clamp(Math.round((cr.L1 + cr.L2) / 260), 3, 6);
    for (let i = 0; i < n; i++) {
      const design = makeShip(rand, clearance);
      if (!design) continue;
      const dir = rand() < 0.5 ? 1 : -1, s = -cr.L1 + 80 + rand() * (cr.L1 + cr.L2 - 160);
      if (cr.ships.some((o) => o.dir === dir && Math.abs(o.s - s) < (o.len + design.len) / 2 + 60)) { design.geo.dispose(); design.litGeo?.dispose(); continue; }
      cr.ships.push(this.makeShipObject(cr, design, s, dir, rand));
    }
  }

  makeShipObject(cr, d, s, dir, rand) {
    const m = mats(), group = new THREE.Group();
    const hull = new THREE.Mesh(d.geo, m.ship);
    hull.castShadow = true; hull.receiveShadow = true;
    group.add(hull);
    if (d.litGeo) group.add(new THREE.Mesh(d.litGeo, m.windows));
    // foam behind the stern and at the bow
    const wake = new THREE.Mesh(new THREE.PlaneGeometry(d.beam * 2.4, 70).rotateX(-Math.PI / 2).translate(0, 0.08, -d.len / 2 - 33), m.wake);
    wake.geometry.attributes.uv.array.forEach((_, i, arr) => { if (i % 2) arr[i] = 1 - arr[i]; }); // v = 0 at the stern
    const bow = new THREE.Mesh(new THREE.PlaneGeometry(d.beam * 1.5, 12).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.08, d.len / 2 - 6), m.wake);
    group.add(wake, bow);
    // navigation lights: red to port, green to starboard
    for (const [x, mat] of [[-d.beam / 2, m.navRed], [d.beam / 2, m.navGreen]]) {
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), mat);
      l.position.set(x, d.height * 0.55, -d.len / 2 + 12);
      group.add(l);
    }
    this.scene.add(group);
    const speed = d.speed[0] + rand() * (d.speed[1] - d.speed[0]);
    return { group, s, dir, w: -dir * SHIP_LANE, len: d.len, height: d.height, speed, max: speed, turn: -1, sT: 0, tooted: false, name: d.name };
  }

  updateShips(cr, dt, trainPos, sound) {
    const p = this._v, fwd = this._w;
    const trainNear = trainPos.distanceTo(cr.c) < 380;
    for (const sh of cr.ships) {
      // keep a safe distance behind a slower ship going the same way
      let speed = sh.max;
      if (sh.turn < 0) for (const o of cr.ships) {
        if (o === sh || o.dir !== sh.dir || o.turn >= 0) continue;
        const gap = (o.s - sh.s) * sh.dir - (o.len + sh.len) / 2;
        if (gap > 0 && gap < 70) speed = Math.min(speed, o.speed * 0.9);
      }
      sh.speed += clamp(speed - sh.speed, -dt * 0.5, dt * 0.5);
      const end = sh.dir > 0 ? cr.L2 + 10 : cr.L1 + 10;
      if (sh.turn < 0) {
        sh.s += sh.dir * sh.speed * dt;
        if (sh.s * sh.dir > end) { sh.turn = 0; sh.sT = sh.s; } // the end of the river: turn round
      }
      let hx, hz;
      if (sh.turn >= 0) {
        // a big slow U-turn across to the other side of the river
        sh.turn = Math.min(Math.PI, sh.turn + (sh.speed * dt) / SHIP_LANE);
        const th = sh.turn;
        sh.s = sh.sT + sh.dir * SHIP_LANE * Math.sin(th);
        sh.w = -sh.dir * SHIP_LANE * Math.cos(th);
        hx = sh.dir * Math.cos(th); hz = sh.dir * Math.sin(th);
        if (th >= Math.PI) { sh.turn = -1; sh.dir = -sh.dir; sh.w = -sh.dir * SHIP_LANE; }
      } else { hx = sh.dir; hz = 0; }
      cr.at(sh.s, sh.w, WATER_Y + Math.sin(performance.now() / 1300 + sh.len) * 0.08, p);
      sh.group.position.copy(p);
      fwd.set(cr.a.x * hx + cr.t.x * hz, 0, cr.a.z * hx + cr.t.z * hz);
      sh.group.lookAt(p.x + fwd.x, p.y, p.z + fwd.z);
      // a big toot as it goes under the bridge, if the train's there to hear it
      if (Math.abs(sh.s) > 160) sh.tooted = false;
      else if (!sh.tooted && Math.abs(sh.s) < 50 + sh.len / 2 && trainNear) { sh.tooted = true; sound?.shipHorn(0.2); }
    }
  }

  // The train tooted: the nearest ship toots back.
  hornHeard(trainPos, sound) {
    for (const cr of this.list) {
      if (!cr.river || trainPos.distanceTo(cr.c) > 450) continue;
      let best = null;
      for (const sh of cr.ships) {
        const dd = sh.group.position.distanceTo(trainPos);
        if (dd < 500 && (!best || dd < best.d)) best = { sh, d: dd };
      }
      if (best && !(best.sh.answerAt > performance.now())) {
        best.sh.answerAt = performance.now() + 6000;
        setTimeout(() => sound.shipHorn(best.d / 600), 1300);
      }
    }
  }

  // ---------- drawbridges ----------
  // The train's head is `dist` metres short of the place to stop before drawbridge cr, coming from
  // its -z end (side 1: the way its edge goes) or its +z end (-1: on the planned railway, either way).
  trainAt(cr, dist, speed, side = 1) {
    const d = cr.draw;
    d.dist = dist; d.speed = speed; d.seen = performance.now();
    if (d.state === 'down' || d.state === 'done') d.side = side;
    if (d.state === 'down' && dist > 25 && dist < DRAW.trigger && cr.leaves) {
      d.state = 'waiting';
      this.launchTall(cr);
    }
  }
  // Is the bridge in the way (so the train has to stop)?
  drawClosed(cr) { return ['waiting', 'raising', 'up', 'lowering'].includes(cr.draw.state); }

  setDraw(cr, angle) {
    cr.draw.angle = angle;
    for (const lf of cr.leaves) lf.rotation.x = lf.userData.dir * angle;
    const stop = this.drawClosed(cr);
    for (const sg of cr.signals) { sg.red.visible = stop; sg.green.visible = !stop; }
  }

  // the tall ship comes up the river from out of sight, in the middle of the channel
  launchTall(cr) {
    const rand = mulberry32(cr.seed ^ 0x7a11);
    const dir = rand() < 0.5 ? 1 : -1, reach = dir > 0 ? cr.L1 : cr.L2;
    const design = makeTallShip(rand, cr.c.y - WATER_Y + 24);
    const sh = this.makeShipObject(cr, design, -dir * Math.min(reach - 70, 380), dir, rand);
    sh.w = 0; sh.speed = 9;
    cr.tall = sh;
  }
  removeTall(cr) {
    this.scene.remove(cr.tall.group);
    cr.tall.group.traverse((m) => m.geometry?.dispose());
    cr.tall = null;
  }

  updateDraw(cr, dt, sound) {
    const d = cr.draw, sh = cr.tall, gone = !(performance.now() - d.seen < 2000); // (the train went another way)
    if (d.state === 'waiting' && d.speed < 0.1 && d.dist < 200) { d.state = 'raising'; d.t = 0; sound?.horn(true); }
    if (d.state === 'raising' || d.state === 'lowering') {
      d.t = Math.min(1, d.t + dt / DRAW.time);
      const k = THREE.MathUtils.smoothstep(d.t, 0, 1);
      this.setDraw(cr, DRAW.lift * (d.state === 'raising' ? k : 1 - k));
      if ((d.bell = (d.bell ?? 0) - dt) <= 0) { d.bell = 0.5; sound?.bell(0.5); }
      if (d.t >= 1) {
        d.state = d.state === 'raising' ? 'up' : 'done';
        if (d.state === 'up') sound?.shipHorn(0.1);
        else { this.setDraw(cr, 0); sound?.horn(true); }
      }
    }
    if (!sh) return;
    // where the ship's bow waits for the bridge to lift, and where its stern is clear of the bridge
    const along = sh.s * sh.dir, hold = -(sh.len / 2 + 45), clear = sh.len / 2 + 25;
    let want = 6;
    if (d.state === 'waiting' || d.state === 'raising') want = Math.min(9, Math.sqrt(2 * 0.45 * Math.max(0, hold - along)));
    if (gone && d.state === 'waiting') want = 0;
    sh.speed += clamp(want - sh.speed, -dt * 1.2, dt * 0.6);
    sh.s += sh.dir * sh.speed * dt;
    if (d.state === 'up' && along > clear) { d.state = 'lowering'; d.t = 0; }
    const p = cr.at(sh.s, 0, WATER_Y + Math.sin(performance.now() / 1300) * 0.08, this._v);
    sh.group.position.copy(p);
    sh.group.lookAt(p.x + cr.a.x * sh.dir, p.y, p.z + cr.a.z * sh.dir);
    if (along > (sh.dir > 0 ? cr.L2 : cr.L1) - 60) this.removeTall(cr); // sailed off up the river
  }

  // A wide view of a drawbridge going up, the train waiting and the ship sailing through: out over
  // the river (on the side the ship's heading to), off towards the train's end of the bridge.
  drawShot(cr, aspect, pos, look) {
    const D = cr.tall?.dir ?? cr.lastDir ?? 1, k = clamp(1.7 / aspect, 1, 2.6), t = cr.draw.t ?? 0;
    cr.lastDir = D;
    const stage = { waiting: 0, raising: t, up: 1, lowering: 1 + t, done: 2 }[cr.draw.state] ?? 0;
    const W = cr.draw.side ?? 1; // (towards the train's end of the bridge)
    cr.at(D * (165 - stage * 12) * k, W * (-20 - 48 * k + stage * 10), cr.c.y + 12 + stage * 3, pos);
    cr.at(0, W * -15, cr.c.y + 9, look);
  }

  // ---------- the highway ----------
  buildHighway(cr, rand) {
    const m = mats(), samples = [], top = [], uv = [], idx = [];
    for (let s = -cr.L1; ; s = Math.min(s + 4, cr.L2)) {
      const y = cr.profAt(s);
      samples.push({ d: s, p: cr.at(s, 0, y), r: cr.t.clone() });
      for (const w of [-HW_HALF, HW_HALF]) { const q = cr.at(s, w, y + 0.03); top.push(q.x, q.y, q.z); }
      uv.push(0, s / 12, 1, s / 12);
      if (s >= cr.L2) break;
    }
    for (let i = 0; i < samples.length - 1; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    if (g.attributes.normal.getY(0) < 0) { g.index.array.reverse(); g.computeVertexNormals(); }
    const road = new THREE.Mesh(g, m.road);
    road.receiveShadow = true;
    this.add(cr, road);
    // edges of the road going down into the ground, and the concrete barrier down the middle
    const skirt = (w) => [[w, 0.03], [w, -1.2]];
    for (const w of [-HW_HALF, HW_HALF]) this.add(cr, new THREE.Mesh(sweep(samples, skirt(w), 0.1), m.concrete));
    const barrier = new THREE.Mesh(sweep(samples, [[-0.4, 0], [-0.18, 0.4], [-0.14, 0.95], [0.14, 0.95], [0.18, 0.4], [0.4, 0]], 0.1), m.concrete);
    barrier.castShadow = true; barrier.receiveShadow = true;
    this.add(cr, barrier);

    // tall lamp posts along the middle, lighting both sides
    const poles = [], heads = [];
    for (let s = -cr.L1 + 30; s < cr.L2 - 30; s += 48) {
      if (Math.abs(s) < 30) continue; // not right under the bridge
      const y = cr.profAt(s);
      poles.push(new THREE.CylinderGeometry(0.14, 0.2, 10, 6).translate(0, 5 + 0.95, 0).applyMatrix4(this.frame(cr, s, 0, y)));
      for (const sw of [-1, 1]) {
        poles.push(new THREE.BoxGeometry(0.12, 0.12, 3.2).translate(0, 10.8, sw * 1.6).applyMatrix4(this.frame(cr, s, 0, y)));
        heads.push(new THREE.BoxGeometry(0.6, 0.25, 1.2).translate(0, 10.7, sw * 3.2).applyMatrix4(this.frame(cr, s, 0, y)));
      }
    }
    this.mergeInto(cr, poles, m.pole, true);
    this.mergeInto(cr, heads, m.lamp, false);

    // big green signs over each carriageway, a little way before the bridge
    for (const dir of [1, -1]) {
      const s0 = -dir * 140;
      if (s0 < -cr.L1 + 20 || s0 > cr.L2 - 20) continue;
      const y = cr.profAt(s0), parts = [];
      for (const w of [-dir * 1.2, -dir * (HW_HALF + 0.6)]) parts.push(new THREE.BoxGeometry(0.4, 7.6, 0.4).translate(0, 3.8, w));
      parts.push(new THREE.BoxGeometry(0.5, 0.5, HW_HALF + 0.2).translate(0, 7.4, -dir * (HW_HALF / 2 + 0.6)));
      this.mergeInto(cr, parts.map((p) => p.applyMatrix4(this.frame(cr, s0, 0, y))), m.pole, true);
      const name = DESTINATIONS[Math.floor(rand() * DESTINATIONS.length)];
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(10.5, 2.1), new THREE.MeshStandardMaterial({ map: textTexture(`⬆ ${name}`, '#ffffff', '#1f7a3a'), roughness: 0.6 }));
      sign.position.copy(cr.at(s0 - dir * 0.3, -dir * (HW_HALF / 2 + 0.6), y + 7.4));
      sign.lookAt(sign.position.x - cr.a.x * dir, sign.position.y, sign.position.z - cr.a.z * dir);
      sign.userData.ownMat = true;
      this.add(cr, sign);
    }

    // three lanes each way (inside lane fastest; trucks and buses mostly keep to the outside)
    for (const dir of [1, -1]) for (let k = 0; k < 3; k++) {
      cr.lanes.push({ dir, k, w: -dir * (3.6 + 3.6 * k), speed: LANE_SPEED[k] * (0.92 + rand() * 0.16), timer: 0, rand: mulberry32(cr.seed + dir * 10 + k) });
    }
    cr.sim = false;
  }

  // a matrix placing local (x along the highway (backwards), y up, z across it) at s, w, y
  frame(cr, s, w, y) {
    const p = cr.at(s, w, y);
    return new THREE.Matrix4().makeBasis(cr.a.clone().negate(), new V3(0, 1, 0), cr.t).setPosition(p);
  }

  mergeInto(cr, list, mat, shadow) {
    if (!list.length) return;
    const geo = list.length > 1 ? mergeAll(list) : list[0];
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    this.add(cr, mesh);
  }

  laneRange(cr) { return [Math.max(-cr.L1 + 10, -TRAFFIC_REACH), Math.min(cr.L2 - 10, TRAFFIC_REACH)]; }

  spawnVehicle(cr, lane, s) {
    const r = lane.rand(), type = lane.k === 2 ? (r < 0.45 ? 'truck' : r < 0.65 ? 'bus' : 'car') : lane.k === 1 ? (r < 0.2 ? 'truck' : r < 0.3 ? 'bus' : 'car') : 'car';
    const mesh = new THREE.Mesh(this.roads.vehicleGeoFor(type), this.roads.vehMat);
    mesh.castShadow = true;
    this.roads.addLights(mesh, TYPES[type]);
    this.scene.add(mesh);
    const v = { mesh, lane, s, len: TYPES[type].len };
    cr.vehicles.push(v);
    return v;
  }

  updateTraffic(cr, dt, trainPos) {
    const far = trainPos.distanceTo(cr.c) > 1100;
    if (far) {
      if (cr.sim) { for (const v of cr.vehicles) this.scene.remove(v.mesh); cr.vehicles = []; cr.sim = false; }
      return;
    }
    const [lo, hi] = this.laneRange(cr);
    if (!cr.sim) { // fill the lanes
      cr.sim = true;
      for (const lane of cr.lanes) {
        for (let s = lo + 10 + lane.rand() * 40; s < hi - 10; s += lane.speed * (2.5 + lane.rand() * 5)) this.spawnVehicle(cr, lane, s);
        lane.timer = lane.rand() * 3;
      }
    }
    for (const lane of cr.lanes) {
      if ((lane.timer -= dt) <= 0) {
        this.spawnVehicle(cr, lane, lane.dir > 0 ? lo : hi);
        lane.timer = 2.5 + lane.rand() * 5;
      }
    }
    const p = this._v;
    cr.vehicles = cr.vehicles.filter((v) => {
      const { lane } = v;
      v.s += lane.dir * lane.speed * dt;
      if (v.s < lo - 1 || v.s > hi + 1) { this.scene.remove(v.mesh); return false; }
      const y = cr.profAt(v.s), ahead = cr.profAt(v.s + lane.dir * 4);
      cr.at(v.s, lane.w, y, p);
      v.mesh.position.copy(p);
      v.mesh.lookAt(p.x + cr.a.x * lane.dir * 4, ahead, p.z + cr.a.z * lane.dir * 4);
      v.mesh.scale.setScalar(clamp(Math.min(v.s - lo, hi - v.s) / 10, 0.05, 1)); // appear / vanish at the ends
      return true;
    });
  }

  // ---------- per frame ----------
  update(dt, trainPos, sound) {
    for (const cr of [...this.list]) {
      const d = trainPos.distanceTo(cr.c);
      if (cr.released && d > 1000) { this.dispose(cr); continue; }
      if (d > 1600) continue;
      if (cr.river) this.updateShips(cr, dt, trainPos, sound);
      if (cr.draw && cr.leaves) this.updateDraw(cr, dt, sound);
      else this.updateTraffic(cr, dt, trainPos);
    }
  }
}

function mergeAll(list) {
  const geos = list.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of geos) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  const out = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  return out;
}

export { STYLES };
