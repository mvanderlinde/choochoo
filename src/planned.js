// The planned railway in the game (?tracks=planned): the track the train rides, built from the plan
// (plan.js, worked out a square at a time by plancell.js in a background worker) instead of grown
// out from the train (tracks.js). It's a TrackNetwork, so the rest of the game sees the same kinds of
// edges and nodes: only the building of them is different. A line's station is in the plan too (the
// train can come to it either way along the line: stationAt is how far along each way's edge it is).
//
// Every piece of the plan (a line, a curve through a junction, a loop) can be ridden either way, so
// each becomes two edges, one each way (only the first gets drawn). The nodes are the switches where
// pieces meet, one for each way the train can be heading through them: heading in towards their
// junction (where it picks a curve onto another line: left or right) or heading out of it (onto the
// line). Edges are built as the train comes near them and taken away again once it's gone by.
import * as THREE from 'three';
import { TrackNetwork, Edge } from './tracks.js';
import { findSpans, rightOf } from './structures.js';
import { mulberry32 } from './heights.js';
import { CELL, planCell } from './plancell.js';

const V3 = THREE.Vector3;
const LOOKAHEAD = 1500;  // build this much track ahead on every route (m)
const KEEP = 2500;       // ...and take away pieces this far from the train
const READY = 4500;      // have the plan for everywhere within this far of the train
const AROUND = 1300;     // ...and build every piece within this far of it, whichever way (the minimap
                         // shows all of them: past its edge, ~1 km, so it never shows one unfinished)

