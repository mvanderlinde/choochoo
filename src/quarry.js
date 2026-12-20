import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { coloredGeo } from './flora.js';
import { textTexture, puffTexture, glowTexture } from './textures.js';
import { nightGlow } from './daynight.js';
import { smooth, mix, mulberry32 } from './noise.js';
import { quarrySites } from './biomes.js';

// The quarry biome's busy bits. The land itself (open pits, stepped walls, the level pads for the
// work sites) comes from heights.js, and the sand and gravel heaps from flora.js. Here are the work
// sites on the pads: dump trucks drive round a haul road between an excavator, which loads each one
// with three bucketfuls of rock, and the far end, where they back up ("beep... beep...") with a
// worker waving them in, and tip the rocks into a crusher (whose conveyor carries the gravel up onto
// a great heap) or onto a big heap that a bulldozer pushes up. Construction workers in hard hats and
// hi-vis potter about. Sites are built as the train comes near and taken away again behind it.
// The quarry's station has site cabins and heaps round it instead of a town.
//
// A site is laid out in its own coordinates: u along it, w across it. All the models are placed by
// position and heading in the world.

const V3 = THREE.Vector3;
const DEG = Math.PI / 180;
export const QUARRY_NAMES = ['Rocky Quarry', 'Pebble Pit', 'Boulder Junction', 'Gravel Gulch', 'Digger Dell', 'Granite Hill',
  'Rumble Rock', 'Stony Bottom', 'Dumper Dale', 'Big Dig', 'Clatter Quarry', 'Bucket Hill', 'Pebbleton', 'Chalky Cliffs'];
const LANE = 2.5, LOOP_R = 8;                // trucks keep to their own side of the haul road, and turn round in loops
const NEAR = 700, FAR = 900;                  // sites are built within NEAR of the train, and taken away beyond FAR

// little 2D vector helpers in (u, w)
const P2 = (u, w, y) => ({ u, w, y });
const add2 = (a, b, k = 1) => ({ u: a.u + b.u * k, w: a.w + b.w * k, y: a.y });
const sub2 = (a, b) => ({ u: a.u - b.u, w: a.w - b.w });
const norm2 = (a) => { const l = Math.hypot(a.u, a.w) || 1; return { u: a.u / l, w: a.w / l }; };
const rt2 = (d) => ({ u: d.w, w: -d.u }); // "right" of a heading in the layout (away from the line, for the top loop)

// ---------- models ----------
const YELLOW = 0xf2b705, ORANGE = 0xf08a24, DARK = 0x2e2e2e, TYRE = 0x1c1c1c, STEEL = 0x6b7078, GLASS = 0x2b3d52, GREY = 0x4a4a4a;
const ROCKS = [0x9a8f82, 0x857a6d, 0xaea392, 0x7a6f63];
const box = (w, h, d, x, y, z, c) => coloredGeo(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cyl = (r1, r2, h, x, y, z, c, seg = 10) => coloredGeo(new THREE.CylinderGeometry(r1, r2, h, seg).translate(x, y, z), c);
const blob = (r, x, y, z, c) => coloredGeo(new THREE.IcosahedronGeometry(r, 0).translate(x, y, z), c);

let M = null;
function mats() {
  if (M) return M;
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#2b2b2b'; g.fillRect(0, 0, 32, 64);
  g.fillStyle = '#8f877c'; for (let y = 0; y < 64; y += 16) g.fillRect(2, y, 28, 6); // lumps of gravel riding up the belt
  const belt = new THREE.CanvasTexture(c);
  belt.wrapS = belt.wrapT = THREE.RepeatWrapping;
  belt.colorSpace = THREE.SRGBColorSpace;
  M = {
    body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }),
    bucket: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide }),
    rock: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }),
    glass: nightGlow(new THREE.MeshStandardMaterial({ color: 0x9fc3e6, emissive: 0xffc86a, roughness: 0.3 }), 'emissiveIntensity', 1.4),
    lamp: nightGlow(new THREE.MeshStandardMaterial({ color: 0xfff6d0, emissive: 0xfff0c0 }), 'emissiveIntensity', 3),
    halo: nightGlow(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xfff0c8, transparent: true, depthWrite: false }), 'opacity', 0.8),
    belt: new THREE.MeshStandardMaterial({ map: belt, roughness: 0.9 }),
    sign: new THREE.MeshBasicMaterial({ map: textTexture('BIG TRUCKS!', '#1d1d1d', '#ffd23f') }),
    office: new THREE.MeshBasicMaterial({ map: textTexture('Site Office', '#ffffff', '#2f6db5') }),
    puff: puffTexture(),
  };
  return M;
}

// a heap of lumpy rocks, w wide and l long, h high (base at y = 0)
function rockHeap(rand, w, l, h, n, x0 = 0, y0 = 0, z0 = 0) {
  const parts = [];
  for (let i = 0; i < n; i++) {
    const x = (rand() - 0.5) * w, z = (rand() - 0.5) * l;
    const k = 1 - Math.max(Math.abs(x) / (w / 2), Math.abs(z) / (l / 2)) ** 2;
    parts.push(blob(0.3 + rand() * 0.35, x0 + x, y0 + k * h * (0.6 + rand() * 0.4), z0 + z, ROCKS[i % ROCKS.length]));
  }
  return mergeGeometries(parts);
}

