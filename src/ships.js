import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { coloredGeo } from './flora.js';

// Big ships for the rivers under the grand bridges: container ships, cruise liners, tankers, paddle
// steamers and tugs pushing barges. Each is built facing +z with the waterline at y = 0, as one
// vertex-coloured geometry plus one for its windows (which light up at night).

const WHITE = 0xf4f4f0, DARK = 0x262a30, BOOT = 0xb23a2e;
const BOX_COLORS = [0xd8432e, 0x2f6fb5, 0x3c9a4c, 0xf0a020, 0xe8e0d0, 0x8a3fa0, 0x1f9aa8, 0xc9a227];

function hull(len, beam, depth, color, bootColor = BOOT, bowLen = beam * 0.9) {
  // plan view: a box with a pointed bow, extruded upwards; a red "boot" below the waterline
  const sh = new THREE.Shape();
  const h = len / 2, b = beam / 2;
  sh.moveTo(-b, -h + 2); sh.quadraticCurveTo(-b, -h, -b + 2, -h); sh.lineTo(b - 2, -h); sh.quadraticCurveTo(b, -h, b, -h + 2);
  sh.lineTo(b, h - bowLen); sh.quadraticCurveTo(b, h - bowLen * 0.3, 0, h); sh.quadraticCurveTo(-b, h - bowLen * 0.3, -b, h - bowLen);
  sh.lineTo(-b, -h + 2);
  const ex = (y0, y1, c) => coloredGeo(new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: false, curveSegments: 6 })
    .rotateX(Math.PI / 2).translate(0, y1, 0), c);
  return [ex(-3, 0.4, bootColor), ex(0.4, depth, color), ex(depth, depth + 0.25, WHITE)];
}

