// The planned railway in the game (the default; ?tracks=grown for the original): the track the train rides, built from the plan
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
import { TrackNetwork, Edge, grandSpans } from './tracks.js';
import { findSpans, rightOf, tunnelAbove, BRIDGE_BELOW } from './structures.js';
import { mulberry32, carvers, naturalHeight } from './heights.js';
import { GRAND_PIECE } from './plan.js';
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
    // (onReady(done, total): how many of the squares round the start are in yet, for the loading screen)
    this.ready = this.need(0, 0, CELL * 0.8, (done, total) => this.onReady?.(done, total)).then(() => undefined);
  }

  // ---------- the plan, a square at a time ----------
  // (resolves once every square within r of (x, z) is in; each(done, total) as each one comes in)
  need(x, z, r, each = null) {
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
    let n = 0;
    if (each) for (const p of out) p.then(() => each(++n, out.length));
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
      setTimeout(() => { this.pumping = false; const e = this.queue.shift(); if (e) this.take(e.cell, bare(() => planCell(this.seed, e.cell))); this.pump(); }, 0);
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
        this.take([i, j], bare(() => planCell(this.seed, [i, j])));
        this.slowPlans = (this.slowPlans ?? 0) + 1; // (how often the worker fell behind)
      }
    }
  }

  // ---------- nodes and edges ----------
  node(key, dir) {
    const id = `${key}|${dir}`;
    let n = this.nodes.get(id);
    if (!n) {
      // (where the switch is: from its junction, or else from the end of the line it's on; or, for
      // either end of a depot's piece of line, there)
      const a = this.arms.get(key)?.a, l = this.lineAt.get(key), e = l && (l.from === key ? l.pts[0] : l.pts[l.pts.length - 1]);
      const cut = key.includes('@') && this.cutOf(this.lineById.get(key.split('@')[0])), c = cut && cut.ends[+key.split('@')[1]];
      n = this.makeNode(a ? new V3(a.x, a.y, a.z) : c ? new V3(c[0], c[1], c[2]) : e ? new V3(e[0], e[1], e[2]) : new V3(), 0, 0, 0, 0, 0);
      n.key = key; n.dir = dir; n.id = id;
      this.nodes.set(id, n);
    }
    return n;
  }

  // A line's track, both ways: the first edge each way (fwd: from its `from` switch; back: from its
  // `to` switch). A line with a depot is in three pieces: up to the depot, past it (where its yard is
  // beside the line: a loop off the line and back, which only the train going the first way can turn
  // into, like a real depot's points), and on from it. So is a line with a grand bridge: its middle
  // piece is the bridge (crossings.js builds it, with its river or highway).
  line(l) {
    const out = (k) => this.node(k, 'out'), inn = (k) => this.node(k, 'in');
    if (!l.depot && !l.grand) {
      const [f, r] = this.piece(l.id, l.pts, out(l.from), inn(l.to), [out(l.to), inn(l.from)], { station: l.station });
      return { fwd: f, back: r };
    }
    // (a grand bridge's river or highway reshapes the land, so it's there before any of the line's track)
    const grand = l.grand && this.crossings ? this.crossings.place(l.grand, l.id) : null;
    const cut = this.cutOf(l), k0 = `${l.id}@0`, k1 = `${l.id}@1`;
    const [f0, r0] = this.piece(`${l.id}/0`, cut.pts[0], out(l.from), this.node(k0, 'f'), [this.node(k0, 'b'), inn(l.from)]);
    const [f1, r1] = this.piece(`${l.id}/1`, cut.pts[1], this.node(k0, 'f'), this.node(k1, 'f'), [this.node(k1, 'b'), this.node(k0, 'b')], { depot: l.depot, grand });
    const [f2, r2] = this.piece(`${l.id}/2`, cut.pts[2], this.node(k1, 'f'), inn(l.to), [out(l.to), this.node(k1, 'b')]);
    return { fwd: f0, back: r2, at: { [`${k0}|f`]: f1, [`${k1}|f`]: f2, [`${k1}|b`]: r1, [`${k0}|b`]: r0 } };
  }
  // Where a line's depot piece starts and ends (200 m either side of the depot's middle, as on the grown
  // track), or its grand bridge's (GRAND_PIECE on past the level deck either side): the line's points
  // cut there, into three.
  cutOf(l) {
    if (l.cut) return l.cut;
    const at0 = l.depot ?? l.grand, H = l.depot ? 200 : l.grand.flat + GRAND_PIECE;
    const P = l.pts, S = [0];
    for (let i = 1; i < P.length; i++) S.push(S[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][2] - P[i - 1][2]));
    let sc = 0, bd = Infinity;
    for (let i = 1; i < P.length; i++) {
      const [ax, , az] = P[i - 1], [bx, , bz] = P[i], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((at0.x - ax) * dx + (at0.z - az) * dz) / L2));
      const d = (ax + dx * t - at0.x) ** 2 + (az + dz * t - at0.z) ** 2;
      if (d < bd) { bd = d; sc = S[i - 1] + t * (S[i] - S[i - 1]); }
    }
    const at = (s) => {
      let i = 1;
      while (i < P.length - 1 && S[i] < s) i++;
      const t = (s - S[i - 1]) / Math.max(1e-6, S[i] - S[i - 1]);
      return P[i - 1].map((v, k) => v + (P[i][k] - v) * t);
    };
    const s0 = sc - H, s1 = sc + H, e0 = at(s0), e1 = at(s1);
    // (the points in between, not too near the cuts)
    const mid = (a, b) => P.filter((p, i) => S[i] > a + 1 && S[i] < b - 1);
    return (l.cut = { ends: [e0, e1], pts: [[P[0], ...mid(0, s0), e0], [e0, ...mid(s0, s1), e1], [e1, ...mid(s1, S[S.length - 1]), P[P.length - 1]]] });
  }

  // A piece of the plan as an edge from node `from` (and, the other way, to it): drawn the first way.
  // (stop: a line's station or depot, from the plan: built by main.js, via onEdgeAdded; and a depot's
  // yard loop then, here)
  piece(id, pts, from, to, back, { station = null, depot = null, grand = null, open = [0, 0] } = {}) {
    let pair = this.pieces.get(id);
    if (pair) return pair;
    const p = pts.map(([x, y, z]) => new V3(x, y, z)), q = p.map((v) => v.clone()).reverse();
    const a = new Edge(from, p), b = new Edge(back[0], q);
    a.to = to; b.to = back[1];
    // (a bridge or tunnel at the start carries on from the piece before: they meet at the same point)
    const n0 = naturalHeight(p[0].x, p[0].z) - p[0].y;
    // (no tunnel or bridge by a station: the ground round it is levelled to its platform, stations.js,
    // and the track's cutting or bank carries on from there)
    const at = station ? nearestAlong(a, station) : null;
    // (and none at a junction's switches, at its arms: a line ends its bridge or tunnel a little before,
    // and each curve stays out in the open until it's clear of the others from the same switch, openFrom)
    const atArm = (n) => String(n.key).includes('#'), openEnds = [Math.max(open[0], atArm(from) ? SWITCH_OPEN : 0), Math.max(open[1], atArm(to) ? SWITCH_OPEN : 0)];
    a.spans = findSpans(a, { depot: !!depot, prevEnd: openEnds[0] ? null : n0 > tunnelAbove(p[0].x, p[0].z) ? 'tunnel' : n0 < -BRIDGE_BELOW ? 'bridge' : null, open: station ? [at - (station.open ?? STATION_OPEN), at + (station.open ?? STATION_OPEN)] : null, openEnds });
    if (grand) { a.crossing = b.crossing = grand; a.spans = grandSpans(a, grand); }
    b.spans = a.spans.map((s) => ({ ...s, a: a.length - s.b, b: a.length - s.a })).reverse();
    a.twin = b; b.twin = a; a.piece = b.piece = id;
    if (station) {
      // (how far along each way it is: the nearest point of the drawn track to the planned spot)
      a.wantsStation = true; a.stationAt = at; b.stationAt = a.length - at;
      a.stationSeed = hash(id) ^ this.seed;
      a.stationTown = station.town; // (a mountain station's smaller village: plan.js, SPECIAL)
      a.stationLift = station.lift; // (a ski village's chairlift: which way it goes up the mountain, as planned)
    }
    if (depot) { a.wantsDepot = true; a.depotSide = depot.side; a.depotSeed = hash(id) ^ this.seed; }
    pair = [a, b];
    this.pieces.set(id, pair);
    // (only the first is drawn and found by nearest(): the other is the same rails)
    this.buildEdgeMeshes(a); this.indexEdge(a);
    this.edges.add(a); this.edges.add(b);
    if (!to.inEdge) to.inEdge = a;
    if (!back[1].inEdge) back[1].inEdge = b;
    this.onEdgeAdded?.(a);
    if (a.depot) {
      // (the depot's yard loop: the start of the piece becomes a junction, onto the main line or into
      // the yard; its edges go when the piece does)
      const outs = from.outs;
      from.outs = [a];
      const A = this.makeYardLoop(from, a);
      pair.extra = [A, ...Object.values(a.depot.roads)];
      for (const e of pair.extra) e.piece = id;
      pair.junction = from.outs;
      from.outs = outs;
      from.signed = true;
    }
    return pair;
  }

  // How far from each end a junction's curve stays out in the open (no bridge or tunnel): from its
  // switch till it's SWITCH_SEP from every other curve from that switch, so where two curves part
  // they're on the ground together, and each gets its own portal or deck once they're apart.
  openEnds(v, c) {
    const seg = (q, a, b) => {
      const abx = b[0] - a[0], abz = b[2] - a[2], L = abx * abx + abz * abz;
      const t = L ? Math.max(0, Math.min(1, ((q[0] - a[0]) * abx + (q[2] - a[2]) * abz) / L)) : 0;
      return Math.hypot(q[0] - a[0] - abx * t, q[2] - a[2] - abz * t);
    };
    const from = (pts, key, own) => {
      // (the others from that switch; a loop's own other end is one too, as both its ends are there)
      const others = v.curves.filter((o) => o !== c && (o.from === key || o.to === key)).map((o) => o.pts);
      if (own) others.push(own);
      let s = 0;
      for (let i = 0; i < pts.length; i++) {
        if (i) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]);
        let m = Infinity;
        for (const P of others) for (let j = 1; j < P.length; j++) m = Math.min(m, seg(pts[i], P[j - 1], P[j]));
        if (m >= SWITCH_SEP) return s + 6;
      }
      return s;
    };
    const P = c.pts, half = P.length >> 1, loop = c.from === c.to;
    return [from(P, c.from, loop ? P.slice(half) : null), from([...P].reverse(), c.to, loop ? P.slice(0, half + 1) : null)];
  }

  // Everything that leaves a node.
  generateOuts(node) {
    if (node.built || node.key === undefined) return; // (a depot yard's own nodes come with their edges)
    if (node.key.includes('@')) {
      // (either end of a depot's piece of line: on along the line; or, at its start going the first
      // way, into the depot's yard too)
      const l = this.lineById.get(node.key.split('@')[0]), e = this.line(l).at[node.id];
      const pair = this.pieces.get(e.piece);
      node.outs = pair.junction && e === pair[0] ? pair.junction : [e];
      node.built = true;
      node.isJunction = node.outs.length === 2;
      return;
    }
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
        const [f, r] = this.piece(`${v.id}#summit`, c.pts, node, this.node(a.key, 'in'), [node, this.node(a.key, 'in')], { open: this.openEnds(v, c) });
        outs.push(f, r);
      } else {
        // (a junction's lines always come with it)
        const l = this.lineAt.get(a.key);
        if (l) { const { fwd, back } = this.line(l); outs.push(l.from === a.key ? fwd : back); }
      }
    } else {
      // heading in to the junction: a curve onto each of its other lines (or round a turning loop)
      for (const c of v.curves) {
        if (c.summit) continue;
        if (c.loop && c.from === a.key) {
          const [f, r] = this.piece(`${v.id}#turn`, c.pts, node, this.node(a.key, 'out'), [node, this.node(a.key, 'out')], { open: this.openEnds(v, c) });
          outs.push(f, r);
        } else if (c.from === a.key || c.to === a.key) {
          const id = `${v.id}#${c.from}>${c.to}`;
          const [f, r] = this.piece(id, c.pts, this.node(c.from, 'in'), this.node(c.to, 'out'), [this.node(c.to, 'in'), this.node(c.from, 'out')], { open: this.openEnds(v, c) });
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
  // Which way at a junction leads soonest to a depot the train can turn into ('left' or 'right'), or
  // null if neither does within WASH_SEARCH (a dirty train heads for the wash: main.js). At a depot's
  // own points, into its yard. Searched over the plan (the lines and the junctions' curves), so
  // nothing's built for it; only as far as the plan's in yet.
  washWay(node) { return this.wayTo(node, false); }
  // The same, to a depot or a station, whichever's nearer (a train out of fuel heads for the end of the
  // ride: main.js).
  endWay(node) { return this.wayTo(node, true); }
  wayTo(node, stations) {
    if (!node.isJunction) return null;
    if (node.left.yard) return 'left';
    if (node.right.yard) return 'right';
    const dl = this.toStop(node.left, stations), dr = this.toStop(node.right, stations);
    return dl === Infinity && dr === Infinity ? null : dl <= dr ? 'left' : 'right';
  }
  // How far it is along edge e and on to the nearest depot the train can turn into (and with stations,
  // the nearest station either way), Infinity if none within WASH_SEARCH. (A depot's yard is only off
  // its line going from the line's first switch.)
  toStop(e, stations = false) {
    if (stations && e.stationAt != null) return e.stationAt;
    const len = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]); return s; };
    const lineLen = (l) => (l.len ??= len(l.pts));
    // (how far along the line its depot's points are: DEPOT_PIECE before its middle)
    const depotAt = (l) => {
      if (l.depotAt !== undefined) return l.depotAt;
      let im = 0, bd = Infinity;
      l.pts.forEach((p, i) => { const d = Math.hypot(p[0] - l.depot.x, p[2] - l.depot.z); if (d < bd) { bd = d; im = i; } });
      return (l.depotAt = Math.max(0, len(l.pts.slice(0, im + 1)) - DEPOT_PIECE));
    };
    // (how far along the line its station is)
    const stationAt = (l) => {
      if (l.stationAt !== undefined) return l.stationAt;
      let im = 0, bd = Infinity;
      l.pts.forEach((p, i) => { const d = Math.hypot(p[0] - l.station.x, p[2] - l.station.z); if (d < bd) { bd = d; im = i; } });
      return (l.stationAt = len(l.pts.slice(0, im + 1)));
    };
    const best = new Map(), queue = [[e.length, e.to.key, e.to.dir]];
    while (queue.length) {
      let k = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i][0] < queue[k][0]) k = i;
      const [d, key, dir] = queue.splice(k, 1)[0], id = `${key}|${dir}`;
      if (d > WASH_SEARCH) return Infinity;
      if (dir === 'goal') return d; // (the nearest stop)
      if (best.has(id)) continue;
      best.set(id, d);
      const go = (dd, k2, dir2) => { if (!best.has(`${k2}|${dir2}`)) queue.push([d + dd, k2, dir2]); };
      const goal = (dd) => queue.push([d + dd, '', 'goal']);
      if (key.includes('@')) {
        // (either end of a depot's piece of line: at its start going the first way, the depot's points)
        const [lid, end] = key.split('@'), l = this.lineById.get(lid);
        if (!l) continue;
        if (end === '0' && dir === 'f') return d;
        const at = depotAt(l);
        if (dir === 'f') go(lineLen(l) - at - 2 * DEPOT_PIECE, l.to, 'in');
        else go(end === '0' ? at : at + 2 * DEPOT_PIECE, l.from, 'in');
        continue;
      }
      const info = this.arms.get(key);
      if (!info) continue; // (not planned yet)
      const { v, a } = info;
      if (dir === 'out') {
        if (a.loop) { const c = v.curves.find((c) => c.summit); if (c) go(len(c.pts), key, 'in'); continue; }
        const l = this.lineAt.get(key);
        if (!l) continue;
        if (stations && l.station) goal(l.from === key ? stationAt(l) : lineLen(l) - stationAt(l));
        else if (l.from === key) { if (l.depot) goal(depotAt(l)); else go(lineLen(l), l.to, 'in'); }
        else go(lineLen(l), l.from, 'in');
      } else {
        for (const c of v.curves) {
          if (c.summit) continue;
          if (c.loop && c.from === key) go(len(c.pts), key, 'out');
          else if (c.from === key) go(len(c.pts), c.to, 'out');
          else if (c.to === key) go(len(c.pts), c.from, 'out');
        }
      }
    }
    return Infinity;
  }

  // The first edge: a depot's piece of line near the middle of the world (the ride starts asleep in its
  // sleeping shed: main.js), or else on the line nearest the middle.
  start() {
    let best = null, bd = Infinity;
    for (const l of this.lineById.values()) {
      const m = l.depot ?? { x: l.pts[l.pts.length >> 1][0], z: l.pts[l.pts.length >> 1][2] }, d = Math.hypot(m.x, m.z) + (l.depot ? 0 : 2000);
      if (d < bd) { bd = d; best = l; }
    }
    const { fwd } = this.line(best);
    return best.depot ? this.line(best).at[`${best.id}@0|f`] : fwd;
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
      const yard = this.pieces.get(id).extra ?? [];
      for (const e of [a, b, ...yard]) {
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
      for (const e of [a, ...yard]) this.unindexEdge(e);
      this.pieces.delete(id);
      this.onEdgeRemoved?.(a);
    }
  }
}