// The big dump truck (+z forward): body, two axles of huge wheels, and the tipping bed.
const truckGeoCache = new Map();
function truckGeos(color) {
  if (truckGeoCache.has(color)) return truckGeoCache.get(color);
  const body = mergeGeometries([
    box(1.6, 0.7, 7.6, 0, 1.35, -0.2, DARK),                // chassis
    box(3.2, 1.3, 1.9, 0, 2.35, 3.55, color),              // engine deck
    box(2.9, 1.1, 0.15, 0, 2.2, 4.55, DARK),               // grille
    box(3.6, 0.35, 0.5, 0, 1.25, 4.55, DARK),              // bumper
    box(1.35, 1.6, 1.6, -0.9, 3.8, 3.4, color),            // cab
    box(1.38, 0.7, 1.63, -0.9, 4.05, 3.4, GLASS),          // its windows
    cyl(0.12, 0.12, 1.8, 0.95, 3.9, 2.9, DARK, 8),         // exhaust stack
    box(1.1, 0.15, 2.6, 1.65, 2.25, 2.7, color), box(1.1, 0.15, 2.6, -1.65, 2.25, 2.7, color), // mudguards
    box(0.12, 1.6, 0.6, 1.9, 1.7, 4.3, DARK),              // ladder up to the deck
  ]);
  const tyre = (x, w) => [
    coloredGeo(new THREE.CylinderGeometry(1.05, 1.05, w, 18).rotateZ(Math.PI / 2).translate(x, 0, 0), TYRE),
    coloredGeo(new THREE.CylinderGeometry(0.5, 0.5, w + 0.05, 10).rotateZ(Math.PI / 2).translate(x, 0, 0), color),
    box(w + 0.1, 0.22, 0.75, x, 0, 0, DARK), // (so you can see the wheels going round)
  ];
  const front = mergeGeometries([...tyre(1.6, 0.8), ...tyre(-1.6, 0.8)]);
  const rear = mergeGeometries([...tyre(1.45, 1.3), ...tyre(-1.45, 1.3)]);
  const ribs = [1.4, 3.7, 6.0].flatMap((z) => [box(0.25, 1.7, 0.22, 1.86, 0.95, z, GREY), box(0.25, 1.7, 0.22, -1.86, 0.95, z, GREY)]);
  const bed = mergeGeometries([ // (hinged at its back end)
    box(3.7, 0.3, 7.4, 0, 0.15, 3.7, color),
    box(0.2, 1.8, 7.4, 1.75, 1.0, 3.7, color), box(0.2, 1.8, 7.4, -1.75, 1.0, 3.7, color),
    box(3.7, 2.2, 0.25, 0, 1.2, 7.4, color),
    box(3.7, 0.2, 1.7, 0, 2.2, 8.2, color),                // canopy over the cab
    ...ribs,
  ]);
  const lamps = mergeGeometries([box(0.55, 0.35, 0.1, 1.15, 2.4, 4.64, 0xffffff), box(0.55, 0.35, 0.1, -1.15, 2.4, 4.64, 0xffffff)]);
  const out = { body, front, rear, bed, lamps };
  for (const g of Object.values(out)) g.userData.shared = true; // (shared by every truck)
  truckGeoCache.set(color, out);
  return out;
}