const box = (w, h, d, x, y, z, c) => coloredGeo(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cyl = (r, h, x, y, z, c, seg = 12) => coloredGeo(new THREE.CylinderGeometry(r, r, h, seg).translate(x, y, z), c);

// a row of windows along both sides (and the front) of a block
function windows(list, w, d, x, y, z, rows = 1, gap = 1.1) {
  for (let r = 0; r < rows; r++) {
    const yy = y + r * gap;
    for (const s of [-1, 1]) list.push(box(0.06, 0.55, d * 0.86, x + s * (w / 2 + 0.02), yy, z, 0xffffff));
    list.push(box(w * 0.8, 0.55, 0.06, x, yy, z + d / 2 + 0.02, 0xffffff));
  }
}

function containerShip(r) {
  const L = 78, B = 13, D = 4.2, parts = hull(L, B, D, [0x24456e, 0x2f2f33, 0x7a2a22, 0x1f5a3a][Math.floor(r() * 4)]), lit = [];
  // bays of containers, up to three high
  for (let z = -L / 2 + 22; z < L / 2 - 12; z += 6.6) {
    const tiers = 1 + Math.floor(r() * 3);
    for (let x = -4.8; x <= 4.81; x += 2.4) for (let t = 0; t < tiers; t++) {
      if (r() < 0.08) continue;
      parts.push(box(2.3, 2.5, 6.1, x, D + 0.25 + 1.3 + t * 2.6, z, BOX_COLORS[Math.floor(r() * BOX_COLORS.length)]));
    }
  }
  // the bridge house at the back, and its funnel
  const zh = -L / 2 + 10;
  parts.push(box(11, 7, 7, 0, D + 3.7, zh, WHITE), box(14, 0.5, 3.5, 0, D + 7.4, zh + 1.5, WHITE), box(9, 2, 5, 0, D + 8.4, zh, WHITE));
  parts.push(box(8.8, 0.7, 0.1, 0, D + 8.6, zh + 2.53, DARK));
  parts.push(box(3, 5, 3, 0, D + 10, zh - 4, 0xd8432e), box(3.1, 0.6, 3.1, 0, D + 12.2, zh - 4, DARK));
  windows(lit, 11, 7, 0, D + 1.8, zh, 3, 2);
  return { parts, lit, len: L, beam: B, height: D + 12.5, speed: [4, 5.5], name: 'container' };
}

function cruiseShip(r) {
  const L = 84, B = 13.5, D = 4.5, parts = hull(L, B, D, WHITE, 0x1d3e7a, 16), lit = [];
  // decks stacked up, each a little shorter, with long rows of windows
  const decks = [[66, 0], [60, -2], [52, -4], [40, -6]];
  decks.forEach(([dl, dz], i) => {
    const y = D + 1.25 + i * 2.5;
    parts.push(box(B - 1 - i * 0.6, 2.5, dl, 0, y, dz, WHITE));
    parts.push(box(B - 0.9 - i * 0.6, 0.7, dl - 2, 0, y, dz, 0x2c4a72));
    windows(lit, B - 1 - i * 0.6, dl, 0, y + 0.1, dz);
  });
  // lifeboats along the sides, and two funnels
  for (let z = -18; z <= 18; z += 6) for (const s of [-1, 1]) parts.push(box(1.4, 1.2, 4.4, s * 6.6, D + 3.8, z, 0xf28c28));
  for (const z of [-14, -24]) {
    parts.push(box(3.2, 4.5, 5, 0, D + 12.2, z, 0x1d3e7a), box(3.3, 1.1, 5.1, 0, D + 13.6, z, 0xd8432e));
  }
  parts.push(box(B - 3, 0.8, 4, 0, D + 10.4, 14, WHITE));
  return { parts, lit, len: L, beam: B, height: D + 14.5, speed: [3.5, 4.5], name: 'cruise' };
}

function tanker(r) {
  const L = 74, B = 12.5, D = 3.6, parts = hull(L, B, D, [0x8a2a24, 0x2b2b2e, 0x2e5f3a][Math.floor(r() * 3)]), lit = [];
  // pipes and tanks along the deck
  for (let z = -L / 2 + 22; z < L / 2 - 10; z += 7) parts.push(cyl(1.6, 1.6, 0, D + 0.9, z, 0xd9d4c6, 14));
  parts.push(box(0.5, 0.5, L - 30, 1.8, D + 0.6, 4, 0xe0c040), box(0.5, 0.5, L - 30, -1.8, D + 0.6, 4, 0xe0c040));
  const zh = -L / 2 + 8;
  parts.push(box(10, 6, 6, 0, D + 3, zh, WHITE), box(13, 0.5, 3, 0, D + 6.3, zh + 1.5, WHITE), box(8, 1.8, 4.5, 0, D + 7.2, zh, WHITE));
  parts.push(box(2.6, 4.5, 2.6, 0, D + 8.2, zh - 3.6, 0x2b2b2e), box(2.7, 0.8, 2.7, 0, D + 9.4, zh - 3.6, 0xf0a020));
  windows(lit, 10, 6, 0, D + 1.6, zh, 3, 1.8);
  return { parts, lit, len: L, beam: B, height: D + 10.5, speed: [3.5, 5], name: 'tanker' };
}

function paddleSteamer(r) {
  const L = 44, B = 9, D = 2.6, parts = hull(L, B, D, WHITE, 0x2b2b2e, 10), lit = [];
  const trim = [0xd8432e, 0x2f6fb5, 0x3c9a4c][Math.floor(r() * 3)];
  // two decks with railings, big paddle boxes and two tall funnels
  parts.push(box(B - 1, 2.6, 32, 0, D + 1.3, -2, WHITE), box(B - 0.8, 0.4, 32.4, 0, D + 2.8, -2, trim));
  parts.push(box(B - 2.5, 2.4, 22, 0, D + 4.2, -3, WHITE), box(B - 2.2, 0.4, 22.4, 0, D + 5.6, -3, trim));
  windows(lit, B - 1, 32, 0, D + 1.5, -2);
  windows(lit, B - 2.5, 22, 0, D + 4.4, -3);
  for (const s of [-1, 1]) {
    parts.push(coloredGeo(new THREE.CylinderGeometry(3.4, 3.4, 1.8, 16, 1, false, 0, Math.PI).rotateZ(Math.PI / 2)
      .translate(s * (B / 2 + 0.9), D - 0.4, 0), trim));
  }
  for (const z of [-6, 2]) parts.push(cyl(0.9, 7, 0, D + 8.5, z, 0x2b2b2e), cyl(0.95, 1.2, 0, D + 11.6, z, trim));
  parts.push(box(4, 2, 3, 0, D + 6.4, 6, WHITE));
  return { parts, lit, len: L, beam: B + 3.6, height: D + 12.3, speed: [2.5, 3.5], name: 'paddle' };
}

function tugAndBarge(r) {
  const parts = [], lit = [];
  // a long barge heaped with sand or coal, pushed along by a little red tug
  const bl = 46, bb = 11;
  parts.push(...hull(bl, bb, 2.2, 0x5a5048, 0x2b2b2e, 4).map((g) => g.translate(0, 0, 8)));
  const heap = r() < 0.5 ? 0xd9b66b : 0x2a2a2a;
  for (const z of [-4, 8, 20]) parts.push(coloredGeo(new THREE.ConeGeometry(5.5, 4, 8).scale(1, 1, 1.4).translate(0, 4.2, z), heap));
  const tug = hull(16, 7.5, 2.6, 0xd8432e, 0x2b2b2e, 4).map((g) => g.translate(0, 0, -24));
  parts.push(...tug, box(5, 3, 6, 0, 4.1, -25, WHITE), box(4.2, 2, 3.6, 0, 6.6, -25, WHITE));
  parts.push(cyl(0.7, 3, 0, 8.5, -28, 0x2b2b2e), box(0.6, 6, 0.6, 0, 8, -23, DARK));
  windows(lit, 4.2, 3.6, 0, 6.6, -25);
  parts.push(box(8, 1.2, 1, 0, 1.6, -15.8, 0x2b2b2e)); // pushing knees
  return { parts, lit, len: 64, beam: bb, height: 11, speed: [2.5, 3.5], name: 'barge' };
}

// A big old sailing ship with three masts of square sails: too tall to fit under a drawbridge, so it
// gets lifted for it. height: how far the top of the main mast is above the water.
export function makeTallShip(rand, height) {
  const L = 56, B = 10, D = 4.5, parts = hull(L, B, D, [0x2b2420, 0x1f3550, 0x5a2a20][Math.floor(rand() * 3)], 0x7a5a32, 12), lit = [];
  const SAIL = 0xf6f0e0, WOOD = 0x6b4a2f, ROPE = 0x3a3028;
  parts.push(box(B + 0.1, 0.6, L - 14, 0, D - 0.6, -3, 0xe8d8a8)); // a gold stripe along the side
  // a raised deck and cabin at the stern, with windows across the back
  parts.push(box(B - 0.4, 2.2, 12, 0, D + 1.1, -L / 2 + 7, 0x5a3a22), box(B, 0.3, 12.4, 0, D + 2.35, -L / 2 + 7, WOOD));
  windows(lit, B - 0.4, 12, 0, D + 1.2, -L / 2 + 7);
  // the bowsprit, sticking out over the bow
  const stick = (r, p, q, c) => {
    const d = q.clone().sub(p), g = new THREE.CylinderGeometry(r, r, d.length(), 6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    parts.push(coloredGeo(g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2), c));
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const bow = L / 2, sprit = V(0, D + 6, bow + 14);
  stick(0.35, V(0, D, bow - 4), sprit, WOOD);
  // three masts (fore, main, mizzen), each with four square sails, a flag and rigging
  const masts = [[14, 0.92], [0, 1], [-14, 0.8]];
  for (const [z, k] of masts) {
    const top = D + (height - D) * k, H = top - D;
    stick(0.4, V(0, D, z), V(0, top, z), WOOD);
    const yards = [0.22, 0.45, 0.66, 0.84].map((f) => D + H * f), widths = [15, 13, 10.5, 8].map((w) => w * k);
    yards.forEach((y, i) => {
      parts.push(box(widths[i], 0.35, 0.35, 0, y, z, WOOD));
      // the sail hangs from this yard down to the one below, a little narrower at the top and
      // bellied forward in the wind
      const y0 = i ? yards[i - 1] + 0.4 : D + 3, sail = new THREE.PlaneGeometry(1, 1, 4, 3), pos = sail.attributes.position;
      for (let j = 0; j < pos.count; j++) {
        const u = pos.getX(j), w = pos.getY(j) + 0.5;
        pos.setX(j, u * mix(widths[i] * 0.98, widths[i] * 0.9, w));
        pos.setZ(j, z + 0.5 + Math.cos(u * Math.PI) * Math.sin(w * Math.PI) * 1.4);
        pos.setY(j, mix(y0, y - 0.3, w));
      }
      sail.computeVertexNormals();
      const front = coloredGeo(sail, SAIL);
      parts.push(front, backFace(front)); // (seen from both sides)
    });
    parts.push(box(0.08, 1.4, 2.6, 0, top + 0.5, z - 1.3, [0xd8432e, 0x2f6fb5, 0xf0a020][Math.floor(rand() * 3)]));
    for (const sx of [-1, 1]) for (const dz of [-2, 0, 2]) stick(0.06, V(sx * B / 2, D + 0.3, z + dz), V(0, yards[3], z), ROPE);
  }
  // stays from mast to mast and down to the bowsprit
  stick(0.07, sprit, V(0, D + (height - D) * 0.92 * 0.84, 14), ROPE);
  stick(0.07, V(0, D + (height - D) * 0.92 * 0.95, 14), V(0, D + (height - D) * 0.8, 0), ROPE);
  stick(0.07, V(0, height * 0.97, 0), V(0, D + (height - D) * 0.76, -14), ROPE);
  const s = { parts, lit, len: L + 14, beam: B, height, speed: [5, 6], name: 'tallship' };
  s.geo = mergeGeometries(s.parts.map((g) => (g.index ? g.toNonIndexed() : g)));
  s.litGeo = mergeGeometries(s.lit);
  for (const g of [...s.parts, ...s.lit]) g.dispose();
  delete s.parts; delete s.lit;
  return s;
}
const mix = (a, b, t) => a + (b - a) * t;
// the same triangles facing the other way
function backFace(geo) {
  const g = geo.clone();
  for (const k of Object.keys(g.attributes)) {
    const a = g.attributes[k], n = a.itemSize;
    for (let i = 0; i < a.count; i += 3) for (let c = 0; c < n; c++) {
      const t = a.array[(i + 1) * n + c];
      a.array[(i + 1) * n + c] = a.array[(i + 2) * n + c];
      a.array[(i + 2) * n + c] = t;
    }
  }
  const nm = g.attributes.normal.array;
  for (let i = 0; i < nm.length; i++) nm[i] = -nm[i];
  return g;
}

const MAKERS = [containerShip, containerShip, cruiseShip, tanker, paddleSteamer, tugAndBarge];

// A ship design that fits under `clearance` metres (deck to water). rand: () => 0..1
export function makeShip(rand, clearance) {
  for (let i = 0; i < 8; i++) {
    const s = MAKERS[Math.floor(rand() * MAKERS.length)](rand);
    if (s.height < clearance - 1.5) {
      s.geo = mergeGeometries(s.parts);
      s.litGeo = s.lit.length ? mergeGeometries(s.lit) : null;
      for (const g of [...s.parts, ...s.lit]) g.dispose();
      delete s.parts; delete s.lit;
      return s;
    }
  }
  return null;
}
