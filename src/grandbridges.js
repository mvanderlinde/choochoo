import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { stoneTexture } from './textures.js';
import { nightGlow } from './daynight.js';

// The grand bridges: big, famous-looking bridges high over a river (with ships going under) or a
// busy highway. Each design is built in the bridge's own frame, with the middle of the bridge at the
// origin: x across the track, y up (0 is the track bed), z along the track. Everything is merged
// into one mesh per material.
//
//   suspension  tall towers and swooping cables, like the Golden Gate
//   cantilever  giant red steel diamonds, like the Forth Bridge
//   towers      stone towers with turrets and walkways up high, like Tower Bridge (over a river, the
//               middle lifts up in two halves to let tall sailing ships through: a drawbridge)
//   arch        a huge steel arch with granite pylons, like Sydney Harbour Bridge
//   stayed      white pylons with fans of cables, like a modern cable-stayed bridge
//   viaduct     a long row of tall stone arches, like the Glenfinnan Viaduct
export const STYLES = ['suspension', 'cantilever', 'towers', 'arch', 'stayed', 'viaduct'];
export const RIVER_STYLES = STYLES;
export const HIGHWAY_STYLES = ['arch', 'stayed', 'viaduct', 'cantilever', 'suspension'];

const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);

let M = null;
function mats() {
  if (M) return M;
  const stone = stoneTexture();
  stone.repeat.set(0.25, 0.25);
  const S = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.1, ...o });
  M = {
    stone: S(0xb5ada0, { map: stone, roughness: 0.95, metalness: 0 }),
    granite: S(0xc9bfae, { map: stone, roughness: 0.95, metalness: 0 }),
    brick: S(0xb0654a, { map: stone, roughness: 0.95, metalness: 0 }),
    orange: S(0xdc5a32),
    red: S(0xb3352a),
    grey: S(0x8a949e, { metalness: 0.3 }),
    white: S(0xf2f2ee),
    blue: S(0x4f86c6),
    navy: S(0x2c4a72),
    slate: S(0x4d5660, { roughness: 0.9 }),
    gold: S(0xd8b040, { metalness: 0.6, roughness: 0.35 }),
    cable: S(0xd8d8d8, { metalness: 0.4 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d2430, roughness: 0.6 }),
    concrete: S(0xa6a39b, { roughness: 0.95, metalness: 0 }),
    rail: S(0xf0f0f0, { roughness: 0.6 }),
    steel: S(0x9aa0aa, { metalness: 0.8, roughness: 0.35 }),
    timber: S(0x6b4a2f, { roughness: 0.9, metalness: 0 }),
    lamp: nightGlow(new THREE.MeshStandardMaterial({ color: 0xfff3c0, emissive: 0xffe08a }), 'emissiveIntensity', 4),
    beacon: nightGlow(new THREE.MeshStandardMaterial({ color: 0x802020, emissive: 0xff2a1a }), 'emissiveIntensity', 5),
  };
  return M;
}