class Truck {
  constructor(scene, color, rand) {
    const m = mats(), geo = truckGeos(color);
    const g = this.group = new THREE.Group();
    const mesh = (geo, mat, parent = g) => { const o = new THREE.Mesh(geo, mat); o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
    mesh(geo.body, m.body);
    mesh(geo.lamps, m.lamp).castShadow = false;
    this.axles = [[2.7, geo.front], [-2.0, geo.rear]].map(([z, gg]) => {
      const a = new THREE.Group(); a.position.set(0, 1.05, z); g.add(a); mesh(gg, m.body, a); return a;
    });
    this.bed = new THREE.Group(); this.bed.position.set(0, 2.45, -4.2); g.add(this.bed);
    mesh(geo.bed, m.body, this.bed);
    this.loadGeo = rockHeap(rand, 3.0, 6.2, 1.5, 30);
    this.loadMesh = mesh(this.loadGeo, m.rock, this.bed);
    this.loadBase = new V3(0, 0.35, 3.7);
    this.loadMesh.position.copy(this.loadBase);
    scene.add(g);
    this.v = 0; this.state = 'drive'; this.load = 0; this.loaded = false;
    this.tip = 0; this.timer = 0; this.spurS = 0; this.beepT = 0;
  }
  setLoad(k) {
    this.load = k;
    this.loadMesh.visible = k > 0.02;
    this.loadMesh.scale.set(1, Math.max(0.2, k), 1);
  }
  dispose() { this.group.removeFromParent(); this.loadGeo.dispose(); }
}

// The excavator (+z forward): tracks, then the house (swings round), boom, stick and bucket.
function excavatorGeos() {
  return {
    base: mergeGeometries([
      box(0.95, 1.0, 4.8, 1.45, 0.5, 0, DARK), box(0.95, 1.0, 4.8, -1.45, 0.5, 0, DARK),
      box(1.9, 0.5, 2.4, 0, 1.0, 0, STEEL),
    ]),
    house: mergeGeometries([
      box(2.9, 1.3, 3.3, 0, 0.65, -0.35, YELLOW),
      box(2.9, 1.0, 0.9, 0, 0.55, -2.3, GREY),           // counterweight
      box(1.05, 1.55, 1.4, -0.9, 2.05, 0.75, YELLOW),    // cab
      box(1.08, 0.75, 1.43, -0.9, 2.25, 0.75, GLASS),
      cyl(0.1, 0.1, 1.2, 0.9, 1.8, -1.3, DARK, 8),       // exhaust
    ]),
    boom: mergeGeometries([box(0.55, 0.7, 5.4, 0, 0, 2.7, YELLOW), box(0.22, 0.22, 3.2, 0, -0.5, 1.7, STEEL)]),
    stick: mergeGeometries([box(0.45, 0.55, 3.4, 0, 0, 1.7, YELLOW), box(0.18, 0.18, 2.4, 0, 0.45, 1.3, STEEL)]),
    // an open scoop (cup facing local +y) with teeth along its lip
    bucket: mergeGeometries([
      coloredGeo(new THREE.CylinderGeometry(0.62, 0.62, 1.4, 12, 1, true, Math.PI, Math.PI).rotateZ(Math.PI / 2).translate(0, 0, 0.45), DARK),
      coloredGeo(new THREE.CircleGeometry(0.62, 10, Math.PI, Math.PI).rotateY(Math.PI / 2).translate(0.7, 0, 0.45), DARK),
      coloredGeo(new THREE.CircleGeometry(0.62, 10, Math.PI, Math.PI).rotateY(Math.PI / 2).translate(-0.7, 0, 0.45), DARK),
      box(0.3, 0.5, 0.3, 0, 0.1, 0, YELLOW),
      ...[-0.5, -0.17, 0.17, 0.5].map((x) => box(0.14, 0.12, 0.3, x, 0, 1.17, 0xbdbdbd)),
    ]),
  };
}
let EXC = null;

const POSE = {
  faceUp: { boom: 0.7, stick: 1.2, bucket: 0 },
  faceDown: { boom: 0.15, stick: 1.95, bucket: 1.0 },
  truckUp: { boom: 0.95, stick: 1.35, bucket: 0 },
  truckDump: { boom: 0.95, stick: 1.35, bucket: 2.3 },
};
const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

class Excavator {
  constructor(scene, pos, baseYaw, truckYaw, rand) {
    EXC ??= excavatorGeos();
    const m = mats();
    const g = this.group = new THREE.Group();
    g.position.copy(pos); g.rotation.y = baseYaw;
    const mesh = (geo, mat, parent) => { const o = new THREE.Mesh(geo, mat); o.castShadow = o.receiveShadow = true; parent.add(o); return o; };
    mesh(EXC.base, m.body, g);
    this.house = new THREE.Group(); this.house.position.y = 1.25; g.add(this.house);
    mesh(EXC.house, m.body, this.house);
    this.boom = new THREE.Group(); this.boom.position.set(0.35, 1.3, 1.0); this.house.add(this.boom);
    mesh(EXC.boom, m.body, this.boom);
    this.stick = new THREE.Group(); this.stick.position.set(0, 0, 5.4); this.boom.add(this.stick);
    mesh(EXC.stick, m.body, this.stick);
    this.bucket = new THREE.Group(); this.bucket.position.set(0, 0, 3.4); this.stick.add(this.bucket);
    mesh(EXC.bucket, m.bucket, this.bucket);
    this.scoopGeo = rockHeap(rand, 0.9, 0.7, 0.45, 7);
    this.scoop = mesh(this.scoopGeo, m.rock, this.bucket);
    this.scoop.position.set(0, -0.25, 0.45);
    this.scoop.visible = false;
    scene.add(g);
    this.baseYaw = baseYaw;
    this.yaws = { dig: baseYaw + 0.45, spoil: baseYaw - 0.75, truck: truckYaw };
    this.pose = { yaw: this.yaws.dig, ...POSE.faceUp };
    this.moves = [];
    this.apply();
  }
  to(target, yaw, dur, fn) { this.moves.push({ to: { ...target, yaw }, dur, fn }); }
  apply() {
    const p = this.pose;
    this.house.rotation.y = wrapA(p.yaw - this.baseYaw);
    this.boom.rotation.x = -p.boom;
    this.stick.rotation.x = p.stick;
    this.bucket.rotation.x = p.bucket + p.boom - p.stick; // (bucket: 0 = level, more = tipped forward)
  }
  // next: dig a scoop, then tip it into the truck waiting there (or onto the heap beside, if there isn't one)
  plan(q) {
    const y = this.yaws;
    this.to(POSE.faceDown, y.dig, 1.5, () => q.puff(this.bucketPos(), 3, 0.5));
    this.to(POSE.faceUp, y.dig, 1.2, () => { this.scoop.visible = true; });
    this.moves.push({ decide: true });
  }
  bucketPos() { return this.bucket.getWorldPosition(new V3()); }
  update(dt, q) {
    if (!this.moves.length) this.plan(q);
    const mv = this.moves[0];
    if (mv.decide) {
      this.moves.shift();
      const truck = q.trucks.find((k) => k.state === 'wait');
      const y = this.yaws;
      if (truck) {
        this.to(POSE.truckUp, y.truck, 2.2);
        this.to(POSE.truckDump, y.truck, 0.9, () => { this.scoop.visible = false; truck.setLoad(Math.min(1, truck.load + 0.34)); q.puff(this.bucketPos().setY(truck.group.position.y + 4), 3, 0.4); q.sounds.push(['clunk', truck.group.position]); });
        this.to(POSE.truckUp, y.truck, 0.6);
        this.to(POSE.faceUp, y.dig, 2.2);
      } else {
        this.to(POSE.faceUp, y.spoil, 1.6);
        this.to({ ...POSE.faceUp, bucket: 2.1 }, y.spoil, 0.8, () => { this.scoop.visible = false; q.puff(this.bucketPos().setY(this.group.position.y + 1), 3, 0.4); });
        this.to(POSE.faceUp, y.spoil, 0.5);
        this.to(POSE.faceUp, y.dig, 1.6);
      }
      return;
    }
    mv.from ??= { ...this.pose };
    mv.t = (mv.t ?? 0) + dt / mv.dur;
    const k = smooth(0, 1, Math.min(1, mv.t)), f = mv.from, to = mv.to;
    this.pose = {
      yaw: f.yaw + wrapA(to.yaw - f.yaw) * k,
      boom: mix(f.boom, to.boom, k), stick: mix(f.stick, to.stick, k), bucket: mix(f.bucket, to.bucket, k),
    };
    this.apply();
    if (mv.t >= 1) { this.moves.shift(); mv.fn?.(); }
  }
  dispose() { this.group.removeFromParent(); this.scoopGeo.dispose(); }
}


// The bulldozer (+z forward), pushing a heap up: forward with its blade down, then back again.
function dozerGeo() {
  return mergeGeometries([
    box(0.8, 0.9, 3.6, 1.2, 0.45, 0, DARK), box(0.8, 0.9, 3.6, -1.2, 0.45, 0, DARK),
    box(1.8, 1.1, 3.2, 0, 1.4, -0.2, YELLOW),                  // engine and body
    box(1.5, 1.4, 1.4, 0, 2.65, -0.9, YELLOW),                 // cab
    box(1.52, 0.7, 1.42, 0, 2.85, -0.9, GLASS),
    cyl(0.09, 0.09, 1.0, 0.5, 2.3, 0.9, DARK, 8),              // exhaust
    box(3.6, 1.3, 0.25, 0, 0.75, 2.4, 0xd9a000),                // blade
    box(0.2, 0.2, 1.4, 1.0, 0.9, 1.6, STEEL), box(0.2, 0.2, 1.4, -1.0, 0.9, 1.6, STEEL), // its arms
    box(0.25, 1.0, 0.25, 0, 0.6, -2.1, STEEL),                  // ripper at the back
  ]);
}
let DOZER = null;

class Bulldozer {
  // heap: where the heap is (world), dir: the way it pushes (world, unit), near/far: how close it gets
  constructor(scene, heap, dir, near, far, y) {
    DOZER ??= dozerGeo();
    this.mesh = new THREE.Mesh(DOZER, mats().body);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    this.heap = heap; this.dir = dir; this.near = near; this.far = far; this.y = y;
    this.d = far; this.state = 'push'; this.wait = 0;
    this.mesh.rotation.y = Math.atan2(dir.x, dir.z);
    this.place();
  }
  place() { this.mesh.position.copy(this.heap).addScaledVector(this.dir, -this.d).setY(this.y); }
  update(dt, q) {
    if (this.wait > 0) { this.wait -= dt; return; }
    if (this.state === 'push') {
      this.d = Math.max(this.near, this.d - 1.8 * dt);
      if (this.d <= this.near) { this.state = 'back'; this.wait = 0.8; q.puff(this.heap.clone().addScaledVector(this.dir, -this.near + 2.5).setY(this.y + 1), 3.5, 0.5); }
    } else {
      this.d = Math.min(this.far, this.d + 2.6 * dt);
      if (this.d >= this.far) { this.state = 'push'; this.wait = 1.2; }
    }
    this.place();
  }
  dispose() { this.mesh.removeFromParent(); }
}

// a site office cabin (blue, or white), windows on its front (-z), in a list of geometries for merging
function cabin(body, glass, col) {
  body.push(box(7.6, 2.8, 3.2, 0, 1.4, 0, col), box(7.8, 0.2, 3.4, 0, 2.9, 0, GREY), box(0.9, 1.9, 0.08, 2.6, 0.95, -1.62, 0x8a5a32));
  for (const x of [-2.2, 0.2]) glass.push(box(1.6, 0.9, 0.08, x, 1.7, -1.62, 0xffffff));
}
const coneGeo = () => mergeGeometries([cyl(0.04, 0.3, 0.75, 0, 0.42, 0, 0xff6a00, 10), cyl(0.2, 0.24, 0.14, 0, 0.42, 0, 0xffffff, 10), box(0.7, 0.06, 0.7, 0, 0.03, 0, 0xff6a00)]);

// ---------- a work site ----------
class WorkSite {
  constructor(scene, site, y, Person) {
    this.site = site; this.scene = scene;
    this.rand = mulberry32(site.seed);
    this.o = new V3(site.x, y, site.z);
    this.t = new V3(Math.cos(site.a), 0, Math.sin(site.a));
    this.p = new V3(-this.t.z, 0, this.t.x);
    this.y0 = y;
    this.build(Person);
  }

