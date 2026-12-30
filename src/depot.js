import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, smooth, mix } from './heights.js';
import { makeLoco, makeTender, makeCoach, makeWagon, repaintCar } from './models.js';
import { RAIL_TOP } from './tracks.js';
import { biomeWeights, coastDistance } from './biomes.js';
import { gravelTexture, glowTexture, stoneTexture, textTexture, brushTexture, puffTexture } from './textures.js';
import { nightGlow } from './daynight.js';
import { sweep } from './structures.js';

// Train depots: every so often a big yard opens up beside the line, full of sidings, parked
// trains, an engine shed, a water tower, a coal stage and a turntable that slowly spins an
// engine round, while a little shunting engine potters up and down. You can drive in: the train
// turns off the main line, stops where the yard's track splits three ways, and you pick what to do
// (main.js). Each way runs through its own bay of the depot building and back onto the main line:
// the train wash, which scrubs the dirt off; the paint shop, where the train comes out the far end
// in new colours; and the sleeping shed, where it stays, shutters down, until morning.
//
// Layout is in yard coordinates: u along the main line (0 = middle of the edge), v sideways
// away from it (0 = main line). The static parts are merged into one mesh per material.

const V3 = THREE.Vector3;
const U = 120, W = 76;                 // yard half-length and width
const V0 = 9;                          // the wash road
// The three roads through the depot building, one for each thing to do there. They're real track,
// part of the line: off the main line along a single approach, which splits in three where the
// train stops to choose; each runs through its own bay of the building, then they merge back
// together one by one and rejoin the main line.
export const ROADS = ['wash', 'paint', 'sleep'];
export const ROAD_V = [V0, V0 + 6, V0 + 12];
export const FAN_U = -128;             // where the approach splits into the three roads
export const MENU_U = FAN_U - 4;       // where the train's head stops to choose what to do
const APPROACH = [-198, -140];         // the approach curving off the main line out to v = V0
const ROADS_OUT = [-100, -88];         // where the paint and sleep roads have curved out to their bays
const MERGE_U = [Infinity, 142, 116];  // where each road has merged into the one before (the wash road's drawn all the way back to the main line)
const BACK = [[142, 196], [116, 142], [90, 116]]; // the curves back in: wash road to the main line, sleep road to the paint road...
// sidings and the lead track that feeds them off the sleep road
const TRACKS = 6, GAP = 5;
const SHED_U = [42, 96];               // engine shed, over the last three sidings
const BUFFER_U = 78, BUFFER2_U = SHED_U[0] - 4; // ends of sidings 1 and 2 (2 stops short of the engine shed beside it)
const vOf = (i) => (i ? ROAD_V[2] + 6 + (i - 1) * GAP : V0); // sidings 1..5 at v = 27, 32, ... 47
const vLast = vOf(TRACKS - 1);
const LEAD_V = ROAD_V[2], LEAD_U = -80, LEAD_END = -10; // the lead runs from (LEAD_V, LEAD_U) to (vLast, LEAD_END)
const leadU = (v) => LEAD_U + ((v - LEAD_V) / (vLast - LEAD_V)) * (LEAD_END - LEAD_U);
// The depot building, over all three roads: the wash bay (open on the main line side, so you can
// watch), the paint shop, and the sleeping shed.
export const HOUSE_U = [12, 86];
const HOUSE_V = [V0 - 3.6, ROAD_V[2] + 3.6];
const WASH_U = [32, 66], W0 = WASH_U[0], BRUSH_U = W0 + 17; // the wash, and where its brushes do the scrubbing
const PAINT_U = (HOUSE_U[0] + HOUSE_U[1]) / 2 + 6; // each car gets its new paint as its middle passes here
export const SLEEP_U = HOUSE_U[1] - 3;  // where the head stops to sleep (the whole train's inside)
const R_POINTS = 32;                    // radius of the curves through the points in the yard

// Paint schemes for the repaint: the engine and tender, and the coaches.
export const PAINTS = [
  { loco: 0xd8342c, coaches: [0x2f7fd8, 0xf2b632, 0x3fae5a] },
  { loco: 0x2f6fd8, coaches: [0xe9e2d0, 0xe9e2d0, 0xe9e2d0] },
  { loco: 0x8e2c8e, coaches: [0xf28ab8, 0xb48ee0, 0x7fd0f0] },
  { loco: 0x2a9d5a, coaches: [0xd8342c, 0xf2b632, 0x2f7fd8] },
  { loco: 0x2d2d33, coaches: [0xd8342c, 0xd8342c, 0xd8342c] },
  { loco: 0xf2b632, coaches: [0xd8342c, 0x3fae5a, 0x8e5bd6] },
  { loco: 0xf07c28, coaches: [0x1f9aa8, 0xf07c28, 0x1f9aa8] },
];

let M = null;
function mats() {
  if (M) return M;
  const S = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o });
  const gravel = gravelTexture();
  const stone = stoneTexture(); stone.repeat.set(0.3, 0.3);
  M = {
    ballast: S(0xffffff, { map: gravel, roughness: 1 }),
    rail: S(0x9aa0aa, { metalness: 0.8, roughness: 0.35 }),
    sleeper: S(0x6b4a2f, { roughness: 0.9 }),
    brick: S(0xa8553f), brickDark: S(0x7c3b2c), roof: S(0x4c5560), stone: S(0xffffff, { map: stone }),
    white: S(0xf2f2f2), red: S(0xd23c3c), black: S(0x2a2a2e), wood: S(0x8a5a32), cream: S(0xf3e2c0),
    green: S(0x2f7a4a), tank: S(0x2c5d8f), coal: S(0x1d1d20, { roughness: 1 }),
    dark: new THREE.MeshBasicMaterial({ color: 0x0d0d10, side: THREE.BackSide }),
    pit: S(0x55504a),
    glass: nightGlow(S(0x6f9cc8, { emissive: 0xffd28a, roughness: 0.3 }), 'emissiveIntensity', 1.2),
    lamp: nightGlow(S(0xfff6d0, { emissive: 0xffd58a }), 'emissiveIntensity', 3),
    halo: nightGlow(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffd99a, transparent: true, depthWrite: false }), 'opacity', 0.85),
  };
  return M;
}

// corrugated steel for the roller shutters
function shutterTexture() {
  const c = document.createElement('canvas');
  c.width = 16; c.height = 64;
  const g = c.getContext('2d');
  for (let y = 0; y < 64; y += 8) {
    const gr = g.createLinearGradient(0, y, 0, y + 8);
    gr.addColorStop(0, '#f4f6f8'); gr.addColorStop(0.6, '#b8bec6'); gr.addColorStop(1, '#7c838c');
    g.fillStyle = gr; g.fillRect(0, y, 16, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 6);
  return t;
}

const contMats = new Map();
function contMat(color) {
  if (!contMats.has(color)) contMats.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  return contMats.get(color);
}

// Merge every mesh under `root` into one mesh per material (sprites and lights are kept as they are).
function bake(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  const buckets = new Map(), keep = [];
  const push = (mat, geo) => { if (!buckets.has(mat)) buckets.set(mat, []); buckets.get(mat).push(geo); };
  root.traverse((o) => {
    if (o.isSprite) { keep.push(o); return; }
    if (!o.isMesh) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (Array.isArray(o.material)) {
      for (const grp of g.groups) {
        const part = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'uv']) {
          const a = g.attributes[k];
          part.setAttribute(k, new THREE.BufferAttribute(a.array.slice(grp.start * a.itemSize, (grp.start + grp.count) * a.itemSize), a.itemSize));
        }
        push(o.material[grp.materialIndex], part);
      }
    } else { g.clearGroups(); push(o.material, g); }
  });
  const out = new THREE.Group();
  for (const [mat, geos] of buckets) {
    const m = new THREE.Mesh(mergeGeometries(geos), mat);
    m.castShadow = mat !== M.dark && mat !== M.ballast && !mat.transparent; m.receiveShadow = true;
    if (mat === M.washGlass) m.renderOrder = 2; // (drawn after the spray and bubbles behind it)
    out.add(m);
  }
  for (const s of keep) { s.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, s.parent.matrixWorld)); out.add(s); }
  return out;
}