export class PlannedNetwork extends TrackNetwork {
  constructor(scene, seed, biome = null) {
    super(scene, seed);
    this.seed = seed; this.biome = biome;
    this.cells = new Map();   // "i,j" -> 'pending' | true
    this.arms = new Map();    // switch key -> its junction's data and the arm
    this.lineAt = new Map();  // switch key -> the line leaving it
    this.lineById = new Map();
    this.loopArms = [];       // the switches onto summit loops
    this.nodes = new Map();   // "key|in" / "key|out" -> node
    this.pieces = new Map();  // piece id -> [edge one way, edge the other way]
    this.workers = [];
    try {
      const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./planworker.js', import.meta.url), { type: 'module' });
        w.postMessage({ init: true, seed, biome });
        w.onmessage = ({ data }) => { w.busy = false; this.take(data.cell, data.result); this.pump(); };
        w.onerror = () => { w.dead = true; };
        this.workers.push(w);
      }
    } catch { this.workers = []; }
    this.queue = [];
    this.ready = this.need(0, 0, CELL * 0.8).then(() => undefined);
  }

  // ---------- the plan, a square at a time ----------
  // (resolves once every square within r of (x, z) is in)
  need(x, z, r) {
    const out = [];
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const k = `${i},${j}`, c = this.cells.get(k);
        if (c === true) continue;
        if (c) { out.push(c.promise); continue; }
        let done;
        const entry = { promise: new Promise((res) => { done = res; }), done, cell: [i, j], d: Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) };
        this.cells.set(k, entry);
        this.queue.push(entry);
        out.push(entry.promise);
      }
    }
    this.queue.sort((a, b) => a.d - b.d);
    this.pump();
    return Promise.all(out);
  }
  pump() {
    for (const w of this.workers) {
      if (w.busy || w.dead || !this.queue.length) continue;
      const e = this.queue.shift();
      w.busy = true;
      w.postMessage({ cell: e.cell });
    }
    // (no workers at all: work them out here, one a frame)
    if (!this.workers.some((w) => !w.dead) && this.queue.length && !this.pumping) {
      this.pumping = true;
      setTimeout(() => { this.pumping = false; const e = this.queue.shift(); if (e) this.take(e.cell, planCell(this.seed, e.cell)); this.pump(); }, 0);
    }
  }
  take([i, j], result) {
    const k = `${i},${j}`, entry = this.cells.get(k);
    if (entry === true) return;
    for (const v of result.verts) {
      v.armAt = new Map(v.arms.map((a) => [a.key, a]));
      for (const a of v.arms) { this.arms.set(a.key, { v, a }); if (a.loop) this.loopArms.push({ a, pts: v.curves.find((c) => c.summit)?.pts ?? [[a.x, a.y, a.z]] }); }
    }
    for (const l of result.lines) {
      if (this.lineById.has(l.id)) continue;
      this.lineById.set(l.id, l);
      this.lineAt.set(l.from, l); this.lineAt.set(l.to, l);
      l.box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, , z] of l.pts) { l.box[0] = Math.min(l.box[0], x); l.box[1] = Math.min(l.box[1], z); l.box[2] = Math.max(l.box[2], x); l.box[3] = Math.max(l.box[3], z); }
    }
    this.cells.set(k, true);
    this.aroundAt = null; // (build round the train again, with this square's pieces)
    entry?.done?.();
  }
  // the plan for a square, right now (if the train's got ahead of the worker)
  // (every square within 400 m: a switch can be just over the edge from its junction's square)
  needNow(x, z) {
    for (let i = Math.floor((x - 400) / CELL); i <= Math.floor((x + 400) / CELL); i++) {
      for (let j = Math.floor((z - 400) / CELL); j <= Math.floor((z + 400) / CELL); j++) {
        const k = `${i},${j}`;
        if (this.cells.get(k) === true) continue;
        const entry = this.cells.get(k);
        if (entry) this.queue = this.queue.filter((e) => e !== entry);
        this.take([i, j], planCell(this.seed, [i, j]));
        this.slowPlans = (this.slowPlans ?? 0) + 1; // (how often the worker fell behind)
      }
    }
  }

  // ---------- nodes and edges ----------
  node(key, dir) {
    const id = `${key}|${dir}`;
    let n = this.nodes.get(id);
    if (!n) {
      // (where the switch is: from its junction, or else from the end of the line it's on)
      const a = this.arms.get(key)?.a, l = this.lineAt.get(key), e = l && (l.from === key ? l.pts[0] : l.pts[l.pts.length - 1]);
      n = this.makeNode(a ? new V3(a.x, a.y, a.z) : e ? new V3(e[0], e[1], e[2]) : new V3(), 0, 0, 0, 0, 0);
      n.key = key; n.dir = dir; n.id = id;
      this.nodes.set(id, n);
    }
    return n;
  }

  // A piece of the plan as an edge from node `from` (and, the other way, to it): drawn the first way.
  // (station: a line's station, from the plan: built by main.js, via onEdgeAdded)
  piece(id, pts, from, to, back, station = null) {
    let pair = this.pieces.get(id);
    if (pair) return pair;
    const p = pts.map(([x, y, z]) => new V3(x, y, z)), q = p.map((v) => v.clone()).reverse();
    const a = new Edge(from, p), b = new Edge(back[0], q);
    a.to = to; b.to = back[1];
    a.spans = findSpans(a, {});
    b.spans = a.spans.map((s) => ({ ...s, a: a.length - s.b, b: a.length - s.a })).reverse();
    a.twin = b; b.twin = a; a.piece = b.piece = id;
    if (station) {
      // (how far along each way it is: the nearest point of the drawn track to the planned spot)
      const v = new V3();
      let best = 0, bd = Infinity;
      for (let d = 0; d <= a.length; d += 2) { a.pointAt(d, v); const dd = (v.x - station.x) ** 2 + (v.z - station.z) ** 2; if (dd < bd) { bd = dd; best = d; } }
      for (let d = best - 2; d <= best + 2; d += 0.1) { a.pointAt(d, v); const dd = (v.x - station.x) ** 2 + (v.z - station.z) ** 2; if (dd < bd) { bd = dd; best = d; } }
      a.wantsStation = true; a.stationAt = best; b.stationAt = a.length - best;
      a.stationSeed = hash(id) ^ this.seed;
    }
    pair = [a, b];
    this.pieces.set(id, pair);
    // (only the first is drawn and found by nearest(): the other is the same rails)
    this.buildEdgeMeshes(a); this.indexEdge(a);
    this.edges.add(a); this.edges.add(b);
    if (!to.inEdge) to.inEdge = a;
    if (!back[1].inEdge) back[1].inEdge = b;
    this.onEdgeAdded?.(a);
    return pair;
  }

  // Everything that leaves a node.
  generateOuts(node) {
    if (node.built) return;
    const info = this.arms.get(node.key);
    if (!info) {
      // (the train's got ahead of the background worker: work out the plan here, now)
      this.needNow(node.pos.x, node.pos.z);
      if (!this.arms.get(node.key)) return;
      return this.generateOuts(node);
    }
    const { v, a } = info;
    const outs = [];
    if (node.dir === 'out') {
      if (a.loop) {
        // (into a summit loop, round it either way)
        const c = v.curves.find((c) => c.summit);
        const [f, r] = this.piece(`${v.id}#summit`, c.pts, node, this.node(a.key, 'in'), [node, this.node(a.key, 'in')]);
        outs.push(f, r);
      } else {
        // (a junction's lines always come with it)
        const l = this.lineAt.get(a.key);
        if (l) {
          const [f, r] = this.piece(l.id, l.pts, this.node(l.from, 'out'), this.node(l.to, 'in'), [this.node(l.to, 'out'), this.node(l.from, 'in')], l.station);
          outs.push(l.from === a.key ? f : r);
        }
      }
    } else {
      // heading in to the junction: a curve onto each of its other lines (or round a turning loop)
      for (const c of v.curves) {
        if (c.summit) continue;
        if (c.loop && c.from === a.key) {
          const [f, r] = this.piece(`${v.id}#turn`, c.pts, node, this.node(a.key, 'out'), [node, this.node(a.key, 'out')]);
          outs.push(f, r);
        } else if (c.from === a.key || c.to === a.key) {
          const id = `${v.id}#${c.from}>${c.to}`;
          const [f, r] = this.piece(id, c.pts, this.node(c.from, 'in'), this.node(c.to, 'out'), [this.node(c.to, 'in'), this.node(c.from, 'out')]);
          outs.push(c.from === a.key ? f : r);
        }
      }
    }
    node.outs = outs.filter((e, i) => outs.indexOf(e) === i && e.from === node);
    node.built = true;
    node.isJunction = node.outs.length === 2;
    if (node.isJunction) {
      const right = rightOf(node.outs[0].tangentAt(0, new V3()));
      const lat = (e) => e.pointAt(40, new V3()).sub(node.pos).dot(right);
      const [A, B] = node.outs;
      if (lat(A) < lat(B)) { node.left = A; node.right = B; } else { node.left = B; node.right = A; }
      node.defaultSide = mulberry32(hash(node.id) ^ this.seed)() < 0.5 ? 'left' : 'right';
      if (node.inEdge && !node.signed) { this.buildSign(node); node.signed = true; }
    }
  }
  // The first edge: on a line near the middle of the world.
  start() {
    let best = null, bd = Infinity;
    for (const l of this.lineById.values()) {
      const m = l.pts[l.pts.length >> 1], d = Math.hypot(m[0], m[2]);
      if (d < bd) { bd = d; best = l; }
    }
    const n = this.node(best.from, 'out');
    this.generateOuts(n);
    return n.outs[0];
  }

  // Build every route ahead of the train out to LOOKAHEAD, and ask for the plan further round.
  expand(edge, d) {
    this.trainEdge = edge; this.trainPos = edge.pointAt(d, new V3());
    this.need(this.trainPos.x, this.trainPos.z, READY);
    const queue = [[edge.to, edge.length - d]], seen = new Set();
    while (queue.length) {
      const [n, dist] = queue.shift();
      if (dist > LOOKAHEAD || seen.has(n)) continue;
      seen.add(n);
      this.generateOuts(n);
      for (const e of n.outs) queue.push([e.to, dist + e.length]);
    }
    this.buildAround(this.trainPos);
  }
  // Every line, and every junction's curves, within AROUND of p, whichever way they go from the
  // train (every 40 m the train goes). There are no dead ends: a branch not taken still leads
  // somewhere, so it's on the minimap too.
  buildAround(p) {
    if (this.aroundAt && this.aroundAt.distanceTo(p) < 40) return;
    this.aroundAt = p.clone();
    const R = AROUND;
    for (const l of this.lineById.values()) {
      const [x0, z0, x1, z1] = l.box;
      if (p.x < x0 - R || p.x > x1 + R || p.z < z0 - R || p.z > z1 + R) continue;
      if (!l.pts.some(([x, , z]) => (x - p.x) ** 2 + (z - p.z) ** 2 < R * R)) continue;
      // (from whichever end's junction is in yet: no planning a square here and now for it, as
      // generateOuts would; the other gets its curves once its square comes in from the worker)
      const ends = [l.from, l.to].filter((k) => this.arms.has(k));
      if (ends.length) this.generateOuts(this.node(ends[0], 'out'));
      // (and the curves through the junctions at both ends)
      for (const k of ends) this.generateOuts(this.node(k, 'in'));
    }
    // (summit loops: from their switch)
    for (const { a, pts } of this.loopArms) {
      if (pts.some(([x, , z]) => (x - p.x) ** 2 + (z - p.z) ** 2 < R * R)) this.generateOuts(this.node(a.key, 'out'));
    }
  }

  // Take away pieces far from the train (not the one it's on or the ones it's just come along).
  prune(train, pos) {
    const keep = new Set([train.edge, ...train.history].map((e) => e.piece));
    for (const [id, [a, b]] of this.pieces) {
      if (keep.has(id)) continue;
      if ([a.from.pos, a.mid, a.to.pos].some((p) => p.distanceTo(pos) < KEEP)) continue;
      for (const e of [a, b]) {
        this.edges.delete(e);
        for (const o of e.objects) {
          this.scene.remove(o);
          if (o.userData.sign) { this.signs.delete(o.userData.sign); o.userData.sign.node.signed = false; }
          o.traverse((c) => { if (c.geometry && !c.geometry.userData.shared) c.geometry.dispose(); if (c.isInstancedMesh) c.dispose(); });
        }
        e.objects = [];
        // (its node is rebuilt when it's next needed)
        e.from.outs = []; e.from.built = false; e.from.isJunction = false;
        if (e.to.inEdge === e) e.to.inEdge = null;
      }
      this.unindexEdge(a);
      this.pieces.delete(id);
      this.onEdgeRemoved?.(a);
    }
  }
}

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
