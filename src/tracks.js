import * as THREE from 'three';
import { gravelTexture, arrowTexture, rackTexture } from './textures.js';
import { trackBaseHeight, naturalHeight, smooth, mix, mulberry32, biomeWeights, massifUp } from './heights.js';
import { coastDistance, mountainCentre } from './biomes.js';
import { findSpans, trackMode, sweep, rightOf, buildTunnel, buildBridge } from './structures.js';

// A grand bridge's spans: the bridge over the middle of the edge covers at least what its design
// needs (crossing.need metres either side of the middle) and any valley around that. Only the
// straight middle of the edge gets the grand bridge itself; if the valley carries on further, the
// rest of it is an ordinary girder bridge joined on.
export function grandSpans(e, crossing) {
  const c = e.length / 2;
  const g = e.spans.find((s) => s.type === 'bridge' && s.a <= c && s.b >= c);
  const lo = Math.min(g?.a ?? c, c - crossing.need), hi = Math.max(g?.b ?? c, c + crossing.need);
  const out = e.spans.filter((s) => s.b < lo - 20 || s.a > hi + 20);
  const sa = Math.max(lo, e.length * 0.1), sb = Math.min(hi, e.length * 0.9);
  if (lo < sa - 5) out.push({ type: 'bridge', a: lo, b: sa, joinB: true });
  out.push({ type: 'grand', a: sa, b: sb });
  if (hi > sb + 5) out.push({ type: 'bridge', a: sb, b: hi, joinA: true });
  crossing.span = out.find((s) => s.type === 'grand');
  return out.sort((a, b) => a.a - b.a);
}

// Endless track: a tree of edges generated on demand ahead of the train.
// Every junction splits into a left and a right branch that fan apart, so
// there are no dead ends. New track keeps clear of the track already there
// (bending out of its way, or not branching where there's no room), and
// edges far behind the train are deleted.
export const RAIL_TOP = 0.3;
const STEP = 8;          // spacing of curve control points (m)
const LOOKAHEAD = 1500;  // keep this much track generated ahead (m)
const CELL = 32;         // spatial hash cell size (m)
const CLEAR = 22;        // new track keeps at least this far from other track (m)
const NEAR = 55;         // ...and, where it can, this far, rather than running along right beside it
const GENTLE = 7;        // (the first few BENDS: the ones it'll use just to keep that bit further away)
const SIGHT = 900;       // no line ends within this distance of the train (beyond the fog)
const SQUEEZES = 8;      // how many times a line growing only to stay out of sight may squeeze through other track
// extra curvature to try when the planned line is blocked (the last few are sharp, for when it's boxed in)
const BENDS = [0, 0.002, -0.002, 0.004, -0.004, 0.006, -0.006, 0.009, -0.009, 0.012, -0.012];
const V3 = THREE.Vector3;
// Mountain railway: the steepest the line climbs (10%; the steep parts get a rack rail). In the
// mountains it steers to keep within that, winding round and round the massif as it climbs.
export const GRADE = 0.1;
const RACK = 0.055; // grades steeper than this get the rack rail
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// the height the line would like to be at
const guide = trackBaseHeight;
// which way is uphill for the line, and how steep (gy: the guide height at x, z)
function slope(x, z, gy) {
  const gx = (guide(x + 8, z) - gy) / 8, gz = (guide(x, z + 8) - gy) / 8;
  return { up: Math.atan2(gx, gz), g: Math.hypot(gx, gz) };
}

export class Edge {
  constructor(from, pts) {
    this.from = from;
    this.to = null;
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.curve.arcLengthDivisions = pts.length * 10;
    this.length = this.curve.getLength();
    this.mid = this.pointAt(this.length / 2, new V3());
    this.objects = [];
    this.cells = [];
    this.station = null;
  }
  pointAt(d, target) { return this.curve.getPointAt(THREE.MathUtils.clamp(d / this.length, 0, 1), target); }
  tangentAt(d, target) { return this.curve.getTangentAt(THREE.MathUtils.clamp(d / this.length, 0, 1), target); }
}