function box(parent, mat, w, h, d, x, y, z, ry = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.rotation.y = ry;
  parent.add(m);
  return m;
}
function cyl(parent, mat, rt, rb, h, x, y, z, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

// A path in yard coordinates, from (v, u) heading a (radians, from +u round towards +v), made of
// pieces ['line', length] and ['arc', radius, turn]: points about every metre, with their heading
// and distance along.
function path(v, u, a, pieces) {
  const out = [{ v, u, a, d: 0 }];
  let d = 0;
  for (const [kind, x, turn] of pieces) {
    const len = kind === 'line' ? x : Math.abs(turn) * x, n = Math.max(1, Math.ceil(len)), da = kind === 'line' ? 0 : turn / n;
    for (let i = 0; i < n; i++) {
      const am = a + da / 2; // (stepping along the chord, at the heading half way round, lands exactly on the arc)
      const step = kind === 'line' ? len / n : 2 * x * Math.sin(Math.abs(da) / 2);
      v += Math.sin(am) * step; u += Math.cos(am) * step; a += da; d += len / n;
      out.push({ v, u, a, d });
    }
  }
  return out;
}

class Depot {
  constructor(scene, edge, side, seed) {
    this.scene = scene; this.edge = edge; this.side = side;
    const r = this.rand = mulberry32(seed);
    const d = edge.length / 2;
    this.p = edge.pointAt(d, new V3());
    this.t = edge.tangentAt(d, new V3()); this.t.y = 0; this.t.normalize();
    this.lat = new V3(this.t.z, 0, -this.t.x).multiplyScalar(side); // world direction of +v
    this.bed = this.p.y - 0.55;
    // in the swamp the yard is built up on an embankment with steep banks, clear of the pools
    // (elsewhere the flattened yard blends gently into the land round it)
    this.bank = (biomeWeights(this.p.x, this.p.z).w.swamp ?? 0) > 0.3;

    // yard frame: local z = u, local x = v * side (group +x is the left of the track direction)
    this.group = new THREE.Group();
    this.group.position.copy(this.p);
    this.group.lookAt(this.p.clone().add(this.t));
    const S = new THREE.Group(); // static parts, baked below
    const m = mats();

    // sidings and the lead track that feeds them (off the sleep road, which is part of the line): the
    // lead curves off the sleep road, runs diagonally across the yard and curves round into the last
    // siding, and each of the others curves off the lead, like real points
    const du = LEAD_END - LEAD_U, dv = vLast - LEAD_V, th = Math.atan2(dv, du), T = R_POINTS * Math.tan(th / 2);
    const endOf = (i) => (i >= TRACKS - 3 ? SHED_U[1] - 2 : i === 2 ? BUFFER2_U : BUFFER_U);
    this.layPath(S, path(LEAD_V, LEAD_U - T, 0, [['arc', R_POINTS, th], ['line', Math.hypot(du, dv) - 2 * T],
      ['arc', R_POINTS, -th], ['line', endOf(TRACKS - 1) - LEAD_END - T]]), 1);
    for (let i = 1; i < TRACKS - 1; i++) {
      const v = vOf(i), u = leadU(v);
      this.layPath(S, path(v - T * Math.sin(th), u - T * Math.cos(th), th, [['arc', R_POINTS, -th], ['line', endOf(i) - u - T]]), 2);
      if (i < TRACKS - 3) this.bufferStop(S, v, endOf(i));
    }
    // turntable spur
    const tt = { u: -58, v: vLast + 17, r: 8.5 };
    this.track(S, tt.v, tt.u + tt.r, tt.v, -14);
    this.bufferStop(S, tt.v, -14);

    this.shed(S, r);
    this.waterTower(S, -8, vLast + 9);
    this.coalStage(S, 22, vLast + 9);
    this.signalBox(S, -112, 31);
    this.trainWash(S);
    this.depotHouse(S);
    this.containers(S, r, -92, 44);
    this.crates(S, r, -78, 30);
    this.hut(S, -104, 52);
    for (const [u, v] of [[-20, vOf(1) + 2.5], [0, vOf(1) + 2.5], [55, vOf(1) + 2.5], [-25, vLast + 6], [-90, vOf(4) - 2.5], [60, vLast + 9],
      // and along the depot's own tracks: where the train stops to choose, and either side of the building
      [MENU_U + 4, 4.5], [-60, 4.5], [-10, 4.5], [-10, ROAD_V[2] + 3.5], [128, 4.5], [118, ROAD_V[2] + 3.5]]) this.lampPost(S, u, v);

    // parked trains
    const coachColors = [0x2f7fd8, 0xf2b632, 0x3fae5a, 0xd8342c, 0x8e5bd6, 0xe9e2d0];
    const locoColors = [0x2f6fd8, 0x2a9d5a, 0x2d2d33, 0xf2b632, 0x8e2c8e, 0xd8342c];
    const wagonKinds = ['box', 'tank', 'coal', 'logs', 'container'];
    const wagonColors = [0x9c4a2e, 0x3d6d8f, 0xd88a2f, 0x5c7d3a, 0xc23b3b, 0x777f88];
    const pick = (a) => a[Math.floor(r() * a.length)];
    // track 1: a passenger train ready to go, or a long freight train
    if (r() < 0.5) this.consist(S, 1, BUFFER_U - 6, [makeLoco(pick(locoColors), true), makeTender(), ...Array.from({ length: 2 + Math.floor(r() * 2) }, () => makeCoach(pick(coachColors)))]);
    else this.consist(S, 1, BUFFER_U - 3, Array.from({ length: 6 + Math.floor(r() * 3) }, () => makeWagon(pick(wagonKinds), pick(wagonColors))));
    // track 2: the shunter's track; a couple of wagons parked at the end
    this.consist(S, 2, BUFFER2_U - 1, Array.from({ length: 2 }, () => makeWagon(pick(wagonKinds), pick(wagonColors))));
    // shed tracks: engines peeking out of the doors, and one outside having a rest
    for (let i = TRACKS - 3; i < TRACKS; i++) {
      const loco = makeLoco(pick(locoColors), true), tender = makeTender();
      if (r() < 0.7) this.consist(S, i, SHED_U[0] - 1 - r() * 5, [loco, tender], true); // peeking out
      else this.consist(S, i, SHED_U[0] - 30, [loco, tender], true);                // outside for a rest
    }
    this.statics = bake(S);
    this.group.add(this.statics);

    // turntable (spins slowly with an engine on it)
    const pit = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(tt.r + 0.6, tt.r + 0.6, 0.5, 40, 1, true), m.stone);
    ring.position.y = -0.3; pit.add(ring);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(tt.r + 0.6, 40).rotateX(-Math.PI / 2), m.pit);
    floor.position.y = -0.5; pit.add(floor);
    const deck = new THREE.Group();
    box(deck, m.black, 3.2, 0.5, tt.r * 2, 0, -0.25, 0);
    for (const x of [-0.75, 0.75]) box(deck, m.rail, 0.14, 0.18, tt.r * 2, x, 0.2, 0);
    const ttLoco = makeLoco(pick(locoColors), true);
    ttLoco.group.position.set(0, RAIL_TOP - 0.05, -0.5);
    deck.add(ttLoco.group);
    this.ttDeck = bake(deck);
    this.ttGroup = new THREE.Group();
    this.ttGroup.add(bake(pit), this.ttDeck);
    this.ttGroup.position.set(this.x(tt.v), 0, tt.u);
    this.group.add(this.ttGroup);
    this.ttAngle = 0; this.ttPause = 3;

    // the shunting engine
    this.shunter = { loco: makeLoco(pick(locoColors), true), tender: makeTender(), t: r() * 10 };
    this.shunterGroup = new THREE.Group();
    this.shunterGroup.add(this.shunter.loco.group, this.shunter.tender.group);
    this.shunter.tender.group.position.z = -(11 / 2 + 0.6 + 6.4 / 2);
    this.shunterGroup.position.set(this.x(vOf(2)), RAIL_TOP, 0);
    this.group.add(this.shunterGroup);

    this.washParts();
    this.houseParts();
    this.visit = null; // what the train's doing here, once it's turned in: { choice: 'wash' | 'paint' | 'sleep', ... } (main.js)
    this.scene.add(this.group);
    this.group.updateMatrixWorld(true);
    this.washPoint = this.group.localToWorld(new V3(this.x(V0), 2, BRUSH_U)); // middle of the brushes
  }

  x(v) { return v * this.side; }

  // yard coordinates -> world position
  at(u, v, y, target = new V3()) { return target.copy(this.p).addScaledVector(this.t, u).addScaledVector(this.lat, v).setY(this.p.y + y); }

  get roadNames() { return ROADS; }
  get fanU() { return FAN_U; }
  // Where things are along the yard (u): the wash, the depot building, and the places to stop.
  get spots() { return { wash: WASH_U, house: HOUSE_U, menu: MENU_U, sleep: SLEEP_U }; }

  // A good spot to watch the train go through the wash from: beside the main line, just past the
  // brushes, looking back at them and the wash's entrance.
  // head: how far along the yard the front of the train is; the view slides along with the engine
  washView(pos, look, head) {
    const u = THREE.MathUtils.clamp(head - 8, W0 + 4, WASH_U[1] - 4);
    this.at(u + 4, -10, 6.5, pos); this.at(u, V0, 2.2, look);
  }

  // How far the approach is from the main line at u along it, and each road (k: 0 wash, 1 paint, 2 sleep).
  approachOffset(u) { return V0 * smooth(APPROACH[0], APPROACH[1], u); }
  roadOffset(k, u) {
    if (u < BACK[2][0]) return V0 + (ROAD_V[k] - V0) * smooth(FAN_U, ROADS_OUT[k === 2 ? 1 : 0], u);
    return V0 * smooth(BACK[0][1], BACK[0][0], u) + (k >= 1 ? 6 * smooth(BACK[1][1], BACK[1][0], u) : 0) + (k >= 2 ? 6 * smooth(BACK[2][1], BACK[2][0], u) : 0);
  }
  mergeU(k) { return MERGE_U[k]; }

  // The train wash's frame, walls and signs (baked with the rest of the yard).
  trainWash(parent) {
    const m = mats(), x = this.x(V0), half = 2.6, top = 6.6;
    const [u0, u1] = WASH_U, len = u1 - u0, mid = (u0 + u1) / 2;
    if (!M.washBlue) {
      M.washBlue = new THREE.MeshStandardMaterial({ color: 0x2f8fe0, roughness: 0.5 });
      M.washPipe = new THREE.MeshStandardMaterial({ color: 0xd8dde3, metalness: 0.6, roughness: 0.35 });
      // bright strip lights (on after dark), and a cool white glow round the entrances
      M.washLight = nightGlow(new THREE.MeshStandardMaterial({ color: 0xeef6ff, emissive: 0xd6ecff, roughness: 0.4 }), 'emissiveIntensity', 2.5);
      M.washHalo = nightGlow(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xcfe6ff, transparent: true, depthWrite: false }), 'opacity', 0.8);
    }
    // low side walls, white with a blue stripe, so you can see the train inside
    for (const s of [-1, 1]) {
      box(parent, m.white, 0.3, 2.0, len, x + this.side * s * half, 0.45, mid);
      box(parent, M.washBlue, 0.34, 0.35, len, x + this.side * s * half, 1.1, mid);
    }
    // gantries: posts and a beam across the top at each end, at the spray bars and over the brushes
    for (const u of [u0, W0 + 4, W0 + 12, W0 + 22, W0 + 29, u1]) {
      for (const s of [-1, 1]) box(parent, M.washBlue, 0.4, top + 0.55, 0.4, x + this.side * s * half, (top - 0.55) / 2, u);
      box(parent, M.washBlue, half * 2 + 0.4, 0.45, 0.5, x, top, u);
      box(parent, M.washLight, half * 2 - 0.5, 0.12, 0.22, x, top - 0.29, u); // a strip light under each beam
    }
    // lamps over both entrances
    for (const u of [u0 - 0.5, u1 + 0.5]) {
      const h = new THREE.Sprite(M.washHalo);
      h.position.set(x, top - 0.4, u); h.scale.setScalar(5);
      parent.add(h);
    }
    // spray bars: pipes up the posts and across the top, with nozzles pointing in
    for (const u of [W0 + 4, W0 + 29]) {
      for (const s of [-1, 1]) {
        const px = x + this.side * s * (half - 0.35);
        cyl(parent, M.washPipe, 0.09, 0.09, top - 0.3, px, (top - 0.3) / 2, u + 0.35, 8);
        for (let y = 0.8; y < 5; y += 1.2) box(parent, M.washPipe, 0.3, 0.12, 0.12, px - this.side * s * 0.15, y, u + 0.35);
      }
      box(parent, M.washPipe, half * 2 - 0.6, 0.16, 0.16, x, top - 0.45, u + 0.35);
    }
  }

  // The depot building: a long brick building over all three roads, each in its own bay with a big
  // door at both ends and a sign over it. The wash bay's open along the main line side (pillars
  // holding up the roof), so you can watch the brushes; the paint shop in the middle has vents along
  // the ridge that puff out clouds of paint when it's repainting a train; and the sleeping shed has
  // roller shutters that come down while the train's asleep inside.
  depotHouse(parent) {
    const m = mats(), [u0, u1] = HOUSE_U, len = u1 - u0, mid = (u0 + u1) / 2;
    const h = 8, dw = 2.3, dh = 6.4, [va, vb] = HOUSE_V, vc = (va + vb) / 2, half = (vb - va) / 2;
    if (!M.houseSigns) {
      M.houseSigns = [['🫧 WASH', '#1f6fc4'], ['🎨 PAINT', '#b8432e'], ['😴 SLEEP', '#5b3fa0']].map(([text, ink]) => {
        const tex = textTexture(text, ink);
        return nightGlow(new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, roughness: 0.6 }), 'emissiveIntensity', 0.7);
      });
      M.inside = new THREE.MeshStandardMaterial({ color: 0x3a3029, roughness: 1 });
    }
    const X = (v) => this.x(v);
    // end walls, each with three doorways (and a sign over each)
    const xa = Math.min(X(va), X(vb)), xb = Math.max(X(va), X(vb));
    const wall = new THREE.Shape();
    wall.moveTo(xa, 0); wall.lineTo(xb, 0); wall.lineTo(xb, h); wall.lineTo(xa, h); wall.lineTo(xa, 0);
    for (const v of ROAD_V) {
      const hole = new THREE.Path(), c = X(v);
      hole.moveTo(c - dw, 0.01); hole.lineTo(c - dw, dh); hole.lineTo(c + dw, dh); hole.lineTo(c + dw, 0.01); hole.lineTo(c - dw, 0.01);
      wall.holes.push(hole);
    }
    const geo = new THREE.ExtrudeGeometry(wall, { depth: 0.6, bevelEnabled: false });
    const signGeo = new THREE.BoxGeometry(4.4, 1.1, 0.2), plain = m.brickDark;
    for (const [u, face] of [[u0, 5], [u1, 4]]) {
      const w = new THREE.Mesh(geo, m.brick);
      w.position.set(0, -0.55, u - 0.3);
      parent.add(w);
      ROAD_V.forEach((v, k) => {
        box(parent, m.brickDark, dw * 2 + 0.8, 0.5, 0.8, X(v), dh - 0.3, u); // lintel
        const mats6 = [plain, plain, plain, plain, plain, plain]; mats6[face] = M.houseSigns[k];
        const sign = new THREE.Mesh(signGeo, mats6);
        sign.position.set(X(v), dh + 0.7, u + (face === 5 ? -0.42 : 0.42));
        parent.add(sign);
      });
    }
    // the far side: a brick wall with windows; between the bays, plain walls; the wash bay's side: pillars
    box(parent, m.brick, 0.5, h, len, X(vb - 0.25), h / 2 - 0.55, mid);
    box(parent, M.inside, 0.1, h - 0.6, len - 0.8, X(vb - 0.57), h / 2 - 0.85, mid);
    for (let z = u0 + 6; z < u1 - 3; z += 8) box(parent, m.glass, 0.2, 2.2, 3.6, X(vb + 0.01), 4.4, z);
    for (const v of [(ROAD_V[0] + ROAD_V[1]) / 2, (ROAD_V[1] + ROAD_V[2]) / 2]) box(parent, M.inside, 0.4, h - 0.6, len - 0.6, X(v), h / 2 - 0.85, mid);
    // the wash bay's side: tall panes of glass in slim steel frames (on a low brick kerb), so you can
    // watch the train being washed
    if (!M.washGlass) {
      M.washGlass = new THREE.MeshStandardMaterial({ color: 0xd8ecff, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
      M.frame = new THREE.MeshStandardMaterial({ color: 0xe8eef2, metalness: 0.5, roughness: 0.4 });
    }
    const xg = X(va + 0.3), gTop = h - 1.75, kerb = 0.5, step = len / 8;
    for (let i = 0; i <= 8; i++) box(parent, M.frame, 0.16, gTop - kerb, 0.16, xg, (gTop + kerb) / 2, Math.min(u0 + 0.3 + i * step, u1 - 0.3));
    box(parent, m.brick, 0.6, 1.2, len, xg, h - 1.15, mid); // (brickwork above the glass, up to the roof)
    box(parent, m.brick, 0.6, kerb + 0.55, len, xg, (kerb - 0.55) / 2, mid);
    box(parent, M.washGlass, 0.05, gTop - kerb, len - 0.6, xg, (gTop + kerb) / 2, mid);
    for (const y of [kerb + 0.05, gTop - 0.05]) box(parent, M.frame, 0.16, 0.12, len - 0.4, xg, y, mid); // frame along the top and bottom
    for (const v of [va, vb]) box(parent, m.brickDark, 0.7, 0.5, len + 0.6, X(v + (v === va ? 0.3 : -0.25)), h - 0.3, mid); // trim along the eaves
    box(parent, M.inside, half * 2 - 0.6, 0.1, len - 0.8, X(vc), h - 0.75, mid); // ceiling
    // a pitched roof over the lot, with vents along the ridge (right over the paint shop)
    const tri = new THREE.Shape(), rh = 4.6;
    tri.moveTo(-half - 0.8, 0); tri.lineTo(half + 0.8, 0); tri.lineTo(0, rh); tri.lineTo(-half - 0.8, 0);
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: len + 1.6, bevelEnabled: false }), m.roof);
    roof.position.set(X(vc), h - 0.55, u0 - 0.8);
    parent.add(roof);
    // strip lights along the paint shop's ceiling, and a lamp over every wash and paint door
    if (!M.bayLight) M.bayLight = nightGlow(new THREE.MeshStandardMaterial({ color: 0xfff8ec, emissive: 0xfff0d8, roughness: 0.4 }), 'emissiveIntensity', 2.5);
    for (let z = u0 + 6; z < u1 - 3; z += 9) box(parent, M.bayLight, 1.6, 0.12, 3.2, X(ROAD_V[1]), h - 0.86, z);
    for (const u of [u0 - 0.7, u1 + 0.7]) for (const v of [ROAD_V[0], ROAD_V[1]]) {
      box(parent, m.black, 1.2, 0.25, 0.7, X(v), dh + 1.55, u);
      box(parent, M.bayLight, 1, 0.1, 0.5, X(v), dh + 1.4, u);
      const halo = new THREE.Sprite(mats().halo);
      halo.position.set(X(v), dh + 1.3, u); halo.scale.setScalar(3.2);
      parent.add(halo);
    }
    this.vents = [];
    this.ventY = h - 0.55 + rh + 1.2;
    for (let z = u0 + 10; z < u1 - 5; z += 14) {
      box(parent, m.black, 1.4, 1.8, 1.4, X(ROAD_V[1]), this.ventY - 0.9, z);
      box(parent, m.black, 2, 0.25, 2, X(ROAD_V[1]), this.ventY, z);
      this.vents.push(z);
    }
  }

  // The moving parts of the depot house: the roller shutters, and clouds of paint from the vents.
  houseParts() {
    const x = this.x(ROAD_V[2]), dw = 2.3, dh = 6.4;
    if (!M.shutter) M.shutter = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.5, roughness: 0.5, map: shutterTexture() });
    const geo = new THREE.BoxGeometry(dw * 2 + 0.3, dh, 0.12).translate(0, -dh / 2, 0); // hangs down from its top edge
    this.shutters = [HOUSE_U[0] - 0.5, HOUSE_U[1] + 0.5].map((u) => {
      const sh = new THREE.Mesh(geo, M.shutter);
      sh.position.set(x, dh - 0.6, u);
      sh.scale.y = 0.02;
      sh.castShadow = true;
      this.group.add(sh);
      return sh;
    });
    this.shut = 0; this.shutTarget = 0;
    const tex = puffTexture();
    this.paintPuffs = Array.from({ length: 48 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 }));
      s.visible = false;
      this.group.add(s);
      return { s, life: 0, max: 1, vel: new V3() };
    });
  }

  // A burst of coloured clouds out of the roof vents.
  puffPaint(color) {
    for (const z of this.vents) for (let k = 0; k < 4; k++) {
      const p = this.paintPuffs.find((p) => !p.s.visible);
      if (!p) return;
      p.s.position.set(this.x(ROAD_V[1]), this.ventY + 0.4, z);
      p.vel.set((Math.random() - 0.5) * 1.5, 2.5 + Math.random() * 2, (Math.random() - 0.5) * 1.5);
      p.s.material.color.setHex(color);
      p.life = -k * 0.25; p.max = 2.5 + Math.random();
      p.s.visible = true; p.s.material.opacity = 0;
    }
  }

  updateHouse(dt, train) {
    // shutters: roll down (or up) over a few seconds
    this.shut += Math.max(-dt / 3, Math.min(dt / 3, this.shutTarget - this.shut));
    for (const sh of this.shutters) sh.scale.y = Math.max(0.02, this.shut);
    for (const p of this.paintPuffs) {
      if (!p.s.visible) continue;
      p.life += dt;
      if (p.life < 0) continue;
      const f = p.life / p.max;
      if (f >= 1) { p.s.visible = false; continue; }
      p.s.position.addScaledVector(p.vel, dt);
      p.s.scale.setScalar(2 + f * 9);
      p.s.material.opacity = 0.9 * (1 - f) * Math.min(1, p.life * 4);
    }
    // repainting: each car gets its new colours as its middle passes the paint guns, inside
    const v = this.visit;
    if (!train || v?.choice !== 'paint') return;
    train.cars.forEach((car, i) => {
      if (v.painted.has(i)) return;
      const { u, v: cv } = this.local(car.group.position.x, car.group.position.z);
      if (Math.abs(cv - ROAD_V[1]) > 3 || u < PAINT_U || u > HOUSE_U[1]) return;
      const color = i < 2 ? v.scheme.loco : v.scheme.coaches[(i - 2) % v.scheme.coaches.length];
      repaintCar(car, color);
      if (train.dirt.cars[i]) train.dirt.cars[i].amount = 0; // (fresh paint: spotless)
      v.painted.add(i);
      this.puffPaint(color);
      this.justPainted = true;
    });
  }

  // Where the real lights go after dark ([u, v, y, colour, strength]): all the way along the bay the train's
  // going through and out of its far door (so you can see its new colours), or else in the wash bay
  // and over the tracks where the train stops to choose.
  lightSpots() {
    const c = this.visit?.choice, WARM = 0xfff0d8, COOL = 0xd6ecff, y = 6.3;
    if (c === 'paint') return [[HOUSE_U[0] + 10, ROAD_V[1], y, WARM], [PAINT_U - 4, ROAD_V[1], y, WARM], [HOUSE_U[1] - 10, ROAD_V[1], y, WARM], [HOUSE_U[1] + 8, ROAD_V[1] - 2, 8, WARM, 1.4]];
    if (c === 'wash') return [[W0 + 5, V0, 5.6, COOL], [W0 + 17, V0, 5.6, COOL], [W0 + 29, V0, 5.6, COOL], [HOUSE_U[1] + 8, V0 - 1, 8, WARM, 1.4]];
    return [[W0 + 9, V0, 5.6, COOL], [W0 + 26, V0, 5.6, COOL], [MENU_U + 4, 6, 7, WARM, 1.2], [-40, 8, 7, WARM]];
  }

  // Looking over the yard from behind the train, while you choose what to do.
  menuView(pos, look) { this.at(MENU_U - 30, -13, 15, pos); this.at(-25, 16, 0, look); }
  // A good spot to watch the train come out of the depot house: beside it, past the far door.
  houseView(pos, look) { this.at(HOUSE_U[1] + 34, -8, 10, pos); this.at(HOUSE_U[1] - 2, ROAD_V[1], 3, look); }
  // ... and to watch it go to sleep: off past the far end, looking at its door (and the sky)
  sleepView(pos, look) { this.at(HOUSE_U[1] + 26, ROAD_V[2] + 5, 10, pos); this.at(HOUSE_U[1] - 4, ROAD_V[2] - 2, 4.5, look); }


  // The moving parts of the wash: spinning brushes, water spray and bubbles.
  washParts() {
    const x = this.x(V0);
    const g = this.wash = new THREE.Group();
    this.group.add(g);
    if (!M.brushes) {
      M.brushes = [brushTexture('#2f8fe0', '#9fd4ff'), brushTexture('#ff6fae', '#ffd1e6')]
        .map((map) => new THREE.MeshStandardMaterial({ map, roughness: 0.9 }));
      M.spray = new THREE.PointsMaterial({ map: glowTexture(), color: 0xcfeeff, size: 0.45, transparent: true, depthWrite: false, opacity: 0.85 });
      M.bubble = new THREE.PointsMaterial({ map: glowTexture(), size: 0.7, vertexColors: true, transparent: true, depthWrite: false, opacity: 0.9 });
    }
    // two pairs of tall brushes either side, and one long one across the top
    const tallGeo = new THREE.CylinderGeometry(0.55, 0.55, 3.5, 18);
    this.brushes = [];
    for (const [u, mat] of [[W0 + 12, M.brushes[0]], [W0 + 17, M.brushes[1]]]) {
      for (const s of [-1, 1]) {
        const b = new THREE.Mesh(tallGeo, mat);
        b.position.set(x + this.side * s * 2.1, 2.45, u);
        b.castShadow = true;
        g.add(b);
        this.brushes.push({ mesh: b, dir: s });
      }
    }
    const topArm = new THREE.Group();
    topArm.position.set(x, 5.8, W0 + 22); topArm.rotation.z = Math.PI / 2;
    const tb = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 4.6, 18), M.brushes[0]);
    tb.castShadow = true;
    topArm.add(tb); g.add(topArm);
    this.brushes.push({ mesh: tb, dir: 1 });

    // water: droplets squirting in from the spray bars and falling
    const SPRAY_N = 600;
    this.spray = Array.from({ length: SPRAY_N }, () => ({ p: new V3(), v: new V3(), life: 0 }));
    this.sprayGeo = new THREE.BufferGeometry();
    this.sprayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPRAY_N * 3), 3));
    const sp = new THREE.Points(this.sprayGeo, M.spray);
    sp.frustumCulled = false;
    // bubbles: pastel blobs drifting up out of the brushes
    const BUB_N = 220;
    this.bubbles = Array.from({ length: BUB_N }, () => ({ p: new V3(), v: new V3(), life: 0 }));
    this.bubGeo = new THREE.BufferGeometry();
    this.bubGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BUB_N * 3), 3));
    const cols = new Float32Array(BUB_N * 3), c = new THREE.Color();
    for (let i = 0; i < BUB_N; i++) { c.setHex([0xffffff, 0xd6efff, 0xffd6ec, 0xe8dcff][i % 4]); cols.set([c.r, c.g, c.b], i * 3); }
    this.bubGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const bb = new THREE.Points(this.bubGeo, M.bubble);
    bb.frustumCulled = false;
    g.add(sp, bb);
    this.washOn = 0; this.sprayAcc = 0; this.bubAcc = 0;
  }

  // Is any part of the train in (or just about to go into) the wash?
  trainInWash(train) {
    for (const car of train.cars) {
      const { u, v } = this.local(car.group.position.x, car.group.position.z);
      if (Math.abs(v - V0) < 2.5 && u > WASH_U[0] - 12 - car.length / 2 && u < WASH_U[1] + car.length / 2) return true;
    }
    return false;
  }

  updateWash(dt, train) {
    const target = train && this.visit?.choice === 'wash' && this.trainInWash(train) ? 1 : 0; // (only when you asked for a wash)
    this.washOn += (target - this.washOn) * (1 - Math.exp(-dt * (target ? 3 : 1)));
    const on = this.washOn, x = this.x(V0);
    for (const b of this.brushes) b.mesh.rotation.y += dt * on * 7 * b.dir;
    // spray: from the nozzles on both spray bars, squirting in towards the middle
    this.sprayAcc += dt * on * 900;
    for (const p of this.spray) {
      if (p.life <= 0) {
        if (this.sprayAcc < 1) continue;
        this.sprayAcc -= 1;
        const s = Math.random() < 0.5 ? -1 : 1, overhead = Math.random() < 0.25;
        const u = W0 + (Math.random() < 0.5 ? 4 : 29) + 0.35;
        if (overhead) {
          p.p.set(x + this.side * (Math.random() * 2 - 1) * 2.3, 6.0, u);
          p.v.set((Math.random() - 0.5) * 0.6, -4 - Math.random() * 3, (Math.random() - 0.5) * 1.2);
        } else {
          p.p.set(x + this.side * s * 2.3, 0.8 + Math.floor(Math.random() * 4) * 1.2, u);
          p.v.set(-this.side * s * (5 + Math.random() * 3), 1 + Math.random() * 1.5, (Math.random() - 0.5) * 1.2);
        }
        p.life = 0.5 + Math.random() * 0.3;
      }
      p.life -= dt;
      p.v.y -= 9.8 * dt;
      p.p.addScaledVector(p.v, dt);
      if (p.p.y < -0.4) p.life = 0;
    }
    this.sprayAcc = Math.min(this.sprayAcc, 50);
    this.pointsOut(this.spray, this.sprayGeo);
    // bubbles: drifting up and away from the brushes
    this.bubAcc += dt * on * 70;
    for (const p of this.bubbles) {
      if (p.life <= 0) {
        if (this.bubAcc < 1) continue;
        this.bubAcc -= 1;
        const s = Math.random() < 0.5 ? -1 : 1;
        p.p.set(x + this.side * s * (1.6 + Math.random() * 0.6), 0.6 + Math.random() * 4, W0 + 10 + Math.random() * 14);
        p.v.set(this.side * s * (Math.random() * 0.6), 0.5 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8);
        p.life = 2 + Math.random() * 2;
      }
      p.life -= dt;
      p.p.addScaledVector(p.v, dt);
      p.p.x += Math.sin(p.life * 3 + p.p.z) * 0.3 * dt;
    }
    this.bubAcc = Math.min(this.bubAcc, 20);
    this.pointsOut(this.bubbles, this.bubGeo);
  }

  // live particles to the front of the buffer (dead ones are drawn off out of sight)
  pointsOut(list, geo) {
    const a = geo.attributes.position.array;
    let n = 0;
    for (const p of list) if (p.life > 0) { a[n * 3] = p.p.x; a[n * 3 + 1] = p.p.y; a[n * 3 + 2] = p.p.z; n++; }
    geo.setDrawRange(0, n);
    geo.attributes.position.needsUpdate = true;
  }

  // Track along a path (from path() below), swept smoothly round its curves. level: 1 for track that
  // branches off the line, 2 for track branching off that (drawn just under what it branches off,
  // where they overlap at the points). No sleepers for the first few metres, where it's still on top
  // of the track it's leaving.
  layPath(parent, pts, level) {
    const m = mats();
    if (!M.ballastL) M.ballastL = [1, 2].map((k) => { const b = M.ballast.clone(); b.polygonOffset = true; b.polygonOffsetFactor = b.polygonOffsetUnits = k; return b; });
    const S = pts.map((q) => {
      const fx = Math.sin(q.a) * this.side, fz = Math.cos(q.a);
      return { d: q.d, p: new V3(this.x(q.v), -0.004 * level, q.u), r: new V3(fz, 0, -fx), a: Math.atan2(fx, fz) };
    });
    const mesh = (prof, mat, us) => parent.add(new THREE.Mesh(sweep(S, prof, us), mat));
    mesh([[-2.3, -0.6], [-1.7, 0.03], [1.7, 0.03], [2.3, -0.6]], M.ballastL[level - 1], 0.4);
    for (const o of [-0.75, 0.75]) mesh([[o - 0.07, 0.12], [o - 0.07, RAIL_TOP], [o + 0.07, RAIL_TOP], [o + 0.07, 0.12]], m.rail, 1);
    const len = S[S.length - 1].d;
    for (let d = 10.4, k = 0; d < len - 0.2; d += 0.75) {
      while (S[k + 1].d < d) k++;
      const a = S[k], b = S[k + 1], f = (d - a.d) / (b.d - a.d);
      box(parent, m.sleeper, 2.5, 0.16, 0.28, mix(a.p.x, b.p.x, f), 0.1 + a.p.y, mix(a.p.z, b.p.z, f), mix(a.a, b.a, f));
    }
  }

  // straight piece of track from (v1, u1) to (v2, u2)
  track(parent, v1, u1, v2, u2) {
    const m = mats();
    const g = new THREE.Group();
    const dx = this.x(v2) - this.x(v1), dz = u2 - u1, len = Math.hypot(dx, dz);
    g.position.set((this.x(v1) + this.x(v2)) / 2, 0, (u1 + u2) / 2);
    g.rotation.y = Math.atan2(dx, dz);
    const ballast = box(g, m.ballast, 3.6, 0.6, len, 0, -0.27, 0);
    ballast.geometry.attributes.uv.array.forEach((_, i, a) => { if (i % 2) a[i] *= len / 8; });
    for (const x of [-0.75, 0.75]) box(g, m.rail, 0.14, 0.18, len, x, 0.21, 0);
    for (let z = -len / 2 + 0.4; z < len / 2; z += 0.75) box(g, m.sleeper, 2.5, 0.16, 0.28, 0, 0.1, z);
    parent.add(g);
  }

  bufferStop(parent, v, u) {
    const m = mats();
    const g = new THREE.Group();
    g.position.set(this.x(v), 0, u + 0.6);
    for (const x of [-0.8, 0.8]) box(g, m.black, 0.25, 1.4, 0.25, x, 0.7, 0);
    box(g, m.red, 2.6, 0.5, 0.35, 0, 1.25, -0.1);
    for (const x of [-0.6, 0.6]) box(g, m.white, 0.4, 0.52, 0.37, x, 1.25, -0.1);
    box(g, m.stone, 3, 1.1, 1.6, 0, 0.55, 1.1);
    parent.add(g);
  }

  // Line up rolling stock on siding i. Normally they face +u with the first one's front at u = front;
  // flip: facing -u (engines coming out of the shed), first one's front at u = front, the rest behind it.
  consist(parent, i, front, cars, flip = false) {
    let u = front;
    for (const c of cars) {
      c.group.position.set(this.x(vOf(i)), RAIL_TOP, flip ? u + c.length / 2 : u - c.length / 2);
      if (flip) c.group.rotation.y = Math.PI;
      parent.add(c.group);
      u += flip ? c.length + 0.6 : -(c.length + 0.6);
    }
  }

  shed(parent, r) {
    const m = mats();
    const g = new THREE.Group();
    const v = vOf(TRACKS - 2), w = 3 * GAP + 4, len = SHED_U[1] - SHED_U[0], h = 8;
    g.position.set(this.x(v), -0.55, (SHED_U[0] + SHED_U[1]) / 2);
    // front wall with three arched doors
    const wall = new THREE.Shape();
    wall.moveTo(-w / 2, 0); wall.lineTo(w / 2, 0); wall.lineTo(w / 2, h); wall.lineTo(-w / 2, h); wall.lineTo(-w / 2, 0);
    for (let k = -1; k <= 1; k++) {
      const x = k * GAP * this.side, hole = new THREE.Path();
      hole.moveTo(x - 2, 0.01); hole.lineTo(x - 2, 4.6); hole.absarc(x, 4.6, 2, Math.PI, 0, true); hole.lineTo(x + 2, 0.01); hole.lineTo(x - 2, 0.01);
      wall.holes.push(hole);
    }
    const front = new THREE.Mesh(new THREE.ExtrudeGeometry(wall, { depth: 0.6, bevelEnabled: false }), m.brick);
    front.position.z = -len / 2;
    g.add(front);
    box(g, m.brick, w, h, 0.6, 0, h / 2, len / 2);              // back wall
    for (const s of [-1, 1]) {
      box(g, m.brick, 0.6, h, len, s * w / 2, h / 2, 0);         // side walls
      for (let z = -len / 2 + 6; z < len / 2 - 3; z += 7) box(g, m.glass, 0.2, 2.2, 3.2, s * (w / 2 + 0.25), 4.6, z);
    }
    box(g, m.brickDark, w + 0.6, 0.5, 0.8, 0, h + 0.25, -len / 2 + 0.3); // trim
    // pitched roof with smoke vents
    const tri = new THREE.Shape();
    tri.moveTo(-w / 2 - 0.8, 0); tri.lineTo(w / 2 + 0.8, 0); tri.lineTo(0, 4.2); tri.lineTo(-w / 2 - 0.8, 0);
    const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: len + 1.5, bevelEnabled: false }), m.roof);
    roof.position.set(0, h, -len / 2 - 0.75);
    g.add(roof);
    for (let z = -len / 2 + 8; z < len / 2 - 4; z += 12) { box(g, m.black, 1.2, 1.8, 1.2, -GAP * 0.9, h + 2.6, z); box(g, m.black, 1.2, 1.8, 1.2, GAP * 0.9, h + 2.6, z + 6); }
    // darkness inside (seen through the doors)
    box(g, m.dark, w - 1, h - 0.3, len - 1, 0, h / 2, 0.2);
    parent.add(g);
  }

  waterTower(parent, u, v) {
    const m = mats();
    const g = new THREE.Group();
    g.position.set(this.x(v), -0.55, u);
    for (const [x, z] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) cyl(g, m.wood, 0.22, 0.28, 7, x, 3.5, z, 8);
    cyl(g, m.tank, 2.8, 2.8, 3.4, 0, 8.7, 0, 24);
    for (const y of [7.4, 10.0]) cyl(g, m.black, 2.86, 2.86, 0.18, 0, y, 0, 24);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(3.1, 1.6, 24), m.roof); cone.position.y = 11.2; g.add(cone);
    // spout swinging out over the nearest siding
    const spout = cyl(g, m.black, 0.25, 0.25, 4.5, -this.side * 2.6, 7.8, 0, 10);
    spout.rotation.z = this.side * Math.PI / 2.4;
    parent.add(g);
  }

  coalStage(parent, u, v) {
    const m = mats();
    const g = new THREE.Group();
    g.position.set(this.x(v), -0.55, u);
    box(g, m.stone, 6, 2.6, 12, 0, 1.3, 0);
    box(g, m.wood, 6.4, 0.25, 12.4, 0, 2.7, 0);
    for (let i = 0; i < 26; i++) {
      const c = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7 + Math.random() * 0.5), m.coal);
      c.position.set((Math.random() - 0.5) * 4.4, 3.1 + Math.random() * 0.6, (Math.random() - 0.5) * 10);
      g.add(c);
    }
    parent.add(g);
  }

  signalBox(parent, u, v) {
    const m = mats();
    const g = new THREE.Group();
    g.position.set(this.x(v) + this.side * 2.5, -0.55, u);
    box(g, m.brick, 4, 3, 7, 0, 1.5, 0);
    box(g, m.cream, 4.2, 2.6, 7.2, 0, 4.3, 0);
    for (const s of [-1, 1]) box(g, m.glass, 0.1, 1.6, 6.2, s * 2.12, 4.4, 0);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.7071, 1, 4).rotateY(Math.PI / 4), m.green);
    roof.scale.set(5.6, 1.8, 8.4); roof.position.y = 6.5;
    g.add(roof);
    parent.add(g);
  }

  // a stack of shipping containers waiting to go on a train
  containers(parent, r, u, v) {
    const cols = [0xd23c3c, 0x2c6db0, 0xe3a21a, 0x2f8f5a, 0xe9e2d0, 0x8e5bd6];
    const height = [0, 0, 0]; // how high each pile is (a container only goes on top of another)
    for (let row = 0; row < 3; row++) for (let k = 0; k < 3 - (row === 2 ? 1 : 0); k++) {
      if (height[k] < row || (row > 0 && r() < 0.3)) continue;
      height[k]++;
      box(parent, contMat(cols[Math.floor(r() * cols.length)]), 2.5, 2.6, 6.1, this.x(v + k * 2.8), 0.75 + row * 2.62, u);
    }
  }

  crates(parent, r, u, v) {
    const m = mats();
    for (let i = 0; i < 9; i++) {
      const s = 0.9 + r() * 0.5;
      box(parent, m.wood, s, s, s, this.x(v + (r() - 0.5) * 6), -0.55 + s / 2, u + (r() - 0.5) * 8, r());
    }
    for (let i = 0; i < 4; i++) box(parent, m.wood, 1.2, 1.2, 1.2, this.x(v + 1 + i * 0.3), 0.65, u + 4 + i * 0.1, r() * 0.3); // a second layer
  }

  hut(parent, u, v) {
    const m = mats();
    const g = new THREE.Group();
    g.position.set(this.x(v), -0.55, u);
    box(g, m.cream, 6, 3.2, 8, 0, 1.6, 0);
    box(g, m.brickDark, 0.1, 2.2, 1.1, -this.side * 3.02, 1.1, 1.5); // door
    box(g, m.glass, 0.1, 1.1, 1.5, -this.side * 3.02, 2.0, -2); // window
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.7071, 1, 4).rotateY(Math.PI / 4), m.red);
    roof.scale.set(7.2, 2.2, 9.2); roof.position.y = 4.3;
    g.add(roof);
    cyl(g, m.black, 0.25, 0.25, 1.6, 1.5, 5, 2.5, 8); // chimney
    parent.add(g);
  }

  lampPost(parent, u, v) {
    const m = mats();
    cyl(parent, m.black, 0.1, 0.14, 6.6, this.x(v), 2.75, u, 8);
    box(parent, m.lamp, 0.8, 0.3, 0.8, this.x(v), 6.1, u);
    const h = new THREE.Sprite(m.halo);
    h.position.set(this.x(v), 5.9, u); h.scale.setScalar(3.4);
    parent.add(h);
  }

  // world position -> yard coordinates
  local(x, z) {
    const dx = x - this.p.x, dz = z - this.p.z;
    return { u: dx * this.t.x + dz * this.t.z, v: dx * this.lat.x + dz * this.lat.z };
  }

  // how far outside the yard rectangle (0 inside); the strip by the main line counts as inside
  outside(x, z) {
    const { u, v } = this.local(x, z);
    const du = Math.max(0, Math.abs(u) - U), dv = Math.max(0, v - W, 3 - v);
    return Math.hypot(du, dv);
  }

  update(dt, train) {
    this.updateWash(dt, train);
    this.updateHouse(dt, train);
    // turntable: turn half way round, pause, repeat
    if (this.ttPause > 0) this.ttPause -= dt;
    else {
      this.ttAngle += dt * 0.35; this.ttTurned = (this.ttTurned ?? 0) + dt * 0.35;
      if (this.ttTurned >= Math.PI) { this.ttTurned = 0; this.ttPause = 4; }
      this.ttDeck.rotation.y = this.ttAngle;
    }
    // shunter: trundle up and down the siding, pausing at each end
    const sh = this.shunter;
    sh.t += dt;
    const cycle = 26, k = (sh.t % cycle) / cycle;
    const pos = k < 0.4 ? smooth(0, 0.4, k) : k < 0.5 ? 1 : k < 0.9 ? 1 - smooth(0.5, 0.9, k) : 0;
    const prevZ = this.shunterGroup.position.z;
    this.shunterGroup.position.z = mix(leadU(vOf(2)) + 22, BUFFER2_U - 32, pos);
    const ds = this.shunterGroup.position.z - prevZ;
    for (const c of [sh.loco, sh.tender]) for (const w of c.wheels) w.mesh.rotation.x += ds / w.r;
  }

  dispose() {
    this.scene.remove(this.group);
    this.sprayGeo.dispose(); this.bubGeo.dispose();
    this.shutters[0].geometry.dispose();
    for (const o of [this.statics, this.ttGroup, this.wash]) o.traverse((c) => { if (c.isMesh) c.geometry.dispose(); });
  }
}