  world(u, w, y = this.y0, out = new V3()) {
    return out.set(this.o.x + this.t.x * u + this.p.x * w, y, this.o.z + this.t.z * u + this.p.z * w);
  }
  vec(d) { return new V3(this.t.x * d.u + this.p.x * d.w, 0, this.t.z * d.u + this.p.z * d.w); } // a layout direction in the world
  yawOf(d) { const v = this.vec(d); return Math.atan2(v.x, v.z); }

  build(Person) {
    const m = mats(), rand = this.rand, scene = this.scene, y0 = this.y0;
    this.group = new THREE.Group();
    const W = (q, y = q.y ?? y0) => this.world(q.u, q.w, y);

    // The trucks' circuit: along the haul road on one side, round a loop by the excavator, back
    // along the other side, round a loop at the tipping end, and so on.
    const A = P2(-8, 0, y0), B = P2(8, 0, y0), road = [A, P2(0, 0, y0), B];
    const dT = { u: -1, w: 0 }, dB = { u: 1, w: 0 };
    const lane = (pts) => pts.map((q, i) => {
      const d = norm2(sub2(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
      return add2(q, rt2(d), LANE);
    });
    const loop = (at, dir) => {
      const c = add2(at, dir, LOOP_R + 1), rt = rt2(dir), pts = [];
      for (let a = -60; a <= 240; a += 30) pts.push(add2(add2(c, rt, LOOP_R * Math.cos(a * DEG)), dir, LOOP_R * Math.sin(a * DEG)));
      return { pts, centre: c, front: add2(c, dir, LOOP_R) };
    };
    const bottom = loop(B, dB), top = loop(A, dT);
    const circuit = [...lane(road), ...bottom.pts, ...lane([...road].reverse()), ...top.pts];
    this.curve = new THREE.CatmullRomCurve3(circuit.map((q) => W(q)), true, 'centripetal');
    this.curve.arcLengthDivisions = 600;
    this.L = this.curve.getLength();
    const sOf = (q) => {
      const target = W(q), p = new V3();
      let best = Infinity, s = 0;
      for (let i = 0; i < 600; i++) { this.curve.getPointAt(i / 600, p); const d = p.distanceToSquared(target); if (d < best) { best = d; s = i / 600 * this.L; } }
      return s;
    };
    this.sDump = sOf(top.front);
    this.sLoad = sOf(bottom.front);

    // at the tipping end, trucks back up out of the loop into a bay
    const rT = rt2(dT), P0 = top.front;
    const spur = [P0, add2(add2(P0, rT, 3), dT, 0.8), add2(add2(P0, rT, 4.6), dT, 5), add2(add2(P0, rT, 5), dT, 10)];
    this.spur = new THREE.CatmullRomCurve3(spur.map((q) => W(q, y0)), false, 'centripetal');
    this.spurLen = this.spur.getLength();
    const bayEnd = spur[3];

    // ----- static stuff, merged -----
    const body = [], rock = [], glass = [], lamps = [];
    const put = (list, geo, q, yaw, y = y0) => { const p = W(q, y); list.push(geo.rotateY(yaw).translate(p.x, p.y, p.z)); };
    const yT = this.yawOf(dT), yR = this.yawOf(rT);
    let heap, push;
    if (this.site.kind === 'crusher') {
      // the hopper (open-topped, full of rocks), the crusher behind it, and a conveyor up onto the gravel heap
      const hopper = add2(bayEnd, dT, 7.4);
      for (const [w, d, x, z] of [[5.4, 0.3, 0, -2.6], [5.4, 0.3, 0, 2.6], [0.3, 5.4, -2.6, 0], [0.3, 5.4, 2.6, 0]]) put(body, box(w, 2.2, d, x, 1.1, z, 0x3d7a4a), hopper, yT);
      put(rock, rockHeap(rand, 4.6, 4.6, 1.2, 26, 0, 0.9, 0), hopper, yT);
      const crusher = add2(hopper, dT, 5.2);
      put(body, box(4, 4.2, 3.6, 0, 2.1, 0, 0x3d7a4a), crusher, yT);
      put(body, box(4.2, 0.4, 3.8, 0, 4.4, 0, GREY), crusher, yT);
      const beltFrom = add2(crusher, rT, 2), beltLen = 15, beltRise = 8.5, beltTilt = Math.atan2(beltRise, beltLen), slope = Math.hypot(beltLen, beltRise);
      const beltMid = add2(beltFrom, rT, beltLen / 2);
      put(body, box(1.8, 0.5, slope, 0, -0.3, 0, GREY).rotateX(-beltTilt).translate(0, 3.6 + beltRise / 2, 0), beltMid, yR);
      for (const k of [0.25, 0.6, 0.9]) {
        const h = 3.6 + beltRise * k;
        for (const x of [0.7, -0.7]) put(body, box(0.25, h, 0.25, x, h / 2, 0, STEEL), add2(beltFrom, rT, beltLen * k), yR);
      }
      this.belt = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.15, slope).rotateX(-beltTilt), m.belt);
      this.belt.position.copy(W(beltMid, y0 + 3.85 + beltRise / 2));
      this.belt.rotation.y = yR;
      this.belt.castShadow = true;
      m.belt.map.repeat.set(1, slope / 2);
      this.group.add(this.belt);
      heap = add2(crusher, rT, 22);
      put(rock, coloredGeo(new THREE.ConeGeometry(10, 11, 14, 3).translate(0, 5.5, 0), 0x9a9389), heap, 0);
      this.beltTop = W(add2(beltFrom, rT, beltLen), y0 + 12.5);
      push = { u: -1, w: 0 }; // (the bulldozer comes at the heap from the middle of the site)
      this.dozer = new Bulldozer(scene, W(heap), this.vec(push), 12.5, 19, y0);
    } else {
      // tipped straight onto a big heap, which a bulldozer pushes up
      heap = add2(bayEnd, dT, 11.5);
      put(rock, coloredGeo(new THREE.ConeGeometry(8.5, 6.5, 14, 3).translate(0, 3.25, 0), 0x958d82), heap, 0);
      put(rock, rockHeap(rand, 7, 7, 2, 30, 0, 0.5, 0), add2(heap, dT, -5), 0);
      push = { u: 0, w: -1 };
      this.dozer = new Bulldozer(scene, W(heap), this.vec(push), 10.5, 17, y0);
    }
    // a site office, a floodlight, and cones round the bay
    const office = { u: 2, w: 15 + rand() * 3 };
    const cab = [], cabGlass = [];
    cabin(cab, cabGlass, rand() < 0.5 ? 0x2f6db5 : 0xf2f2f2);
    for (const g of cab) put(body, g, office, this.yawOf({ u: 0, w: 1 }));
    for (const g of cabGlass) put(glass, g, office, this.yawOf({ u: 0, w: 1 }));
    const tower = { u: -2, w: -15 };
    put(body, box(0.35, 13, 0.35, 0, 6.5, 0, STEEL), tower, 0);
    put(body, box(3, 0.25, 0.6, 0, 13, 0.2, GREY), tower, this.yawOf({ u: 0, w: 1 }));
    put(lamps, box(2.6, 1.1, 0.25, 0, 13.8, 0.5, 0xffffff).rotateX(-0.4), tower, this.yawOf({ u: 0, w: 1 }));
    const halo = new THREE.Sprite(m.halo);
    halo.position.copy(W(add2(tower, { u: 0, w: 1 }, 0.7), y0 + 13.8));
    halo.scale.setScalar(6);
    this.group.add(halo);
    for (const k of [-1, 1]) put(body, coneGeo(), add2(add2(bayEnd, rT, k * 3.4), dT, -2), 0);
    for (const u of [-6, 0, 6]) put(body, coneGeo(), { u, w: 0 }, 0); // (down the middle of the haul road)
    // a few boulders lying about
    for (let i = 0; i < 5; i++) put(rock, rockHeap(rand, 2.5, 2.5, 0.8, 6), { u: (rand() - 0.5) * 40, w: (rand() < 0.5 ? -1 : 1) * (11 + rand() * 6) }, rand() * 6);
    for (const [list, mat, shadow] of [[body, m.body, true], [rock, m.rock, true], [glass, m.glass, false], [lamps, m.lamp, false]]) {
      if (!list.length) continue;
      const mesh = new THREE.Mesh(mergeGeometries(list), mat);
      mesh.castShadow = shadow; mesh.receiveShadow = true;
      mesh.userData.own = true;
      this.group.add(mesh);
      list.forEach((g) => g.dispose());
    }
    scene.add(this.group);

    // ----- the excavator, beside the loading end -----
    const loadP = this.curve.getPointAt(this.sLoad / this.L), loadH = this.curve.getTangentAt(this.sLoad / this.L).setY(0).normalize();
    const bedC = loadP.clone().addScaledVector(loadH, -0.6);
    const out = this.vec(dB);
    const excPos = bedC.clone().addScaledVector(out, 7.3).setY(y0);
    this.excavator = new Excavator(scene, excPos, Math.atan2(out.x, out.z), Math.atan2(-out.x, -out.z), rand);

    // ----- the dump trucks -----
    this.trucks = [YELLOW, ORANGE].map((col, i) => {
      const k = new Truck(scene, col, rand);
      k.s = (this.sLoad + 15 + i * this.L / 2) % this.L;
      k.loaded = this.ahead(this.sLoad, k.s) < this.ahead(this.sLoad, this.sDump);
      k.setLoad(k.loaded ? 1 : 0);
      this.place(k);
      return k;
    });

    // ----- construction workers -----
    const bc = bottom.centre, rB = rt2(dB);
    const crew = [
      { at: [W(add2(add2(bc, dB, 14), rB, 8)), W(add2(add2(bc, dB, 10), rB, 10))], look: excPos },  // watching the digger
      { at: [W(add2(add2(bayEnd, rT, -4.5), dT, 2))], look: W(bayEnd), banksman: true },       // waving the trucks back
      { at: [W(add2(office, { u: 0, w: -1 }, 3.5)), W(add2(office, { u: 1, w: -1 }, 9)), W({ u: -12, w: 12 })] }, // round the office
    ];
    this.workers = crew.map((c, i) => {
      const p = new Person(scene, c.at[0], rand, i === 2 ? '👷‍♀️' : '👷');
      return { p, ...c, i: 0, pause: rand() * 4 };
    });

    // dust clouds (a little pool of them)
    this.puffs = Array.from({ length: 8 }, () => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: m.puff, color: 0xcdbb9c, transparent: true, depthWrite: false }));
      s.visible = false; scene.add(s);
      return { s, life: 1, max: 1 };
    });
    this.sounds = [];
  }

  ahead(from, to) { return ((to - from) % this.L + this.L) % this.L; } // how far along the circuit from one spot to another

  puff(pos, size = 3, rise = 0.5) {
    const f = this.puffs.find((q) => q.life >= q.max) ?? this.puffs[0];
    f.s.position.copy(pos); f.s.visible = true;
    f.life = 0; f.max = 2.2; f.size = size; f.rise = rise;
  }

  inBay(k) { return k.state === 'reverse' || k.state === 'tip' || k.state === 'forward'; }

  // put a truck where it is on the circuit (or in the bay)
  place(k) {
    const g = k.group, p = TMP.d, h = TMP.e;
    if (this.inBay(k)) {
      const f = Math.min(1, k.spurS / this.spurLen);
      this.spur.getPointAt(f, p); this.spur.getTangentAt(f, h).negate(); // (reversing in: the back goes first)
    } else {
      const f = k.s / this.L;
      this.curve.getPointAt(f, p); this.curve.getTangentAt(f, h);
    }
    g.position.copy(p);
    g.lookAt(p.x + h.x, p.y + h.y, p.z + h.z);
  }

  update(dt, train) {
    const ears = train.loco.group.position;
    const vol = (p) => Math.max(0, 1 - p.distanceTo(ears) / 220);
    this.excavator.update(dt, this);
    this.dozer.update(dt, this);
    for (const k of this.trucks) this.updateTruck(k, dt);
    for (const k of this.trucks) this.place(k);
    for (const [kind, p] of this.sounds) if (vol(p) > 0.02) this.sound?.[kind]?.(vol(p));
    this.sounds.length = 0;
    // the conveyor runs, and gravel dust puffs off the top of it now and then
    if (this.belt) {
      mats().belt.map.offset.y = -(performance.now() / 1000 * 0.5 % 1);
      if ((this.beltPuff = (this.beltPuff ?? 0) - dt) <= 0) { this.beltPuff = 2.5; this.puff(this.beltTop, 2.5, 0.3); }
    }
    for (const f of this.puffs) {
      if (f.life >= f.max) { f.s.visible = false; continue; }
      f.life += dt;
      const k = f.life / f.max;
      f.s.scale.setScalar(f.size * (0.6 + k * 1.6));
      f.s.position.y += f.rise * dt;
      f.s.material.opacity = 0.7 * (1 - k);
    }
    // the workers potter about (and wave at the train going by)
    const near = this.o.distanceTo(ears) < 160;
    const backing = this.trucks.some((k) => k.state === 'reverse');
    for (const w of this.workers) {
      const p = w.p;
      if (!p.waypoints.length) {
        p.wave = w.banksman ? backing : near;
        if (w.look) p.facing = Math.atan2(w.look.x - p.group.position.x, w.look.z - p.group.position.z);
        if (w.at.length > 1 && (w.pause -= dt) <= 0) {
          w.i = (w.i + 1) % w.at.length;
          p.wave = false;
          p.walkTo([w.at[w.i]], () => { w.pause = 3 + this.rand() * 5; });
        }
      }
      p.update(dt);
    }
  }

  updateTruck(k, dt) {
    const L = this.L;
    let ds = 0;
    if (k.state === 'drive') {
      // stop behind the truck in front, and at the next stop (the excavator if empty, the bay if full)
      let gap = Infinity;
      for (const o of this.trucks) if (o !== k) {
        const d = this.ahead(k.s, this.inBay(o) ? this.sDump : o.s);
        if (d > 0.01 && d < gap) gap = d;
      }
      const stop = k.loaded ? this.sDump : this.sLoad, toStop = this.ahead(k.s, stop);
      const h0 = this.curve.getTangentAt(k.s / L, TMP.a), h1 = this.curve.getTangentAt(((k.s + 6) % L) / L, TMP.b);
      const vmax = h0.dot(h1) < 0.97 ? 3 : 5.5; // slow round the bends
      const want = Math.min(vmax, Math.sqrt(2 * 1.4 * Math.max(0, toStop - 0.1)), Math.sqrt(2 * 1.4 * Math.max(0, gap - 15)));
      k.v = Math.max(0, k.v + THREE.MathUtils.clamp(want - k.v, -3 * dt, 1.5 * dt));
      ds = Math.min(k.v * dt, toStop);
      k.s = (k.s + ds) % L;
      if (toStop - ds < 0.15 && k.v < 0.5) {
        k.s = stop; k.v = 0;
        if (k.loaded) { k.state = 'reverse'; k.spurS = 0; k.beepT = 0; } else k.state = 'wait';
      }
    } else if (k.state === 'wait') {
      // the excavator fills it up (three bucketfuls), then off it goes with a toot
      if (k.load >= 1 && (k.timer += dt) > 1.2) { k.state = 'drive'; k.loaded = true; k.timer = 0; this.sounds.push(['beep', k.group.position]); }
    } else if (k.state === 'reverse') {
      const s = k.spurS, sp = 2.2 * (0.3 + 0.7 * smooth(0, 2, s) * smooth(this.spurLen, this.spurLen - 2.5, s));
      k.spurS = Math.min(this.spurLen, s + sp * dt);
      ds = -(k.spurS - s);
      if ((k.beepT -= dt) <= 0) { k.beepT = 0.55; this.sounds.push(['reverseBeep', k.group.position]); }
      if (k.spurS >= this.spurLen) { k.state = 'tip'; k.timer = 0; }
    } else if (k.state === 'tip') {
      // up goes the bed, out slide the rocks, and down it comes again
      const t0 = k.timer, t = (k.timer += dt);
      k.bed.rotation.x = -0.95 * smooth(0, 2.4, t) * smooth(6.2, 4.2, t);
      const slide = smooth(1.3, 3.2, t);
      if (k.load > 0) {
        k.loadMesh.position.set(0, k.loadBase.y - slide * 1.2, k.loadBase.z - slide * 6);
        if (t0 < 1.6 && t >= 1.6) this.sounds.push(['rumble', k.group.position]);
        if (t0 < 2.4 && t >= 2.4) {
          const back = TMP.c.set(0, 0, -1).applyQuaternion(k.group.quaternion), p = k.group.position.clone().addScaledVector(back, 7);
          p.y += 2; this.puff(p, 6, 0.8); this.puff(p.addScaledVector(back, 1.5), 5, 1.1);
        }
        if (t >= 3.2) { k.setLoad(0); k.loadMesh.position.copy(k.loadBase); }
      }
      if (t >= 6.2) { k.bed.rotation.x = 0; k.state = 'forward'; k.loaded = false; }
    } else if (k.state === 'forward') {
      const s = k.spurS, sp = 2.6 * (0.3 + 0.7 * smooth(this.spurLen, this.spurLen - 2, s) * smooth(0, 3, s));
      k.spurS = Math.max(0, s - sp * dt);
      ds = s - k.spurS;
      if (k.spurS <= 0) { k.state = 'drive'; k.v = 0.5; }
    }
    for (const a of k.axles) a.rotation.x += ds / 1.05;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.userData.own) o.geometry.dispose(); });
    this.belt?.geometry.dispose();
    for (const k of this.trucks) k.dispose();
    this.excavator.dispose();
    this.dozer.dispose();
    for (const w of this.workers) w.p.dispose();
    for (const f of this.puffs) { f.s.removeFromParent(); f.s.material.dispose(); }
  }
}