export class TrackNetwork {
  constructor(scene, seed = 7) {
    this.scene = scene;
    this.rand = mulberry32(seed);
    this.dirt = 0; // how dirty the train is (set by main.js): dirty trains find more depots
    this.edges = new Set();
    this.grid = new Map();
    this.signs = new Set();
    this.onEdgeAdded = null;
    this.onEdgeRemoved = null;
    this.blocked = null; // (x, z) => true where new track mustn't go (set by main.js: depot yards, rivers and highways)
    this.planCrossing = null; // (centre, tangent, rand) => a grand bridge's river or highway, or null if there's no room (main.js)
    this.grandRand = mulberry32(seed ^ 0x5bd1e995); // (its own dice, so the rest of a seed's world stays the same)
    this.grandEvery = 6; // edges between grand bridges, at least
    this.depotSoon = false; // ?depot=1: depots as often as for a filthy train, starting straight away (main.js)
    this.ballastMat = new THREE.MeshStandardMaterial({ map: gravelTexture(), roughness: 1 });
    this.railMat = new THREE.MeshStandardMaterial({ color: 0x9aa0aa, metalness: 0.8, roughness: 0.35 });
    this.sleeperMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 });
    this.rackMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.5, map: rackTexture() });
    this.postMat = new THREE.MeshStandardMaterial({ color: 0x777777 });
    this.sleeperGeo = new THREE.BoxGeometry(2.5, 0.16, 0.28);
    this.postGeo = new THREE.CylinderGeometry(0.15, 0.15, 6, 8);
    this.boardGeo = new THREE.PlaneGeometry(3.4, 3.4);
    for (const g of [this.sleeperGeo, this.postGeo, this.boardGeo]) g.userData.shared = true;
    this.texL = arrowTexture('left');
    this.texR = arrowTexture('right');
  }

  // Creates the first node and the first edge: a depot, where the ride starts with the train waking
  // up in its sleeping shed (main.js).
  start() {
    const root = this.makeNode(new V3(0, guide(0, 0), 0), 0, 0, 0, 0, 0);
    const e = this.makeEdge(root, { depot: true });
    if (e.depot) this.makeYardLoop(root, e);
    return e;
  }

  makeNode(pos, heading, curv, pref, sinceJunction, sinceStation) {
    return { pos, heading, curv, pref, sinceJunction, sinceStation, outs: [], isJunction: false, inEdge: null };
  }

  makeEdge(node, opts = {}) {
    const r = this.rand;
    // a grand bridge's line climbs up onto the bridge (rise) along long ramps either side of it
    const rise = opts.grand ? THREE.MathUtils.clamp(26 - trackBaseHeight(node.pos.x, node.pos.z), 12, 18) : 0, ramp = rise * 16;
    const L = opts.station ? 260 : opts.depot ? 400 : opts.grand ? 2 * ramp + 320 : 170 + r() * 90;
    const k0 = opts.branch ? opts.branch * 0.0065 : node.curv;
    // each line has a preferred heading; branches push theirs apart so they fan out
    let pref = node.pref + (opts.branch ? opts.branch * 0.7 : (r() - 0.5) * 0.3);
    let k1 = THREE.MathUtils.clamp((r() * 2 - 1) * 0.0035 - 0.0035 * Math.sin(node.heading - pref), -0.005, 0.005);
    if (opts.away) {
      // (a line only growing to stay out of sight heads off away from the train, so it soon leaves sight,
      // rather than curling round it; turning hard if it's heading back towards the train)
      pref = Math.atan2(node.pos.x - opts.away.x, node.pos.z - opts.away.z);
      const off = wrap(node.heading - pref);
      k1 = Math.abs(off) > Math.PI / 2 ? -Math.sign(off || 1) * 0.008 : THREE.MathUtils.clamp(-0.012 * Math.sin(off), -0.008, 0.008);
    }
    let curv;
    if (opts.branch) curv = (s) => (s < 120 ? mix(k0, 0, smooth(60, 120, s)) : mix(0, k1, smooth(120, L, s)));
    else if (opts.depot) curv = (s) => k0 * (1 - smooth(0, L * 0.15, s)) + k1 * smooth(L * 0.85, L, s); // long straight for the yard
    else if (opts.grand) curv = (s) => k0 * (1 - smooth(0, L * 0.1, s)) + k1 * smooth(L * 0.9, L, s); // straight across the bridge
    else if (opts.station) curv = (s) => k0 * (1 - smooth(0, L * 0.3, s)) + k1 * smooth(L * 0.7, L, s); // straight middle
    else curv = (s) => mix(k0, k1, smooth(0, L, s));

    const n = Math.round(L / STEP);
    // By the sea, one line follows the coast (a little way inland, so there's a beach); at junctions the
    // other branch heads off inland, and once it's well away from the sea it's free to wander.
    // (the branch that turns towards the sea is the one that follows the coast: the other one turns
    // away from it, inland, rather than out over the water)
    let follow = node.follow ?? true;
    if (opts.branch) {
      const bw0 = biomeWeights(node.pos.x, node.pos.z), c = bw0.ocean;
      // (branch 1 turns left; away from the sea, branch -1 is the one that doesn't follow, as ever)
      const seaLeft = !(c && bw0.oceanW > 0.05) || c.dx * Math.cos(node.heading) - c.dz * Math.sin(node.heading) > 0;
      if (opts.branch !== (seaLeft ? 1 : -1)) follow = false;
    }
    const canSteer = !opts.station && !opts.depot && !opts.grand;
    // Up in the mountains the line climbs (climb 1) until it's up on the massif's high shoulder, goes
    // round below the summits for a while (2), then heads back down (-1). At a junction at the foot of
    // the mountain, one way heads up it and the other off round it (3).
    // (the massif's lower slopes spill out over the mountain region's edges)
    const mw = biomeWeights(node.pos.x, node.pos.z).w.mountain ?? 0, foot = massifUp(node.pos.x, node.pos.z);
    let climb0 = node.climb ?? 0, ring0 = node.ring ?? 0;
    if (mw < 0.15 && foot < 0.2) climb0 = 0;
    else if ((mw > 0.4 || foot > 0.35) && climb0 === 0) climb0 = 1;
    if (opts.branch === -1 && climb0 === 1) climb0 = 3; // (3: round the mountain, not up it)
    const path = (bend) => {
      const pts = [node.pos.clone()];
      let x = node.pos.x, z = node.pos.z, h = node.heading, endCurv = curv(L), steered = false, climb = climb0, ring = ring0, gy = guide(x, z), ty = node.pos.y;
      for (let i = 1; i <= n; i++) {
        let dh = curv(i * STEP) * STEP;
        if (canSteer) {
          // keep the grade climbable: never straight up or down a steep slope, but across it at an
          // angle (and while climbing or heading back down, as steeply as it can)
          const { up, g } = slope(x, z, gy);
          const high = climb > 0 ? massifUp(x, z) : 0;
          if (climb === 1 && high > 0.75 && g < 0.06 && gy - ty < 8) { climb = 2; ring = 450 + this.rand() * 700; } // made it up: now round the top
          if (climb === 2 && (ring -= STEP) <= 0) climb = -1; // and back down
          if (climb === 2) {
            // round the shoulder, below the summits: across the way to the middle, keeping about level with it
            const c = mountainCentre(x, z), rx = (x - c.x) / c.d, rz = (z - c.z) / c.d;
            const cur = h + dh, tA = Math.atan2(rz, -rx), tB = Math.atan2(-rz, rx);
            const tang = Math.abs(wrap(tA - cur)) < Math.abs(wrap(tB - cur)) ? tA : tB;
            const out = THREE.MathUtils.clamp((high - 0.83) * 10, -0.6, 0.6); // (outwards if it's creeping up into the summits)
            const want = Math.atan2(Math.sin(tang) + rx * out, Math.cos(tang) + rz * out);
            dh = THREE.MathUtils.clamp(wrap(want - h), -0.05, 0.05) * (bend ? 0.3 : 1); // (instead of the planned curve)
            steered = true;
          } else if (g > GRADE * 0.7 || (climb !== 0 && g > 0.02)) {
            const cur = h + dh, a = wrap(cur - up), side = a < 0 ? -1 : 1;
            // (one way out of a junction heads down for a bit, so the two don't run into each other)
            const down = climb === -1 || (opts.branch === -1 && i * STEP < 250);
            // Within 85% of GRADE, the land may rise or fall along the way, but less while the line is behind
            // it (below it going up, above it going down), so it catches up and comes out into the open.
            const lag = gy - ty, steep = (behind) => Math.max(0.015, GRADE * 0.85 - Math.max(0, behind) / 25);
            const lo = Math.acos(Math.min(1, steep(lag) / g)), hi = Math.PI - Math.acos(Math.min(1, steep(-lag) / g));
            const want = up + side * (climb === 1 ? lo : down ? hi : THREE.MathUtils.clamp(Math.abs(a), lo, hi));
            dh = THREE.MathUtils.clamp(wrap(want - h), -0.05, 0.05) * (bend ? 0.3 : 1); // (instead of the planned curve)
            steered = true;
          }
          const bw = biomeWeights(x, z);
          const sd = bw.ocean && bw.oceanW > 0.15 ? coastDistance(bw.ocean, x, z) : 0;
          if (bw.ocean && bw.oceanW > 0.15 && (follow || sd > -350)) {
            const c = bw.ocean, fx = Math.sin(h), fz = Math.cos(h);
            let ax = -c.dz, az = c.dx;                         // along the coast...
            if (ax * fx + az * fz < 0) { ax = -ax; az = -az; } // ...whichever way we're already heading
            // the coast line keeps ~40 m inland of the water; the other branch heads off inland
            const pull = follow ? THREE.MathUtils.clamp((-40 - sd) / 70, -0.9, 0.9) : -0.8; // + = towards the sea
            const want = Math.atan2(ax + c.dx * pull, az + c.dz * pull);
            let diff = want - (h + dh);
            diff = Math.atan2(Math.sin(diff), Math.cos(diff));
            dh += THREE.MathUtils.clamp(diff, -0.05, 0.05) * Math.min(1, bw.oceanW * 1.5) * (bend ? 0.3 : 1);
            steered = true;
          }
        }
        dh += bend * smooth(0, 80, i * STEP) * STEP; // swerving round other track
        h += dh;
        if (i === n) endCurv = dh / STEP;
        x += Math.sin(h) * STEP;
        z += Math.cos(h) * STEP;
        gy = guide(x, z);
        ty += THREE.MathUtils.clamp(gy - ty, -GRADE * STEP, GRADE * STEP); // (where the line will be: see below)
        pts.push(new V3(x, gy, z));
      }
      return { pts, x, z, h, endCurv, steered, climb, ring, ...this.clash(node, pts) };
    };
    // Lay the planned line if it's clear of other track; if not, bend it one way or the other.
    // Station and depot lines must be straight, so they don't bend (the caller lays plain track instead).
    // (and if it's clear but runs along right beside other track, bend it gently away if that helps)
    let best = null;
    const bends = canSteer ? BENDS : [0];
    for (let i = 0; i < bends.length; i++) {
      if (best && !best.hits && i >= GENTLE) break;
      const p = path(bends[i]);
      if (!best || p.hits < best.hits || (p.hits === best.hits && p.near < best.near)) best = p;
      if (!p.hits && !p.near) break;
    }
    if (best.hits && opts.optional) return null;
    const { pts, x, z, h, endCurv, steered, climb, ring } = best;
    // The line follows the lie of the land, but never steeper than GRADE: where the land is steeper it
    // falls behind (into a cutting or tunnel going up, onto an embankment or bridge going down).
    pts[0].y = node.pos.y;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1].y;
      pts[i].y = prev + THREE.MathUtils.clamp(pts[i].y - prev, -GRADE * STEP, GRADE * STEP);
    }
    for (let pass = 0; pass < 2; pass++) { // round off the changes of grade
      const y = pts.map((p) => p.y);
      for (let i = 1; i < pts.length - 1; i++) pts[i].y = (y[i - 1] + 2 * y[i] + y[i + 1]) / 4;
    }
    // a station up in the mountains sits on the level (the line catches up again after it)
    if (opts.station && mw > 0.15) for (const p of pts) p.y = node.pos.y;
    if (opts.depot) {
      // the yard is flat, so level the middle of the line through it too
      const yMid = pts[Math.round(n / 2)].y;
      pts.forEach((p, i) => { p.y = mix(p.y, yMid, smooth(0, 6, i) * smooth(n, n - 6, i)); });
    }
    let crossing = null;
    if (opts.grand) {
      // up onto the bridge, level across the middle
      const m = Math.round(n / 2), deck = pts[m].y + rise;
      pts.forEach((p, i) => { p.y = mix(p.y, deck, smooth(0, ramp, i * STEP) * smooth(L, L - ramp, i * STEP)); });
      const t = pts[m + 1].clone().sub(pts[m - 1]).setY(0).normalize();
      crossing = this.planCrossing?.(pts[m].clone(), t, this.grandRand);
      if (!crossing) return null; // no room for its river or highway: plain track instead
    }
    const e = new Edge(node, pts);
    e.follows = follow;
    e.crossing = crossing;
    e.wantsStation = !!opts.station;
    e.wantsDepot = !!opts.depot;
    const ie = node.inEdge; // what the previous edge ends in (tunnel, bridge or open track)
    const prevEnd = ie?.spans.find((sp) => sp.b >= ie.length - 0.01)?.type ?? null;
    e.spans = findSpans(e, { ...opts, prevEnd });
    if (crossing) e.spans = grandSpans(e, crossing);
    e.to = this.makeNode(pts[pts.length - 1].clone(), h, THREE.MathUtils.clamp(endCurv, -0.006, 0.006), steered ? h : pref,
      opts.branch ? 1 : node.sinceJunction + 1, opts.station ? 0 : node.sinceStation + 1);
    e.to.inEdge = e;
    // a line that has left the sea behind may follow the next coast it finds
    e.to.follow = follow || (biomeWeights(x, z).oceanW < 0.05);
    e.to.sinceDepot = opts.depot ? 0 : (node.sinceDepot ?? 3) + 1;
    e.to.sinceGrand = opts.grand ? 0 : (node.sinceGrand ?? 4) + 1;
    e.to.climb = climb; e.to.ring = ring;
    return this.register(node, e);
  }

  // How many points of a planned line come too close to other track (or somewhere blocked): hits;
  // and how many run along near it (within NEAR): near. Track right at the start node is ignored
  // (that's where the line joins), and so are its sister branches until they've had room to fan apart.
  clash(node, pts) {
    let hits = 0, near = 0;
    const r = Math.ceil(NEAR / CELL), o = node.pos;
    for (const p of pts) {
      if (Math.hypot(p.x - o.x, p.z - o.z) < 30) continue;
      let hit = !!this.blocked?.(p.x, p.z), close = false;
      const cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL);
      for (let i = -r; i <= r && !hit; i++) for (let j = -r; j <= r && !hit; j++) {
        for (const q of this.grid.get(this.key(cx + i, cz + j)) ?? []) {
          const d = Math.hypot(q.x - p.x, q.z - p.z);
          if (d >= NEAR) continue;
          const fromHere = Math.hypot(q.x - o.x, q.z - o.z), sister = q.e.from === node;
          if (d < CLEAR && !(fromHere < 40 || (sister && fromHere < 90))) { hit = true; break; }
          if (!(fromHere < 60 || (sister && fromHere < 200))) close = true;
        }
      }
      if (hit) hits++; else if (close) near++;
    }
    return { hits, near };
  }

  register(node, e) {
    node.outs.push(e);
    this.edges.add(e);
    this.buildEdgeMeshes(e);
    this.indexEdge(e);
    this.onEdgeAdded?.(e);
    return e;
  }

  // A depot's yard: a second way from the start of the depot edge to its end. An approach curves off
  // into the yard and splits in three (a "fan" node: main.js picks which way, when you choose what to
  // do at the depot); the three roads run through the depot building side by side, merge back together
  // one by one, and rejoin the main line at its end. The start becomes a junction; the main line
  // stays the default, so you only go in if you pick it.
  makeYardLoop(node, main) {
    const dp = main.depot, H = main.length / 2, p = new V3(), t = new V3();
    // points along the main line from u0 to u1 (yard u: 0 is the middle), offset off(u) to the yard's side
    const line = (u0, u1, off) => {
      const n = Math.max(1, Math.round((u1 - u0) / STEP)), pts = [];
      for (let i = 0; i <= n; i++) {
        const u = u0 + (i / n) * (u1 - u0);
        main.pointAt(H + u, p); main.tangentAt(H + u, t);
        const lat = new V3(t.z, 0, -t.x).normalize().multiplyScalar(dp.side); // same as the yard's +v
        pts.push(p.clone().addScaledVector(lat, off(u)));
      }
      return pts;
    };
    const A = new Edge(node, line(-H, dp.fanU, (u) => dp.approachOffset(u)));
    A.spans = []; A.yard = dp;
    const fan = this.makeNode(A.curve.points[A.curve.points.length - 1].clone(), 0, 0, 0, 0, 0);
    A.to = fan; fan.inEdge = A;
    dp.loop = A;
    this.register(node, A);
    fan.fan = { pick: null };
    dp.roads = {};
    dp.roadNames.forEach((name, k) => {
      const R = new Edge(fan, line(dp.fanU, H, (u) => dp.roadOffset(k, u)));
      // (where it's merged into another road, that one's track carries on for both; and at the start,
      // where it's still on top of the wash road, no sleepers of its own)
      R.spans = []; R.yard = dp; R.road = name; R.drawToU = dp.mergeU(k); R.level = k; R.sleepersFrom = k ? 12 : 0.4;
      R.to = main.to; // every way ends at the same node
      this.register(fan, R);
      fan.fan[name] = R;
      dp.roads[name] = R;
    });
    dp.fan = fan.fan;
    node.isJunction = true;
    const right = rightOf(main.tangentAt(0, new V3()));
    const loopIsRight = A.pointAt(60, new V3()).sub(main.pointAt(60, new V3())).dot(right) > 0;
    node.left = loopIsRight ? main : A; node.right = loopIsRight ? A : main;
    node.defaultSide = loopIsRight ? 'left' : 'right';
    node.washSide = loopIsRight ? 'right' : 'left';
    if (node.inEdge) this.buildSign(node);
    return A;
  }

  // inSight: just keeping a line from ending in view (it's not on the way anywhere the train can get to
  // soon), so only plain track heading away from the train: no junctions or stations. And squeezed
  // through other track only a few times (SQUEEZES). Otherwise a line that curls round near the train
  // never leaves sight and grows on and on, every frame, into a tangle of crossing track.
  generateOuts(node, inSight = false) {
    if (node.outs.length) return;
    if (inSight) {
      const squeezes = node.squeezes ?? 0;
      const away = this.trainPos;
      let e = this.makeEdge(node, { optional: true, away });
      if (e) e.to.squeezes = squeezes;
      else if (squeezes < SQUEEZES && (e = this.makeEdge(node, { away }))) e.to.squeezes = squeezes + 1;
      return;
    }
    // no junctions or stations in (or just after) a tunnel or on a bridge
    const ie = node.inEdge;
    // (nor down in a deep cutting, where a tunnel is about to start, or where the line has fallen behind
    // the lie of the land climbing a mountain)
    const { x: nx, y: ny, z: nz } = node.pos;
    const clear = (!ie || !ie.spans.some((s) => s.b > ie.length - 60)) && naturalHeight(nx, nz) - ny < 8 && Math.abs(guide(nx, nz) - ny) < 6;
    // a station needs a straight, level run: not on a steep mountainside
    const level = slope(nx, nz, guide(nx, nz)).g < 0.12;
    // and a stretch of plain track after a depot, once its yard loop has rejoined the main line
    const afterDepot = !!ie?.wantsDepot;
    // now and then a train depot (not up in the mountains, and away from stations), and a lot more often
    // when the train is getting filthy and could do with a trip through the wash
    const w = biomeWeights(node.pos.x, node.pos.z).w;
    const urge = this.depotSoon ? 1 : Math.min(1, Math.max(0, (this.dirt - 0.4) / 0.4)); // 0 below 40% dirty, 1 from 80%
    const depotOk = clear && !afterDepot && (node.sinceDepot ?? 3) >= Math.round(7 - 4 * urge) && node.sinceStation >= 1 &&
      node.sinceJunction >= 2 && // its turn-off is a junction too, so not right after another one
      (w.mountain ?? 0) < 0.25; // (by the sea, DepotManager puts the yard on the land side)
    // a dirty train's depot jumps the queue, before the next junction or station
    // (only rolled when dirty, so a clean train gets the same world for a seed as before)
    const depotFirst = depotOk && urge > 0 && this.rand() < urge;
    // (no junctions on the way up a mountain or round its top: a line heading off down from there would
    // run into the line below as it winds its way up)
    const junction = !depotFirst && clear && !afterDepot && node.climb !== 1 && node.climb !== 2 && node.sinceJunction >= 2 && (node.sinceJunction >= 3 || this.rand() < 0.5);
    if (junction) {
      // each branch only if it has room; with room for just one there's no junction after all
      const a = this.makeEdge(node, { branch: 1, optional: true });
      const b = this.makeEdge(node, { branch: -1, optional: true });
      if (!a || !b) { if (!a && !b) this.makeEdge(node, {}); return; }
      node.isJunction = true;
      const right = rightOf(node.outs[0].tangentAt(0, new V3()));
      const lat = (e) => e.pointAt(40, new V3()).sub(node.pos).dot(right);
      const [A, B] = node.outs;
      if (lat(A) < lat(B)) { node.left = A; node.right = B; } else { node.left = B; node.right = A; }
      node.defaultSide = this.rand() < 0.5 ? 'left' : 'right';
      // by the sea, carry on along the coast unless the driver picks the other way
      if (biomeWeights(node.pos.x, node.pos.z).oceanW > 0.3 && (node.follow ?? true)) node.defaultSide = node.left.follows ? 'left' : 'right';
      if (node.inEdge) this.buildSign(node);
    } else {
      // now and then a grand bridge, high over a big river with ships or a busy highway (in gentle
      // country: not the mountains, the swamp or along the coast)
      const grand = !depotFirst && clear && !afterDepot && (node.sinceGrand ?? 4) >= this.grandEvery &&
        (w.mountain ?? 0) < 0.15 && (w.swamp ?? 0) < 0.3 && biomeWeights(node.pos.x, node.pos.z).oceanW < 0.1 &&
        this.grandRand() < 0.45;
      const g = grand && this.makeEdge(node, { grand: true, optional: true });
      if (g) return;
      // (a quarry always has a station in the middle of it)
      const quarry = (w.quarry ?? 0) > 0.75 && node.sinceStation >= 2;
      const station = !depotFirst && clear && level && !afterDepot && (quarry || node.sinceStation >= 4 || (node.sinceStation >= 2 && this.rand() < 0.5));
      const depot = depotFirst || (!station && depotOk && this.rand() < 0.35 + 0.55 * urge);
      // (a station or depot needs a straight run; if that's blocked, it's plain track here instead)
      const e = (station || depot) && this.makeEdge(node, { station, depot, optional: true }) ||
        this.makeEdge(node, { optional: true }) || (this.retreat(node) ? null : this.makeEdge(node, {}));
      if (!e) return;
      if (e.depot) this.makeYardLoop(node, e);
    }
  }

  // A line boxed in by other track (no clear way on, however it bends) is taken away again, back to
  // the junction it branched off at, which becomes plain track. Only when all of it is far off in
  // the haze, so you never see track disappear; otherwise it squeezes past as best it can.
  retreat(node) {
    const chain = [];
    let n = node;
    while (n.inEdge && !n.isJunction && chain.length < 20) { chain.push(n.inEdge); n = n.inEdge.from; }
    if (!n.isJunction || n.washSide || !chain.length || !n.outs.includes(chain[chain.length - 1])) return false;
    const near = (p) => this.trainPos && p.distanceTo(this.trainPos) < SIGHT;
    if (near(n.pos) || chain.some((e) => e === this.trainEdge || near(e.mid) || near(e.to.pos))) return false;
    for (const e of chain) this.removeEdge(e);
    this.unJunction(n);
    return true;
  }

  // Turn a junction back into plain track (one of its ways has been taken away), sign and all.
  unJunction(node) {
    node.isJunction = false; node.left = node.right = null; node.washSide = null;
    const ie = node.inEdge;
    if (!ie) return;
    ie.objects = ie.objects.filter((o) => {
      if (o.userData.sign?.node !== node) return true;
      this.scene.remove(o); this.signs.delete(o.userData.sign);
      return false;
    });
  }

  // Make sure there is LOOKAHEAD metres of track on every route ahead of the train.
  expand(edge, d) {
    this.trainEdge = edge; this.trainPos = edge.pointAt(d, new V3());
    const queue = [[edge.to, edge.length - d]], seen = new Set();
    while (queue.length) {
      const [n, dist] = queue.shift();
      if (dist > LOOKAHEAD || seen.has(n)) continue;
      seen.add(n); // (a yard loop and its main line lead to the same node)
      this.generateOuts(n);
      for (const e of n.outs) queue.push([e.to, dist + e.length]);
    }
    // The other lines (ones the train can't reach any more) never end in sight either: one whose
    // end comes within SIGHT of the train carries on until it's out of sight. (Otherwise a branch
    // that's curled round near the line just stops short, in mid-air.)
    for (let k = 0; k < 4; k++) {
      let grew = false;
      for (const e of [...this.edges]) {
        const n = e.to;
        if (n.outs.length || n.stuck || n.pos.distanceTo(this.trainPos) > SIGHT) continue;
        this.generateOuts(n, true);
        if (!n.outs.length) n.stuck = true; // (boxed in: don't keep trying)
        grew = true;
      }
      if (!grew) break;
    }
  }

  // Delete track the train can no longer reach once it is far away.
  prune(train, pos) {
    const keep = new Set([train.edge, ...train.history]);
    const stack = [train.edge.to];
    while (stack.length) {
      const n = stack.pop();
      for (const e of n.outs) if (!keep.has(e)) { keep.add(e); stack.push(e.to); }
    }
    // A piece only goes once everything hanging off its end has gone too, so a branch that curls
    // back near the line doesn't leave a stray bit of track behind, floating in the middle of nowhere.
    // (and only beyond SIGHT, where expand() leaves ends be: or the two would keep growing and cutting it)
    const far = (e) => [e.from.pos, e.mid, e.to.pos].every((p) => p.distanceTo(pos) > SIGHT + 50);
    const memo = new Map();
    const removable = (e) => {
      if (memo.has(e)) return memo.get(e);
      memo.set(e, false);
      const ok = !keep.has(e) && far(e) && e.to.outs.every((c) => keep.has(c) || removable(c));
      memo.set(e, ok);
      return ok;
    };
    for (const e of [...this.edges].filter(removable)) this.removeEdge(e);
  }

  // A depot that new track ran through has been taken away: its yard loop goes too, so the line
  // carries straight on there (no junction to nowhere).
  dropYardLoop(loop) {
    const node = loop.from;
    if (!this.edges.has(loop)) return;
    for (const r of [...loop.to.outs]) this.removeEdge(r); // (the three roads)
    this.removeEdge(loop);
    this.unJunction(node);
  }

  removeEdge(e) {
    this.edges.delete(e);
    for (const o of e.objects) {
      this.scene.remove(o);
      if (o.userData.sign) this.signs.delete(o.userData.sign);
      o.traverse((c) => { if (c.geometry && !c.geometry.userData.shared) c.geometry.dispose(); if (c.isInstancedMesh) c.dispose(); });
    }
    this.unindexEdge(e);
    e.from.outs = e.from.outs.filter((x) => x !== e);
    if (e.to.inEdge === e) e.to.inEdge = null;
    this.onEdgeRemoved?.(e);
  }

  // ---------- spatial index for "how far is the nearest track?" ----------
  key(cx, cz) { return cx * 100003 + cz; }

  indexEdge(e) {
    const v = new V3();
    for (let d = 0; d <= e.length; d += 2) {
      e.pointAt(d, v);
      const k = this.key(Math.floor(v.x / CELL), Math.floor(v.z / CELL));
      let arr = this.grid.get(k);
      if (!arr) { arr = []; this.grid.set(k, arr); }
      arr.push({ e, x: v.x, y: v.y, z: v.z, ...trackMode(e, d) });
      if (!e.cells.includes(k)) e.cells.push(k);
    }
  }

  unindexEdge(e) {
    for (const k of e.cells) {
      const arr = this.grid.get(k).filter((p) => p.e !== e);
      if (arr.length) this.grid.set(k, arr); else this.grid.delete(k);
    }
  }

  nearest(x, z, maxR) {
    let best = maxR * maxR, bp = null;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), r = Math.ceil(maxR / CELL);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const arr = this.grid.get(this.key(cx + i, cz + j));
      if (!arr) continue;
      for (const p of arr) {
        const dx = p.x - x, dz = p.z - z, d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; bp = p; }
      }
    }
    return bp && { d: Math.sqrt(best), y: bp.y, mode: bp.mode, endDist: bp.endDist, depth: bp.depth };
  }
  // The same, and also the nearest point out in the open (not in a tunnel) and the nearest in a tunnel,
  // for where two tracks are close: the ground's shaped for the nearest, but mustn't bury the other's
  // rails or open up the other's tunnel (terrain.js)
  nearestEach(x, z, maxR) {
    let b = maxR * maxR, bo = b, bt = b, p = null, po = null, pt = null;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), r = Math.ceil(maxR / CELL);
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      const arr = this.grid.get(this.key(cx + i, cz + j));
      if (!arr) continue;
      for (const q of arr) {
        const dx = q.x - x, dz = q.z - z, d2 = dx * dx + dz * dz;
        if (d2 < b) { b = d2; p = q; }
        if (q.mode === 'tunnel') { if (d2 < bt) { bt = d2; pt = q; } } else if (d2 < bo) { bo = d2; po = q; }
      }
    }
    const out = (q, d2) => q && { d: Math.sqrt(d2), y: q.y, mode: q.mode, endDist: q.endDist, depth: q.depth, e: q.e };
    return { n: out(p, b), open: out(po, bo), tunnel: out(pt, bt) };
  }

  // ---------- meshes ----------
  buildEdgeMeshes(e) {
    let samples = [];
    const n = Math.ceil(e.length);
    for (let i = 0; i <= n; i++) {
      const d = (i / n) * e.length;
      const t = e.tangentAt(d, new V3());
      samples.push({ d, p: e.pointAt(d, new V3()), r: rightOf(t) });
    }
    // a depot road is only drawn up to where it merges into another road (which carries on for both)
    let drawLen = e.length;
    if (e.drawToU != null) {
      const k = samples.findIndex((s) => e.yard.local(s.p.x, s.p.z).u > e.drawToU);
      if (k > 0) { samples = samples.slice(0, k + 1); drawLen = samples[k].d; }
    }
    const ballast = [[-2.7, -0.9], [-1.7, 0.03], [1.7, 0.03], [2.7, -0.9]];
    const rail = (o) => [[o - 0.07, 0.12], [o - 0.07, RAIL_TOP], [o + 0.07, RAIL_TOP], [o + 0.07, 0.12]];
    // (a drawbridge's lifting middle carries its own track)
    const draw = e.crossing?.draw, g0 = draw ? e.length / 2 - draw.Zl : Infinity, g1 = draw ? e.length / 2 + draw.Zl : Infinity;
    const runs = draw ? [samples.filter((s) => s.d <= g0), samples.filter((s) => s.d >= g1)] : [samples];
    // (depot roads branching off another one are drawn just under it where they overlap)
    if (e.level && !this.ballastL) this.ballastL = [1, 2].map((k) => { const b = this.ballastMat.clone(); b.polygonOffset = true; b.polygonOffsetFactor = b.polygonOffsetUnits = k; return b; });
    const ballastMat = e.level ? this.ballastL[e.level - 1] : this.ballastMat;
    for (const [prof, mat, us] of [[ballast, ballastMat, 0.4], [rail(-0.75), this.railMat, 1], [rail(0.75), this.railMat, 1]]) {
      for (const run of runs) {
        const m = new THREE.Mesh(sweep(run, prof, us), mat);
        m.receiveShadow = true;
        this.add(e, m);
      }
    }
    const ds = [];
    for (let d = e.sleepersFrom ?? 0.4; d <= drawLen; d += 0.75) if (d < g0 || d > g1) ds.push(d);
    const count = ds.length;
    const inst = new THREE.InstancedMesh(this.sleeperGeo, this.sleeperMat, count);
    const dummy = new THREE.Object3D(), p = new V3(), t = new V3();
    for (let i = 0; i < count; i++) {
      const d = ds[i];
      e.pointAt(d, p); e.tangentAt(d, t);
      dummy.position.copy(p); dummy.position.y += 0.06;
      dummy.lookAt(p.x + t.x, p.y + 0.06 + t.y, p.z + t.z);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.receiveShadow = true;
    this.add(e, inst);
    // a rack rail up the middle of the steep bits, for the engine's cog wheel to climb by
    let run = null;
    const rack = (a, b) => {
      if (b - a < 4) return;
      const m = new THREE.Mesh(sweep(samples.slice(a, b + 1), [[-0.1, 0.1], [-0.1, 0.26], [0.1, 0.26], [0.1, 0.1]], 2.5), this.rackMat);
      m.receiveShadow = true;
      this.add(e, m);
    };
    for (let i = 0; i < samples.length; i++) {
      const j = Math.min(samples.length - 1, i + 3), k = Math.max(0, i - 3);
      const steep = Math.abs(samples[j].p.y - samples[k].p.y) > RACK * (samples[j].d - samples[k].d);
      if (steep && run === null) run = i;
      if ((!steep || i === samples.length - 1) && run !== null) { rack(run, i); run = null; }
    }
    for (const sp of e.spans) {
      if (sp.type === 'grand') continue; // built with its river or highway (crossings.js)
      (sp.type === 'tunnel' ? buildTunnel : buildBridge)((o) => this.add(e, o), e, sp);
    }
  }

  add(e, obj) { this.scene.add(obj); e.objects.push(obj); }

  // Big arrow sign 35 m before a junction showing which way the train will go.
  buildSign(node) {
    const e = node.inEdge;
    const d = e.length - 35;
    const p = e.pointAt(d, new V3());
    const t = e.tangentAt(d, new V3());
    const pos = p.clone().addScaledVector(rightOf(t), 5);
    const g = new THREE.Group();
    g.position.copy(pos);
    g.lookAt(pos.clone().sub(t));
    const post = new THREE.Mesh(this.postGeo, this.postMat);
    post.position.y = 2.5; post.castShadow = true; g.add(post);
    const mat = new THREE.MeshBasicMaterial({ map: this.texR, transparent: true, side: THREE.DoubleSide });
    const board = new THREE.Mesh(this.boardGeo, mat);
    board.position.set(0, 6.5, 0.2); g.add(board);
    g.userData.sign = { node, mat, board };
    this.signs.add(g.userData.sign);
    this.add(e, g);
  }

  updateSigns(upcomingNode, side, time) {
    for (const s of this.signs) {
      const active = s.node === upcomingNode;
      const sd = active ? side : s.node.defaultSide;
      s.mat.map = sd === 'left' ? this.texL : this.texR;
      s.board.scale.setScalar(active ? 1 + 0.1 * Math.sin(time * 6) : 1);
    }
  }
}