// Collects geometry per material, then merges it.
class Parts {
  constructor() { this.by = new Map(); }
  push(key, geo) {
    if (geo.index) geo = geo.toNonIndexed();
    for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
    let list = this.by.get(key);
    if (!list) this.by.set(key, (list = []));
    list.push(geo);
  }
  // box centred at (x, y, z), with UVs in metres (so stone blocks come out the same size everywhere)
  box(key, x, y, z, sx, sy, sz) {
    const g = new THREE.BoxGeometry(sx, sy, sz), uv = g.attributes.uv;
    const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) uv.setXY(f * 4 + k, uv.getX(f * 4 + k) * dims[f][0], uv.getY(f * 4 + k) * dims[f][1]);
    this.push(key, g.translate(x, y, z));
  }
  // box from y0 up to y1
  post(key, x, z, y0, y1, sx, sz) { if (y1 > y0) this.box(key, x, (y0 + y1) / 2, z, sx, y1 - y0, sz); }
  // a square beam from p to q (w wide, h deep)
  beam(key, p, q, w, h = w) {
    const d = q.clone().sub(p), len = d.length();
    if (len < 1e-3) return;
    const up = Math.abs(d.y / len) > 0.99 ? new V3(1, 0, 0) : UP;
    const m = new THREE.Matrix4().lookAt(p, q, up);
    const g = new THREE.BoxGeometry(w, h, len).applyMatrix4(m).translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
    this.push(key, g);
  }
  // a round tube from p to q
  tube(key, p, q, r, seg = 8) {
    const d = q.clone().sub(p), len = d.length();
    if (len < 1e-3) return;
    const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
    this.push(key, g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2));
  }
  // a chain of tubes (or beams) through the points
  line(key, pts, r, square = false) {
    for (let i = 0; i < pts.length - 1; i++) square ? this.beam(key, pts[i], pts[i + 1], r * 2) : this.tube(key, pts[i], pts[i + 1], r);
  }
  ball(key, x, y, z, r) { this.push(key, new THREE.SphereGeometry(r, 8, 6).translate(x, y, z)); }
  roof(key, x, y, z, w, h, d, seg = 4) { // pyramid (or cone) roof sitting on y
    const g = new THREE.ConeGeometry(0.7071, 1, seg).rotateY(Math.PI / 4).scale(w, h, d).translate(x, y + h / 2, z);
    this.push(key, g);
  }
  // a flat outline in the (z, y) plane, w thick across the track
  wall(key, shape, w) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false, curveSegments: 10 });
    g.rotateY(-Math.PI / 2).translate(w / 2, 0, 0);
    this.push(key, g);
  }
  // move everything built so far
  shift(x, y, z) { for (const list of this.by.values()) for (const g of list) g.translate(x, y, z); }
  build() {
    const m = mats(), group = new THREE.Group();
    for (const [key, list] of this.by) {
      const mesh = new THREE.Mesh(mergeGeometries(list), m[key]);
      for (const g of list) g.dispose();
      mesh.castShadow = key !== 'lamp' && key !== 'beacon';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

const v = (x, y, z) => new V3(x, y, z);
const mirrorX = (f) => { f(1); f(-1); };

// ---------- shared pieces ----------
// The deck the track runs on, with railings and lamps along it.
function deck(P, z0, z1, key = 'grey', lamps = true) {
  const len = z1 - z0, zc = (z0 + z1) / 2;
  P.box(key, 0, -1.6, zc, 6.8, 2.2, len);
  mirrorX((s) => {
    P.box('rail', s * 3.35, 0.95, zc, 0.12, 0.12, len);
    P.box('rail', s * 3.35, 0.45, zc, 0.08, 0.08, len);
    P.box(key, s * 3.35, -0.35, zc, 0.3, 0.5, len);
    for (let z = z0 + 1; z <= z1; z += 3) P.box('rail', s * 3.35, 0.4, z, 0.08, 1.0, 0.08);
    if (lamps) for (let z = z0 + 6; z < z1 - 3; z += 24) {
      P.box(key, s * 3.5, 1.6, z, 0.15, 3.2, 0.15);
      P.box('lamp', s * 3.3, 3.2, z, 0.5, 0.3, 0.5);
    }
  });
}

// A row of stone arches from z0 to z1 on piers about 17 m apart, down to the ground, following the
// track's height (it runs down the ramps at the ends). Gaps wider than 30 m (over the river's ships
// or the highway) get a big flat arch springing from low down.
// piers: optional list of pier positions to use instead; lamps: lamp posts along the parapets.
function arcade(P, C, z0, z1, key = 'stone', piers = null, lamps = false) {
  if (z1 - z0 < 4) return;
  if (!piers) {
    const n = Math.max(1, Math.round((z1 - z0) / 17));
    piers = Array.from({ length: n + 1 }, (_, i) => z0 + (i / n) * (z1 - z0));
  }
  const width = 6.6, pw = 3.4, top = (z) => C.trackAt(z) - 0.6;
  const foot = (z) => Math.min(C.groundAt(z), top(z) - 2) - 4;
  const sh = new THREE.Shape();
  const zL = piers[0] - pw / 2, zR = piers[piers.length - 1] + pw / 2;
  sh.moveTo(zL, top(zL));
  for (let z = zL + 4; z < zR; z += 4) sh.lineTo(z, top(z));
  sh.lineTo(zR, top(zR));
  for (let i = piers.length - 1; i >= 0; i--) {
    const z = piers[i];
    sh.lineTo(z + pw / 2, foot(z + pw / 2));
    sh.lineTo(z - pw / 2, foot(z - pw / 2));
    if (i === 0) break;
    // the opening between this pier and the one before
    const za = piers[i - 1] + pw / 2, zb = z - pw / 2, rx = (zb - za) / 2, mid = (za + zb) / 2;
    const crown = Math.min(top(za), top(zb)) - 1.6;
    const ground = Math.max(C.groundAt(za), C.groundAt(zb), C.groundAt(mid));
    let ys = rx > 15 ? Math.max(ground, C.gy) + 0.5 : crown - rx; // big flat arch over the channel, or a round one
    ys = Math.max(ys, ground - 2);
    const ry = crown - ys;
    if (ry < 2.5 || rx < 1.5) { sh.lineTo(za, foot(za)); continue; } // too low for an arch: solid wall
    sh.lineTo(zb, ys);
    for (let k = 1; k <= 16; k++) {
      const th = (k / 16) * Math.PI;
      sh.lineTo(mid + rx * Math.cos(th), ys + Math.min(ry, rx > 15 ? ry : rx) * Math.sin(th));
    }
    sh.lineTo(za, foot(za));
  }
  P.wall(key, sh, width);
  // parapets, and a string course under them
  mirrorX((s) => {
    for (let z = zL; z < zR - 0.01; z += 4) {
      const zn = Math.min(zR, z + 4);
      P.beam(key, v(s * 3.45, top(z) + 0.9, z), v(s * 3.45, top(zn) + 0.9, zn), 0.5, 1.4);
      P.beam(key, v(s * 3.55, top(z) - 1.3, z), v(s * 3.55, top(zn) - 1.3, zn), 0.5, 0.5);
    }
    if (lamps) for (let z = z0 + 8; z < z1 - 4; z += 24) {
      P.box(key, s * 3.5, top(z) + 2.2, z, 0.15, 2.6, 0.15);
      P.box('lamp', s * 3.5, top(z) + 3.6, z, 0.5, 0.3, 0.5);
    }
  });
  // cutwaters on piers standing in the water
  for (const z of piers) if (C.river && C.groundAt(z) < C.gy) P.post(key, 0, z, foot(z), C.gy + 1.5, width + 2.4, pw + 1);
}

// A big stone block where the bridge meets the bank.
function abutment(P, C, z, s, key) {
  const y = C.trackAt(z), g = Math.min(C.groundAt(z), y - 3) - 4;
  P.post(key, 0, z + s * 3, g, y - 0.6, 9, 8);
  mirrorX((x) => P.post(key, x * 4.8, z + s * 3, y - 0.6, y + 1.4, 1.2, 8.4));
}

// ---------- the designs ----------
const DESIGNS = {
  suspension(P, C) {
    const key = C.color ?? 'orange';
    const Zt = C.river ? 64 : 30, side = C.river ? 50 : 34, Za = Zt + side;
    const yT = C.river ? 44 : 30, cx = 5.6;
    // towers: two stepped legs joined by struts
    for (const zt of [-Zt, Zt]) {
      if (C.river) P.post('concrete', 0, zt, C.gy - 6, C.gy + 2.5, 18, 10);
      mirrorX((s) => {
        const y0 = C.gy - 2, h = yT - y0;
        P.post(key, s * cx, zt, y0, y0 + h * 0.45, 2.8, 3.4);
        P.post(key, s * cx, zt, y0 + h * 0.45, y0 + h * 0.75, 2.4, 3.0);
        P.post(key, s * cx, zt, y0 + h * 0.75, yT + 1.5, 2.0, 2.6);
        P.post(key, s * cx, zt, yT + 1.5, yT + 2.3, 1.2, 1.6);
        P.box('beacon', s * cx, yT + 2.6, zt, 0.6, 0.6, 0.6);
      });
      for (const y of [-4, 12, yT * 0.55 + 4, yT * 0.8, yT]) if (y > C.gy + 3) P.box(key, 0, y, zt, cx * 2, y === yT ? 3 : 2.2, 2.2);
    }
    // main cables and the suspenders hanging from them
    const cableY = (z) => {
      const a = Math.abs(z);
      if (a <= Zt) return 2.2 + (yT - 2.2) * (a / Zt) ** 2;
      const t = (a - Zt) / side;
      return THREE.MathUtils.lerp(yT, 1.4, t) - 4 * t * (1 - t) * 2.5;
    };
    mirrorX((s) => {
      const pts = [];
      for (let z = -Za; z <= Za + 0.01; z += 4) pts.push(v(s * cx, cableY(z), z));
      P.line(key, pts, 0.42);
      for (let z = -Za + 4; z < Za - 2; z += 4) {
        if (Math.abs(Math.abs(z) - Zt) < 2) continue;
        P.tube(key, v(s * cx, -0.5, z), v(s * cx, cableY(z), z), 0.07, 4);
      }
      for (let z = -Za + 6; z < Za - 4; z += 6) if (Math.abs(Math.abs(z) - Zt) > 3) P.ball('lamp', s * cx, cableY(z) + 0.5, z, 0.22); // "necklace" lights
      // anchorages: big blocks the cables tie into, either side of the track
      for (const za of [-Za, Za]) P.post('concrete', s * cx, za + Math.sign(za) * 4, Math.min(C.groundAt(za), -2) - 4, 2.5, 3.4, 12);
      // stiffening truss under the deck
      const tr = [];
      for (let z = -Za; z <= Za; z += 6) tr.push(z);
      P.box(key, s * 3.2, -4.4, 0, 0.5, 0.5, Za * 2);
      for (let i = 0; i < tr.length - 1; i++) {
        P.beam(key, v(s * 3.2, -4.4, tr[i]), v(s * 3.2, -0.9, tr[i + 1]), 0.35);
        P.beam(key, v(s * 3.2, -4.4, tr[i]), v(s * 3.2, -0.9, tr[i]), 0.35);
      }
    });
    P.box(key, 0, -1.2, 0, 12.6, 0.6, 2 * Za); // footways out to the suspenders
    deck(P, -Za - 4, Za + 4, key);
    return Za + 4;
  },

  cantilever(P, C) {
    const key = 'red';
    const Zc = C.river ? 60 : 40, Ra = C.river ? 42 : 27, yTop = C.river ? 30 : 24;
    const base = C.gy + (C.river ? 4 : 1);
    for (const zc of [-Zc, Zc]) {
      // granite piers under the four legs
      mirrorX((sx) => { for (const sz of [-1, 1]) {
        P.push('granite', new THREE.CylinderGeometry(3, 3.4, base - (C.gy - 5), 12).translate(sx * 10, (base + C.gy - 5) / 2, zc + sz * 6));
      } });
      for (const sz of [-1, 1]) {
        // the tower's legs, leaning in
        mirrorX((sx) => P.tube(key, v(sx * 10, base, zc + sz * 6), v(sx * 4.6, yTop, zc + sz * 3), 1.1, 10));
        P.beam(key, v(-4.6, yTop, zc + sz * 3), v(4.6, yTop, zc + sz * 3), 1.2);
        for (const y of [base + (yTop - base) * 0.35, base + (yTop - base) * 0.68]) {
          const k = (y - base) / (yTop - base), x = THREE.MathUtils.lerp(10, 4.6, k), z = zc + sz * THREE.MathUtils.lerp(6, 3, k);
          if (y > 6 || y < -3.5) P.beam(key, v(-x, y, z), v(x, y, z), 0.7);
        }
        // the two arms of each tower, reaching out either way
        {
          const dir = sz, tip = zc + dir * Ra;
          mirrorX((sx) => {
            const top = (t) => v(sx * THREE.MathUtils.lerp(4.6, 4.2, t), THREE.MathUtils.lerp(yTop, 1.8, t), THREE.MathUtils.lerp(zc + dir * 3, tip, t));
            const bez = new THREE.QuadraticBezierCurve3(v(sx * 10, base, zc + dir * 6), v(sx * 7, base, zc + dir * Ra * 0.62), v(sx * 4.2, -3.6, tip));
            const bot = (t) => bez.getPoint(t);
            const K = 6, T = [], B = [];
            for (let k = 0; k <= K; k++) { T.push(top(k / K)); B.push(bot(k / K)); }
            P.line(key, T, 0.6);
            P.line(key, B, 1.0);
            for (let k = 1; k < K; k++) {
              P.tube(key, B[k], T[k], 0.4, 6);
              P.tube(key, B[k - 1], T[k], 0.3, 6);
            }
            P.tube(key, B[K - 1], T[K], 0.3, 6);
          });
        }
      }
      // bracing across the tower between the arms
      for (const y of [yTop - 4, 8]) P.beam(key, v(-5, y, zc - 3), v(5, y, zc + 3), 0.5);
      P.box('beacon', 0, yTop + 1.2, zc, 0.6, 0.6, 0.6);
    }
    // the suspended spans between the arms, as trusses beside the track
    const spans = [[-(Zc - Ra), Zc - Ra]];
    for (const [a, b] of spans) mirrorX((sx) => {
      const x = sx * 4.3, pts = [];
      for (let z = a; z <= b + 0.01; z += 6) pts.push(z);
      P.beam(key, v(x, 5.4, a), v(x, 5.4, b), 0.6);
      P.beam(key, v(x, -0.9, a), v(x, -0.9, b), 0.6);
      for (let i = 0; i < pts.length; i++) {
        P.beam(key, v(x, -0.9, pts[i]), v(x, 5.4, pts[i]), 0.35);
        if (i) P.beam(key, v(x, -0.9, pts[i - 1]), v(x, 5.4, pts[i]), 0.3);
        if (sx > 0) P.beam(key, v(-4.3, 5.6, pts[i]), v(4.3, 5.6, pts[i]), 0.3);
      }
    });
    deck(P, -Zc - Ra - 2, Zc + Ra + 2, key);
    return Zc + Ra + 2;
  },

  towers(P, C) {
    const Zt = C.river ? 46 : 28, Zs = Zt + (C.river ? 58 : 36), yC = C.river ? 24 : 20;
    // a drawbridge's walkways go up high, out of the way of the lifted halves
    const draw = C.draw, yW = draw ? 46 : yC, yR = yW + 6;
    const st = 'granite';
    for (const zt of [-Zt, Zt]) {
      if (C.river) P.post(st, 0, zt, C.gy - 6, C.gy + 2.5, 22, 17);
      // two halves either side of the track, joined above it
      mirrorX((s) => P.post(st, s * 6.3, zt, C.gy - 2, 8, 4.6, 12));
      P.post(st, 0, zt, 8, yR, 17.2, 12);
      P.box(st, 0, yR + 0.4, zt, 18, 0.8, 12.8);
      P.roof('slate', 0, yR + 0.8, zt, 14, 11, 10.5);
      P.post('gold', 0, zt, yR + 11.8, yR + 14.5, 0.4, 0.4);
      // corner turrets with little spires
      mirrorX((s) => { for (const sz of [-1, 1]) {
        P.post(st, s * 8.3, zt + sz * 5.8, C.gy - 2, yR + 3, 2.8, 2.8);
        P.roof('slate', s * 8.3, yR + 3, zt + sz * 5.8, 3.4, 5, 3.4);
        P.post('gold', s * 8.3, zt + sz * 5.8, yR + 8, yR + 9.5, 0.25, 0.25);
      } });
      // windows, lit at night
      for (let y = 11; y < yR - 3; y += 4.5) for (const sz of [-1, 1]) for (const x of [-3, 0, 3]) P.box('lamp', x, y, zt + sz * 6.02, 1.2, 2.4, 0.08);
      // an arch over the track through the tower
      P.box(st, 0, 7.4, zt, 8, 1.2, 12.4);
    }
    // high-level walkways between the towers
    mirrorX((s) => {
      P.box('blue', s * 5, yW, 0, 3, 3, 2 * Zt - 12);
      P.box('white', s * 5, yW + 1.6, 0, 3.2, 0.3, 2 * Zt - 12);
      P.box('white', s * 5, yW - 1.6, 0, 3.2, 0.3, 2 * Zt - 12);
      for (let z = -Zt + 9; z < Zt - 6; z += 4) P.box('white', s * 6.52, yW, z, 0.1, 2.6, 0.25);
    });
    // side spans hang from blue chains that swoop down from the towers to the shore towers
    for (const dir of [-1, 1]) {
      const zA = dir * (Zt + 6), zB = dir * Zs;
      const chain = (t) => {
        const y = THREE.MathUtils.lerp(yC + 1, 6.5, t);
        return v(0, y - 9 * Math.sin(Math.PI * t) * 0.6, THREE.MathUtils.lerp(zA, zB, t));
      };
      mirrorX((s) => {
        const pts = [];
        for (let k = 0; k <= 12; k++) { const p = chain(k / 12); p.x = s * 5; pts.push(p); }
        P.line('blue', pts, 0.6, true);
        for (let k = 1; k < 12; k++) P.tube('white', v(s * 5, -0.5, pts[k].z), pts[k], 0.1, 4);
        for (let k = 1; k < 12; k += 2) P.ball('lamp', s * 5, pts[k].y + 0.9, pts[k].z, 0.3);
        // shore towers
        P.post(st, s * 5.4, zB + dir * 2.5, Math.min(C.groundAt(zB), -2) - 4, 9, 3.2, 5);
        P.roof('slate', s * 5.4, 9, zB + dir * 2.5, 3.8, 4, 5.6);
      });
    }
    if (!draw) {
      P.box('navy', 0, -1.2, 0, 11.4, 0.6, 2 * Zs);
      deck(P, -Zs - 5, Zs + 5, 'navy');
      return Zs + 5;
    }
    // the drawbridge: fixed deck out to the towers, then two halves (leaves) that tip up about a
    // pivot just inside each tower, each with its own bit of track
    const Zl = draw.Zl;
    for (const sz of [-1, 1]) {
      const [a, b] = sz < 0 ? [-Zs - 5, -Zl] : [Zl, Zs + 5];
      P.box('navy', 0, -1.2, (a + b) / 2, 11.4, 0.6, b - a);
      deck(P, a, b, 'navy');
      const L = new Parts(), [la, lb] = sz < 0 ? [-Zl, -0.05] : [0.05, Zl], lc = (la + lb) / 2, len = lb - la;
      L.box('navy', 0, -1.2, lc, 11.4, 0.6, len);
      deck(L, la, lb, 'navy', false);
      L.box('dark', 0, -0.25, lc, 3.4, 0.5, len); // a timber bed under the track instead of ballast
      for (let z = la + 0.4; z < lb; z += 0.75) L.box('timber', 0, 0.06, z, 2.5, 0.16, 0.28);
      mirrorX((s) => L.box('steel', s * 0.75, 0.21, lc, 0.14, 0.18, len));
      L.shift(0, 0.5, -sz * Zl); // into the pivot's frame (the pivot's on the deck's top edge)
      P.leaves.push({ parts: L, z: sz * Zl, y: -0.5 });
    }
    // a signal before the bridge at each end, for a train coming either way (the planned railway's
    // can): red while it's up (or about to go up), green when it's safe
    P.signals = [];
    for (const sg of [1, -1]) {
      P.post('dark', 3.0 * sg, sg * (draw.stop + 6), -0.5, 4.6, 0.25, 0.25);
      P.box('dark', 3.0 * sg, 4.6, sg * (draw.stop + 6), 0.7, 1.7, 0.35);
      P.signals.push(v(3.0 * sg, 4.6, sg * (draw.stop + 6 - 0.2))); // (its lamps on the side facing the train)
    }
    return Zs + 5;
  },

  arch(P, C) {
    const key = 'grey';
    const Zs = C.river ? 82 : 36, Zp = Zs + 5, yA = C.river ? 40 : 24, rx = 7.6;
    const ys = Math.max(Math.min(C.groundAt(Zs), C.groundAt(-Zs)), C.gy) + (C.river ? 3 : 1);
    const yBot = (z) => ys + (yA - 5 - ys) * (1 - (z / Zs) ** 2);
    const yTopC = (z) => ys + 9 + (yA - ys - 9) * (1 - (z / Zs) ** 2);
    const K = 20, zs = Array.from({ length: K + 1 }, (_, i) => -Zs + (i / K) * 2 * Zs);
    mirrorX((s) => {
      const x = s * rx;
      P.line(key, zs.map((z) => v(x, yBot(z), z)), 0.8, true);
      P.line(key, zs.map((z) => v(x, yTopC(z), z)), 0.7, true);
      zs.forEach((z, i) => {
        P.beam(key, v(x, yBot(z), z), v(x, yTopC(z), z), 0.5);
        if (i) P.beam(key, v(x, yBot(zs[i - 1]), zs[i - 1]), v(x, yTopC(z), z), 0.4);
        // hangers down to the deck where the arch is above it, posts up to it where it's below
        if (yBot(z) > 1.5) P.tube('cable', v(x, -1, z), v(x, yBot(z), z), 0.12, 6);
        else if (yTopC(z) < -2.6) P.beam(key, v(x, yTopC(z), z), v(x, -2.6, z), 0.6);
        P.box(key, 0, -2.2, z, rx * 2 + 1, 0.8, 0.8); // cross beams under the deck
      });
      for (let i = 1; i < K; i += 2) P.ball('lamp', x, yTopC(zs[i]) + 0.8, zs[i], 0.3);
    });
    // bracing between the two ribs, only well above the train (or below the deck)
    zs.forEach((z, i) => {
      const y = yTopC(z);
      if (y > 8 || y < -4) P.beam(key, v(-rx, y, z), v(rx, y, z), 0.5);
      if (i % 2 && (y > 8 || y < -4)) P.beam(key, v(-rx, y, z), v(rx, yTopC(zs[i - 1]), zs[i - 1]), 0.35);
    });
    P.box('beacon', 0, yA + 0.8, 0, 0.6, 0.6, 0.6);
    // the springings, and the four granite pylons
    for (const sz of [-1, 1]) {
      P.post('granite', 0, sz * (Zs + 1), Math.min(C.groundAt(sz * Zs), ys) - 5, ys + 1, rx * 2 + 4, 6);
      mirrorX((sx) => {
        const g = Math.min(C.groundAt(sz * Zp), -2) - 4, hT = C.river ? 20 : 13;
        P.post('granite', sx * 10, sz * Zp, g, hT, 6, 7);
        P.post('granite', sx * 10, sz * Zp, hT, hT + 2, 4.6, 5.6);
        P.post('granite', sx * 10, sz * Zp, hT + 2, hT + 3.2, 5.4, 6.4);
        P.box('lamp', sx * 10, hT - 3, sz * (Zp + 3.52), 1.4, 3, 0.08);
      });
    }
    deck(P, -Zp - 4, Zp + 4, key);
    return Zp + 4;
  },

  stayed(P, C) {
    const key = 'white';
    const pylons = C.river ? [-50, 50] : [0], fan = C.river ? 10 : 9, step = C.river ? 6.5 : 6;
    const yJ = C.river ? 30 : 22, yTop = yJ + (C.river ? 22 : 16);
    let reach = 0;
    for (const zp of pylons) {
      if (C.river) P.post('concrete', 0, zp, C.gy - 6, C.gy + 2.5, 26, 8);
      // an upside-down Y: two legs meeting above the track, then one spire
      mirrorX((s) => P.beam(key, v(s * 11, C.gy - 1, zp), v(s * 0.9, yJ, zp), 2.2, 2.8));
      P.beam(key, v(-9, -3.2, zp), v(9, -3.2, zp), 1.6);
      P.post(key, 0, zp, yJ - 1, yTop, 3, 3.4);
      P.post(key, 0, zp, yTop, yTop + 2, 1.6, 2);
      P.box('beacon', 0, yTop + 2.4, zp, 0.6, 0.6, 0.6);
      // fans of cables down to both edges of the deck
      for (const dir of [-1, 1]) for (let k = 1; k <= fan; k++) {
        if (pylons.length > 1 && dir === -Math.sign(zp) && 6 + k * step > Math.abs(zp) - 4) continue;
        const zd = zp + dir * (6 + k * step), ya = yJ + 2 + (k / fan) * (yTop - yJ - 3);
        reach = Math.max(reach, Math.abs(zd));
        mirrorX((s) => {
          P.tube('cable', v(s * 0.8, ya, zp + dir * 1.2), v(s * 3.4, -0.3, zd), 0.1, 5);
          if (k === fan) for (let t = 0.1; t < 0.95; t += 0.12) P.ball('lamp', s * THREE.MathUtils.lerp(0.8, 3.4, t), THREE.MathUtils.lerp(ya, -0.3, t), THREE.MathUtils.lerp(zp + dir * 1.2, zd, t), 0.22);
        });
      }
    }
    deck(P, -reach - 6, reach + 6, key);
    // slim concrete piers under the ends of the cable-stayed part
    for (const z of [-reach - 3, reach + 3]) P.post('concrete', 0, z, Math.min(C.groundAt(z), -3) - 4, -2.6, 5, 3);
    return reach + 6;
  },

  viaduct(P, C) {
    const key = C.color ?? 'stone';
    const [a, b] = [C.za, C.zb], nav = C.river ? 44 : 22;
    const piers = [];
    for (const [from, to] of [[-nav, a], [nav, b]]) {
      const n = Math.max(1, Math.round(Math.abs(to - from) / 17));
      for (let i = 0; i <= n; i++) piers.push(from + (i / n) * (to - from));
    }
    piers.sort((p, q) => p - q);
    arcade(P, C, a, b, key, [...new Set(piers.map((p) => Math.round(p * 100) / 100))], true);
    return Math.max(-a, b);
  },
};

// Build a grand bridge over edge e's grand span. C: { river, gy (water / road level below the track
// bed), style, color }. Returns a group in world space.
export function buildGrandBridge(e, span, C, groundHeight) {
  const P = new Parts();
  P.leaves = [];
  const mid = e.length / 2;
  const centre = e.pointAt(mid, new V3()), t = e.tangentAt(mid, new V3()).setY(0).normalize();
  const za = span.a - mid, zb = span.b - mid;
  const ctx = {
    ...C, za, zb,
    // ground height, and the track's own height, at z along the bridge (relative to the middle)
    groundAt: (z) => groundHeight(centre.x + t.x * z, centre.z + t.z * z) - centre.y,
    trackAt: (z) => e.pointAt(mid + z, new V3()).y - centre.y,
  };
  const reach = DESIGNS[C.style](P, ctx);
  // stone arches carry the track the rest of the way to the banks
  const approach = C.style === 'viaduct' ? null : C.approach ?? 'stone';
  if (approach) {
    if (zb > reach + 2) arcade(P, ctx, reach, zb, approach);
    if (za < -reach - 2) arcade(P, ctx, za, -reach, approach);
  }
  if (span.a > 0) abutment(P, ctx, za, -1, approach ?? C.color ?? 'stone');
  if (span.b < e.length) abutment(P, ctx, zb, 1, approach ?? C.color ?? 'stone');
  const g = P.build();
  // moving parts (a drawbridge's leaves): each one turns about x at its pivot
  g.userData.leaves = P.leaves.map(({ parts, z, y }) => {
    const pivot = new THREE.Group();
    pivot.position.set(0, y, z);
    pivot.add(parts.build());
    pivot.userData.dir = Math.sign(z);
    g.add(pivot);
    return pivot;
  });
  if (P.signals) {
    const lamp = (at, color, dy) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), new THREE.MeshBasicMaterial({ color }));
      m.position.copy(at).add(v(0, dy, 0));
      g.add(m);
      return m;
    };
    g.userData.signals = P.signals.map((at) => ({ red: lamp(at, 0xff2a1a, 0.4), green: lamp(at, 0x2aff5a, -0.4) }));
  }
  g.position.copy(centre);
  g.lookAt(centre.clone().add(t));
  return g;
}

// How far either side of its middle each design reaches (the grand span must be at least this long).
export function designReach(style, river) {
  return {
    suspension: river ? 122 : 68, cantilever: river ? 104 : 69, towers: river ? 109 : 69,
    arch: river ? 91 : 45, stayed: river ? 122 : 69, viaduct: river ? 80 : 50,
  }[style] + 6;
}