export class DepotManager {
  constructor(scene, net) {
    this.scene = scene; this.net = net; this.list = new Set(); this.count = 0;
    // after dark, real lights shine at the nearest depot: a fixed few, moved to wherever the train is
    // (adding and removing lights would make three.js recompile shaders, and each one costs a bit)
    this.lamps = [0, 1, 2, 3].map(() => { const l = new THREE.PointLight(0xffffff, 0, 30, 1.2); scene.add(l); return l; });
  }

  // Build a depot beside a depot edge, on whichever side is clear of other track. By the sea it
  // always goes on the land side, and not at all if the yard (and the ground blending into it)
  // would reach into the water.
  create(edge) {
    const d = edge.length / 2, p = edge.pointAt(d, new V3()), t = edge.tangentAt(d, new V3()); t.y = 0; t.normalize();
    let sides = edge.depotSide ? [edge.depotSide] : this.count % 2 ? [1, -1] : [-1, 1]; // (planned track: the plan says which side)
    const sea = (side) => { // how close the yard comes to the sea (coast distance: > 0 is the sea), or -Infinity inland
      let most = -Infinity;
      for (let u = -U - 40; u <= U + 40; u += 20) for (let v = 0; v <= W + 40; v += 17) {
        const x = p.x + t.x * u + t.z * v * side, z = p.z + t.z * u - t.x * v * side, bw = biomeWeights(x, z);
        if (bw.ocean) most = Math.max(most, coastDistance(bw.ocean, x, z));
      }
      return most;
    };
    const seaBy = new Map(sides.map((s) => [s, sea(s)]));
    if (sides.some((s) => seaBy.get(s) > -Infinity)) sides = sides.filter((s) => seaBy.get(s) < -8).sort((a, b) => seaBy.get(a) - seaBy.get(b));
    for (const side of sides) {
      const lat = new V3(t.z, 0, -t.x).multiplyScalar(side);
      let clear = true;
      for (let u = -U - 20; clear && u <= U + 20; u += 12) for (let v = 14; clear && v <= W + 20; v += 12) {
        const x = p.x + t.x * u + lat.x * v, z = p.z + t.z * u + lat.z * v;
        if (this.net.nearest(x, z, 10)) clear = false;
      }
      if (!clear) continue;
      const dp = new Depot(this.scene, edge, side, edge.depotSeed !== undefined ? edge.depotSeed >>> 0 : 5000 + this.count * 7919);
      this.count++;
      edge.depot = dp;
      this.list.add(dp);
      return dp;
    }
    return null;
  }