// (the plan is worked out over the land as the seed makes it, without the rivers and highways under
// the grand bridges carved into it, as in the background worker: they come from the plan)
function bare(f) {
  const kept = [...carvers];
  carvers.clear();
  try { return f(); } finally { for (const c of kept) carvers.add(c); }
}
// How far along edge e is the nearest point of its track to p.
function nearestAlong(e, p) {
  const v = new V3();
  let best = 0, bd = Infinity;
  for (let d = 0; d <= e.length; d += 2) { e.pointAt(d, v); const dd = (v.x - p.x) ** 2 + (v.z - p.z) ** 2; if (dd < bd) { bd = dd; best = d; } }
  for (let d = best - 2; d <= best + 2; d += 0.1) { e.pointAt(d, v); const dd = (v.x - p.x) ** 2 + (v.z - p.z) ** 2; if (dd < bd) { bd = dd; best = d; } }
  return best;
}
const SWITCH_OPEN = 15; // (no tunnel or bridge this near a junction's switch...)
const SWITCH_SEP = 20;  // (...nor till a curve from it is this far from the others: as far as the curves keep to the same heights, plan.js joinUp)
const DEPOT_PIECE = 200; // (a depot's piece of line: this far either side of its middle, cutOf)
const WASH_SEARCH = 12000; // (how far a dirty train looks for a depot, or a train out of fuel for a stop: wayTo)
const STATION_OPEN = 120; // (no tunnel or bridge this far either side of a station: its platform and the easing either side)

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