// ---------- all the work sites near the train ----------
export class QuarryWorks {
  // ctx: { net, roads, depots, crossings, stations, terrain, Person }
  constructor(scene, ctx) {
    this.scene = scene;
    Object.assign(this, ctx);
    this.active = new Map(); // site -> WorkSite
    this.skip = new WeakSet(); // sites with track, a road or a town in the way
    this.scan = 0;
  }
  // a site only gets going if nothing else has been built across its pad
  clear(s) {
    if (this.net.nearest(s.x, s.z, s.r) || this.roads.near(s.x, s.z, s.r) || this.depots.near(s.x, s.z, s.r)) return false;
    if (this.crossings.blocks(s.x, s.z)) return false;
    for (const st of this.stations.list) if (Math.hypot(s.x - st.trackPos.x, s.z - st.trackPos.z) < st.townR + s.r) return false;
    return true;
  }
  update(dt, train, sound) {
    const pos = train.loco.group.position;
    if ((this.scan -= dt) <= 0) {
      this.scan = 0.5;
      for (const s of quarrySites(pos.x, pos.z)) {
        const d = Math.hypot(s.x - pos.x, s.z - pos.z);
        if (d < NEAR && !this.active.has(s) && !this.skip.has(s)) {
          if (this.clear(s)) this.active.set(s, new WorkSite(this.scene, s, this.terrain.heightAt(s.x, s.z), this.Person));
          else this.skip.add(s);
        }
      }
      for (const [s, ws] of this.active) if (Math.hypot(s.x - pos.x, s.z - pos.z) > FAR) { ws.dispose(); this.active.delete(s); }
    }
    for (const [s, ws] of this.active) {
      if (Math.hypot(s.x - pos.x, s.z - pos.z) > NEAR) continue;
      ws.sound = sound;
      ws.update(dt, train);
    }
  }
}