  remove(dp) { dp.dispose(); this.list.delete(dp); dp.edge.depot = null; }

  // New track that runs through a depot's yard removes the depot, when it's far off, out of sight.
  // One in sight stays (and the train may be in it: taking its yard away would leave the train
  // running on track that isn't there), and the new track squeezes past it as best it can.
  checkEdge(e, trainPos) {
    const v = new V3();
    for (const dp of [...this.list]) {
      if (dp.edge === e || e.yard === dp) continue;
      if (trainPos && dp.outside(trainPos.x, trainPos.z) < 1000) continue;
      for (let d = 0; d <= e.length; d += 6) {
        e.pointAt(d, v);
        if (dp.outside(v.x, v.z) < 8) { this.remove(dp); return dp; }
      }
    }
    return null;
  }

  // Flatten the ground for the yard.
  flatten(x, z, h) {
    for (const dp of this.list) {
      const o = dp.outside(x, z);
      const reach = dp.bank && h < dp.bed ? 2 + (dp.bed - h) * 2 : 40; // a bank about 1 in 2, or a gentle 40 m
      if (o < reach) h = mix(dp.bed, h, smooth(0, reach, o));
    }
    return h;
  }

  outside(x, z) { let o = Infinity; for (const dp of this.list) o = Math.min(o, dp.outside(x, z)); return o; }

  near(x, z, pad) { for (const dp of this.list) if (dp.outside(x, z) < pad) return dp; return null; }

  update(dt, pos, train, lights = 0) {
    let nearest = null;
    for (const dp of this.list) {
      if (dp.p.distanceTo(pos) < 700) dp.update(dt, train);
      if (!nearest || dp.washPoint.distanceToSquared(pos) < nearest.washPoint.distanceToSquared(pos)) nearest = dp;
    }
    const spots = nearest?.lightSpots() ?? [];
    this.lamps.forEach((l, i) => {
      const sp = spots[i];
      l.intensity = sp ? 40 * lights * (sp[4] ?? 1) : 0;
      if (sp) { nearest.at(sp[0], sp[1], sp[2], l.position); l.color.setHex(sp[3]); }
    });
  }

  // where the brushes are in the train washes near pos (for cleaning the train)
  washPoints(pos) { return [...this.list].filter((dp) => dp.visit?.choice === 'wash' && dp.washPoint.distanceTo(pos) < 300).map((dp) => dp.washPoint); }
}