// ---------- the quarry station ----------
// Site cabins, heaps, a parked dump truck and a "BIG TRUCKS!" sign round the station, instead of a town.
// st: the station (trackPos, t along the line, s towards the platform, townY).
export function buildQuarryStation(st, rand) {
  const m = mats(), g = new THREE.Group();
  const at = (u, v, y = st.townY) => new V3(st.trackPos.x + st.t.x * u + st.s.x * v, y, st.trackPos.z + st.t.z * u + st.s.z * v);
  const yawTo = (du, dv) => { const x = st.t.x * du + st.s.x * dv, z = st.t.z * du + st.s.z * dv; return Math.atan2(x, z); };
  const body = [], rock = [], glass = [];
  const put = (list, geo, u, v, yaw, y = st.townY) => { const p = at(u, v, y); list.push(geo.rotateY(yaw).translate(p.x, p.y, p.z)); };
  // site cabins across the line from the platform, one stacked on top, facing the line
  const face = yawTo(0, -1); // (their windows on -z: towards the line)
  for (const [u, lvl, col] of [[18, 0, 0x2f6db5], [26.5, 0, 0x2f6db5], [18, 1, 0xf2f2f2], [40, 0, 0xf2f2f2]]) {
    const c = [], cg = [];
    cabin(c, cg, col);
    c.forEach((q) => put(body, q, u, -17, face, st.townY + lvl * 2.9));
    cg.forEach((q) => put(glass, q, u, -17, face, st.townY + lvl * 2.9));
  }
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(5, 1), m.office);
  sign.position.copy(at(18, -15.35, st.townY + 6.2)); sign.rotation.y = yawTo(0, 1); // (facing the line)
  g.add(sign);
  // the "BIG TRUCKS!" sign, past the end of the platform
  for (const x of [-2, 2]) put(body, box(0.15, 3.2, 0.15, x, 1.6, 0, STEEL), -30, -9, face);
  for (const flip of [0, Math.PI]) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.2), m.sign);
    s.position.copy(at(-30, -9, st.townY + 2.9));
    s.rotation.y = face + flip;
    s.position.addScaledVector(new V3(Math.sin(face + flip), 0, Math.cos(face + flip)), 0.02);
    g.add(s);
  }
  // heaps of sand and gravel, cones, and a dump truck parked up
  for (const [u, v, r, h, c] of [[-50, -30, 7, 6, 0x9a9389], [-35, -40, 5, 4, 0xd2b47a], [55, -35, 8, 7, 0x9a9389], [-60, 30, 6, 5, 0xd2b47a], [60, 32, 7, 6, 0x9a9389]]) {
    put(rock, coloredGeo(new THREE.ConeGeometry(r, h, 12, 2).translate(0, h / 2, 0), c), u, v, rand() * 6);
  }
  for (let u = -20; u <= 20; u += 8) put(body, coneGeo(), u, -9, 0);
  for (const [list, mat] of [[body, m.body], [rock, m.rock], [glass, m.glass]]) {
    const mesh = new THREE.Mesh(mergeGeometries(list), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    g.add(mesh);
    list.forEach((q) => q.dispose());
  }
  const truck = new Truck(g, YELLOW, rand); // (parked, empty)
  truck.setLoad(0);
  truck.group.position.copy(at(0, -26));
  truck.group.rotation.y = yawTo(1, 0.3);
  return g;
}

const TMP = { a: new V3(), b: new V3(), c: new V3(), d: new V3(), e: new V3() };
