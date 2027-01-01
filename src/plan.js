// The planned railway network (prototype): instead of growing track out from the train piece by
// piece, the whole world's network is decided up front from the seed, so lines can't cross.
//
// - Block centres sit on a jittered hexagonal grid. The railway runs round the blocks: its lines are
//   the borders between neighbouring blocks (a Voronoi diagram), so they never cross, and where three
//   blocks meet, three lines meet at a junction.
// - Each junction is a wye: every line coming in splits into a curve to the left and a curve to the
//   right, onto the other two lines. So whichever way the train arrives, there's a choice.
// - Now and then a line is left out (at most one per junction), so some blocks are bigger and some
//   junctions are just a bend.
// - Each line is routed over the land within its own strip (the kite between its two junctions and
//   the two block centres either side): strips don't overlap, so routes can't cross. The route bends
//   gently (trains can't turn sharply), winds to ease steep climbs, and keeps to the land where it
//   can (but may bridge across a bay or inlet of the sea).
import { naturalHeight, mulberry32, WATER_Y, biomeWeights, massifUp, mountainMask, smooth, mix, snowiness } from './heights.js';
import { coastDistance, mountainCentres } from './biomes.js';

export const SPACING = 1400;   // between block centres (m)
const JITTER = 0.15;           // how far block centres wander off the grid (fraction of SPACING)
export const ARM = 150;        // a junction's switches are this far out from its middle, on each line
const DROP = 0.08;             // chance a line is left out (at most one at each junction)
const MARGIN = 35;             // routes keep this far inside their strip (so neighbours are 2x this apart)
const MIN_GAP = (95 * Math.PI) / 180; // lines leave a junction at least this far apart
export const MAX_GRADE = 0.2;  // steepest the line climbs in the mountains (a toddler's railway: up the mountainside!)
const LEVEL_RUN = 50;        // (how far from its switch a curve keeps level with the one it parts from: till they're PART_FROM apart)
const JUNCTION_LIFT = 25;    // (a junction is at most this far above or below its own ground; in gentle
                             // country it keeps much closer: see setY)
const BED_Y = WATER_Y + 2;   // the track bed never goes lower than this (a cutting below it would flood)
const TUNNEL_COVER = 10;     // (the game makes a tunnel where the land is this much above the track: structures.js)
const ARM_DY = 10;           // (a gentle junction's switches are at most this above or below its level)
const GENTLE_FILL = 4;       // ...and this far above it (higher: a bridge over dry land)
const GENTLE_CUT = 8;        // in gentle country the line keeps within this of the land (deeper: a tunnel)
const LOW_GRADE = 0.14;        // ...and in gentle country, where it runs smooth and steady
const STEP = 16;               // route step (m)
const TURN = [-0.16, -0.08, 0, 0.08, 0.16]; // heading changes per step (at most: a 100 m radius)

const H = Math.sqrt(3) / 2;
const MOUNTAIN_ROOM = 1400; // blocks next to a mountain's are at least this far from its middle
const hash = (seed, i, j, k = 0) => mulberry32(((i * 73856093) ^ (j * 19349663) ^ (k * 83492791) ^ Math.imul(seed, 2654435761)) >>> 0);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---------- block centres and the Delaunay triangulation between them ----------
// The nearest mountain to (x, z) that has a block of its own. Two mountains close together are one
// massif with two summits: only one of them (the one further west) gets the block and its loop.
const TWIN = 1600;
function mainMountain(x, z) {
  const main = (m) => !mountainCentres(m.x, m.z).some((o) => o.d > 1 && o.d < TWIN && (o.x < m.x || (o.x === m.x && o.z < m.z)));
  const ms = mountainCentres(x, z).filter(main).sort((a, b) => a.d - b.d);
  return ms[0] ?? { x: 0, z: 0, d: Infinity };
}
// (the grid point nearest (x, z))
const latticeOf = (x, z) => { const j = Math.round(z / (SPACING * H)); return [Math.round(x / SPACING - 0.5 * (j & 1)), j]; };
function site(seed, i, j) {
  const r = hash(seed, i, j); r();
  const x = (i + 0.5 * (j & 1)) * SPACING, z = j * SPACING * H;
  // A mountain is the middle of a block of its own, so the line round that block runs round the
  // mountain's high shoulder, just below the summits, and the lines out from it climb up the mountainside.
  const m = mainMountain(x, z);
  let px = x + (r() * 2 - 1) * JITTER * SPACING, pz = z + (r() * 2 - 1) * JITTER * SPACING * H;
  if (m.d < SPACING * 2.2) {
    const [mi, mj] = latticeOf(m.x, m.z);
    if (mi === i && mj === j) return { i, j, key: `${i},${j}`, x: m.x, z: m.z, mountain: true };
    // (the blocks round a mountain keep well back from it, leaving room for its summit loop)
    const d = Math.hypot(px - m.x, pz - m.z);
    // (each a different distance back, or several would sit on one circle round it, which puts
    // junctions right on top of each other)
    const want = MOUNTAIN_ROOM + r() * 200;
    if (d < want) { px = m.x + ((px - m.x) / d) * want; pz = m.z + ((pz - m.z) / d) * want; }
  }
  return { i, j, key: `${i},${j}`, x: px, z: pz };
}

function circum(a, b, c) {
  const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
  const a2 = a.x * a.x + a.z * a.z, b2 = b.x * b.x + b.z * b.z, c2 = c.x * c.x + c.z * c.z;
  const x = (a2 * (b.z - c.z) + b2 * (c.z - a.z) + c2 * (a.z - b.z)) / d;
  const z = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { x, z, r2: (a.x - x) ** 2 + (a.z - z) ** 2 };
}

// Bowyer-Watson (fine for the hundred or so block centres round one area)
function delaunay(pts) {
  const big = 1e7, s0 = { x: -big, z: -big, sup: true }, s1 = { x: big, z: -big, sup: true }, s2 = { x: 0, z: big, sup: true };
  let tris = [{ v: [s0, s1, s2], c: circum(s0, s1, s2) }];
  for (const p of pts) {
    const bad = [], keep = [];
    for (const t of tris) ((p.x - t.c.x) ** 2 + (p.z - t.c.z) ** 2 < t.c.r2 ? bad : keep).push(t);
    const edges = new Map();
    for (const t of bad) for (let k = 0; k < 3; k++) {
      const a = t.v[k], b = t.v[(k + 1) % 3], id = [a, b].map((v) => v.key ?? `s${v.x},${v.z}`).sort().join('|');
      if (edges.has(id)) edges.set(id, null); else edges.set(id, [a, b]);
    }
    tris = keep;
    for (const e of edges.values()) if (e) tris.push({ v: [e[0], e[1], p], c: circum(e[0], e[1], p) });
  }
  return tris.filter((t) => !t.v.some((v) => v.sup));
}

// ---------- the plan for an area ----------
// Returns the junctions, lines and the curves through each junction within (x0, z0)-(x1, z1).
// Everything is decided by the seed alone, so planning overlapping areas gives the same answer.
export function planArea(seed, x0, z0, x1, z1) {
  const pad = SPACING * 4.8;
  const i0 = Math.floor((x0 - pad) / SPACING), i1 = Math.ceil((x1 + pad) / SPACING);
  const j0 = Math.floor((z0 - pad) / (SPACING * H)), j1 = Math.ceil((z1 + pad) / (SPACING * H));
  const sites = [];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) sites.push(site(seed, i, j));
  const T = [performance.now()];
  const tris = delaunay(sites);
  T.push(performance.now());

  // junctions: one per triangle (its circumcentre), named by its three block centres
  const inside = (p, m) => p.x > x0 - m && p.x < x1 + m && p.z > z0 - m && p.z < z1 + m;
  const verts = new Map(), byEdge = new Map();
  for (const t of tris) {
    const keys = t.v.map((v) => v.key).sort();
    const v = { id: keys.join('/'), x: t.c.x, z: t.c.z, sites: t.v, lines: [] };
    if (!inside(v, SPACING * 3.8)) continue;
    place(v);
    verts.set(v.id, v);
    for (let k = 0; k < 3; k++) {
      const a = t.v[k], b = t.v[(k + 1) % 3], id = [a.key, b.key].sort().join('|');
      (byEdge.get(id) ?? byEdge.set(id, { id, a, b, ends: [] }).get(id)).ends.push(v);
    }
  }
  T.push(performance.now());
  // lines: one between each pair of junctions whose triangles share a side
  let lines = [];
  for (const e of byEdge.values()) {
    if (e.ends.length !== 2) continue;
    const [p, q] = e.ends;
    // (a line much shorter than its two junctions need is always left out, if it can be)
    const short = Math.hypot(p.x - q.x, p.z - q.z) < 2 * ARM + 220;
    lines.push({ id: e.id, p, q, sides: [e.a, e.b], short, roll: short ? -1 : hash(seed, 7, 7, hashStr(e.id))(), seed });
  }
  // (no junctions out at sea: lines to one are left out)
  // (nor up among a mountain's summits)
  for (const v of verts.values()) v.sea = v.noRoom || atSea(v.x, v.z, 220) || massifUp(v.x, v.z) > 0.86;
  lines = lines.filter((l) => !l.p.sea && !l.q.sea);
  // (a line with both its junctions near the sea runs along the coast)
  for (const l of lines) l.coastal = atSea(l.p.x, l.p.z, 600) && atSea(l.q.x, l.q.z, 600);
  for (const l of lines) { l.p.lines.push(l); l.q.lines.push(l); }
  // leave a few lines out: one whose roll is the lowest at both its junctions (decided locally, so
  // every area agrees), never two at one junction
  for (const l of lines) {
    if (l.short) { l.dropped = true; continue; } // (too short to lay: always left out)
    if (l.roll > DROP) continue;
    const lowest = (v) => v.lines.length === 3 && v.lines.every((o) => o === l || o.roll > l.roll);
    l.dropped = lowest(l.p) && lowest(l.q);
  }
  const allLines = lines;
  lines = lines.filter((l) => !l.dropped);
  for (const v of verts.values()) v.lines = v.lines.filter((l) => !l.dropped);

  T.push(performance.now());
  // Each mountain: one junction on the line round it has a line up onto the shoulder and right round
  // the summits in a big loop, and back down, instead of a line heading away from the mountain. (The
  // loop is inside the mountain's own block, so it can't run into any other track.)
  for (const M of sites) {
    // (only mountains whose whole neighbourhood is planned here, so every area agrees about them)
    if (!M.mountain || !inside(M, SPACING * 2.6)) continue;
    // (best, a bend on the line round it: the loop's its third way, so it becomes a junction; or else a
    // junction whose line out from the mountain it takes the place of)
    const cands = [];
    for (const v of verts.values()) {
      if (!v.sites.includes(M) || v.sea) continue;
      if (Math.hypot(v.x - M.x, v.z - M.z) < SUMMIT_C + 120) continue;
      if (v.lines.length === 2) { cands.push({ v, bend: true, roll: v.lines[0].roll - 2 }); continue; }
      if (v.lines.length !== 3) continue;
      const out = v.lines.find((l) => !l.sides.includes(M)), o = out && (out.p === v ? out.q : out.p);
      if (out && o.lines.length === 3) cands.push({ v, out, o, roll: out.roll });
    }
    // a circle round the mountain is kept for its summit loop: the lines round the mountain keep out
    // of it (if there's room for a loop at all: not if another mountain's too close)
    const cell = [...verts.values()].filter((w) => w.sites.includes(M) && !w.sea).sort((a, b) => Math.atan2(a.x - M.x, a.z - M.z) - Math.atan2(b.x - M.x, b.z - M.z));
    // (measured to the lines round it that are really there: where junctions are left out, at sea say,
    // there's no line to keep clear of)
    const ring = lines.filter((l) => !l.dropped && l.sides.includes(M));
    const reserve = Math.min(SUMMIT_RMAX + MARGIN + 60, ...ring.map((l) => distSeg(M.x, M.z, l.p, l.q))) - 60;
    M.why = { reserve, cell: cell.map((w) => [Math.hypot(w.x - M.x, w.z - M.z) | 0, w.lines.length]), cands: cands.map((c) => [Math.hypot(c.v.x - M.x, c.v.z - M.z) | 0, c.bend ? 'bend' : 'out']) };
    if (reserve - MARGIN < SUMMIT_RMIN) { M.noLoop = 'no room'; continue; }
    if (!cands.length) { M.noLoop = 'no junction for it'; continue; }
    // (the one whose loop is least buried in the mountain: try a loop from each; none if even the best
    // would be in tunnel for more than a quarter of the way)
    M.reserve = reserve;
    for (const c of cands) {
      // (laid as it would be: its branch heads into the gap between the two lines round the mountain)
      const d = Math.hypot(c.v.x - M.x, c.v.z - M.z), len = Math.max(90, d - (reserve - 20));
      const keep = c.v.lines.filter((l) => l !== c.out).map((l) => { const o = l.p === c.v ? l.q : l.p; return Math.atan2(o.x - c.v.x, o.z - c.v.z); });
      const toM = Math.atan2(M.x - c.v.x, M.z - c.v.z);
      let a = toM;
      if (keep.length === 2) { const mid = keep[0] + wrap(keep[1] - keep[0]) / 2; a = Math.abs(wrap(mid - toM)) < Math.PI / 2 ? mid : wrap(mid + Math.PI); }
      const A = { x: c.v.x + Math.sin(a) * len, z: c.v.z + Math.cos(a) * len, a, len };
      const g0 = groundAround(c.v), vy = Math.max(g0, Math.min(g0 + JUNCTION_LIFT, ground(A.x, A.z) - 5));
      A.y = vy + loopRise(vy, A);
      const loop = summitLoop({ y: vy }, A, M);
      c.tunnel = loop.failed ? 1 : buried(loop.pts);
      // (and whose lines round the mountain can climb to it from their other ends)
      const steep = c.v.lines.filter((l) => l !== c.out).some((l) => {
        const o = l.p === c.v ? l.q : l.p, run = Math.hypot(o.x - c.v.x, o.z - c.v.z) - 2 * ARM;
        return Math.abs(vy - groundAround(o)) - 2 * JUNCTION_LIFT > 0.7 * MAX_GRADE * run;
      });
      c.gap = c.tunnel - (c.bend ? 0.03 : 0) + (steep ? 2 : 0);
    }
    M.reserve = undefined;
    const bestC = cands.reduce((a, b) => (b.gap < a.gap ? b : a));
    if (bestC.gap >= 2) { M.noLoop = 'its junctions are too steep from their neighbours'; continue; }
    if (bestC.tunnel > 0.25) { M.noLoop = `too buried (best ${(bestC.tunnel * 100).toFixed(0)}% tunnel)`; continue; }
    const { v, out, o } = bestC;
    if (out) {
      out.dropped = true;
      v.lines = v.lines.filter((l) => l !== out); o.lines = o.lines.filter((l) => l !== out);
    }
    v.summit = M; v.summitOut = out ? { out, o } : null;
    M.cell = cell; M.reserve = reserve;
  }
  lines = lines.filter((l) => !l.dropped);

  // each junction's arms: which way each line leaves it (spread at least MIN_GAP apart)
  const makeArms = (v, keepY = false) => {
    // (the junction is level: at the average height of the ground round it, not whatever crag or
    // gully happens to be right in the middle)
    if (!keepY) setY(v);
    v.arms = armsOf(v);
  };
  const setY = (v) => {
    v.y = v.y0 = groundAround(v);
    // In gentle country, close to its ground (its level, flat): not so low that a knoll somewhere
    // round it buries its curves in a tunnel, nor so high they're up on bridges. If one of its lines
    // climbs into the mountains, though, the junction's level may be lifted or sunk for it as in the
    // mountains (so that line can make its climb), but only that line's switch goes up or down:
    // the rest stay at the flat level (see the switches' heights, after relax())
    v.flat = mountainness(v.x, v.z) === 0;
    v.gentle = v.flat && v.lines.every((l) => { const o = l.p === v ? l.q : l.p; return mountainness(o.x, o.z) === 0; });
    v.band = null;
    if (v.flat) {
      // (between no higher than a little above the lowest ground its curves cross, and no lower than
      // a cutting below the highest: if the ground's too rough for both, halfway)
      const [lo, hi] = groundRange(v);
      const band = [Math.max(BED_Y, hi - (TUNNEL_COVER - 1)), lo + GENTLE_FILL + 2];
      if (band[0] > band[1]) band.fill((band[0] + band[1]) / 2);
      v.level = Math.min(band[1], Math.max(band[0], v.y));
      if (v.gentle) { v.band = band; v.y = v.level; }
    }
    // (a mountain's summit-loop junction sits partway up towards where the loop heads onto the
    // mountainside, but not far above its own ground: the lines to it have to get up there too)
    if (v.summit) {
      const M = v.summit, d = Math.hypot(M.x - v.x, M.z - v.z), k = Math.max(90, d - (M.reserve - 20)) / d;
      v.y = Math.max(v.y, Math.min(v.y0 + JUNCTION_LIFT, ground(v.x + (M.x - v.x) * k, v.z + (M.z - v.z) * k) - 5));
    }
  };
  const armsOf = (v) => {
    // (each line leaves towards the junction at its other end, but well inside its strip, which at the
    // junction is the wedge between the two blocks it runs between, however the arms are spread)
    const arms = v.lines.map((l) => {
      const a1 = Math.atan2(l.sides[0].x - v.x, l.sides[0].z - v.z), a2 = Math.atan2(l.sides[1].x - v.x, l.sides[1].z - v.z);
      const o = l.p === v ? l.q : l.p, toO = Math.atan2(o.x - v.x, o.z - v.z);
      let mid = a1 + wrap(a2 - a1) / 2;
      if (Math.abs(wrap(mid - toO)) > Math.PI / 2) mid = wrap(mid + Math.PI); // (the wedge the line's in)
      const half = Math.abs(wrap(a2 - a1)) / 2, give = Math.max(0, half - WEDGE_PAD);
      // (aimed at the junction at the other end, unless that's too near the strip's side)
      const off = Math.min(Math.max(wrap(toO - mid), -give), give);
      return { line: l, a: mid + off, lo: mid - give, hi: mid + give, len: ARM };
    });
    // (the summit loop's switch is far enough in that the loop goes round the foot of the summits)
    // (it heads into the gap between the two lines round the mountain, so they needn't be pushed aside)
    if (v.summit) arms.push({ loop: v.summit, a: (() => {
      const toM = Math.atan2(v.summit.x - v.x, v.summit.z - v.z);
      if (arms.length !== 2) return toM;
      const [p, q] = arms.map((a) => a.a), mid = p + wrap(q - p) / 2;
      return Math.abs(wrap(mid - toM)) < Math.PI / 2 ? mid : wrap(mid + Math.PI);
    })(), len: Math.max(90, Math.hypot(v.summit.x - v.x, v.summit.z - v.z) - (v.summit.reserve - 20)) });
    spread(arms);
    for (const arm of arms) if (arm.lo !== undefined) arm.a = arm.lo + Math.min(Math.max(wrap(arm.a - arm.lo), 0), arm.hi - arm.lo);
    // (and turned further in if the way on from its switch would still run too near a side of its strip)
    for (const arm of arms) {
      if (!arm.line) continue;
      const l = arm.line, o = l.p === v ? l.q : l.p, [s1, s2] = l.sides, mid = (arm.lo + arm.hi) / 2;
      const clear = (a) => [ARM + 10, ARM + 60].every((d) => {
        const x = v.x + Math.sin(a) * d, z = v.z + Math.cos(a) * d;
        return [[v, s1], [s1, o], [o, s2], [s2, v]].every(([p, q]) => distSeg(x, z, p, q) >= MARGIN + 5);
      });
      for (let k = 0; k < 20 && !clear(arm.a); k++) arm.a += Math.sign(wrap(mid - arm.a)) * Math.min(0.05, Math.abs(wrap(mid - arm.a)));
    }
    for (const arm of arms) {
      arm.x = v.x + Math.sin(arm.a) * arm.len; arm.z = v.z + Math.cos(arm.a) * arm.len;
      if (arm.line) (arm.line.p === v ? (arm.line.armP = arm) : (arm.line.armQ = arm));
    }
    // (the curves into a summit loop's branch climb on up towards the mountainside; its junction's other
    // switches come up towards it to meet them, see switchRange)
    for (const arm of arms) if (arm.loop) arm.y = v.y + loopRise(v.y, arm);
    return arms;
  };
  T.push(performance.now());
  for (const v of verts.values()) makeArms(v);
  T.push(performance.now());
  // Junctions next to each other mustn't be too far apart in height for the line between them to
  // climb, at the steepest it may there (allowing a bit for curves): where they are, both move towards
  // each other's height (a few times over, as moving one can put it out with its other neighbours).
  const climbable = (l) => 0.5 * 0.9 * mix(LOW_GRADE, MAX_GRADE, Math.min(mountainness(l.p.x, l.p.z), mountainness(l.q.x, l.q.z))) * Math.hypot(l.armP.x - l.armQ.x, l.armP.z - l.armQ.z);
  function relax() {
  const order = [...lines].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const l of order) l.can = climbable(l);
  for (let round = 0; round < 12; round++) {
    for (const l of order) {
      const dy = l.q.y - l.p.y, over = Math.abs(dy) - l.can;
      if (over <= 0) continue;
      // (a summit-loop junction stays put: its loop's already laid from its height)
      const fp = l.p.loopCurve ? 0 : l.q.loopCurve ? 1 : 0.5, k = Math.sign(dy) * over;
      // (but never more than JUNCTION_LIFT above or below its own ground: no junctions on towering
      // embankments or buried in hills; where that's not enough, the line winds to make the climb)
      const clampY = (v, y) => (v.y0 === undefined ? y : v.band ? Math.min(v.band[1], Math.max(v.band[0], y)) : Math.max(BED_Y, Math.min(v.y0 + JUNCTION_LIFT, Math.max(v.y0 - JUNCTION_LIFT, y))));
      if (!l.p.loopCurve) l.p.y = clampY(l.p, l.p.y + k * fp);
      if (!l.q.loopCurve) l.q.y = clampY(l.q, l.q.y - k * (1 - fp));
    }
  }
  }
  relax();
  // Lay each summit loop now. If one can't be laid, that junction is an ordinary one after all: its
  // line out from the mountain comes back, and the mountain keeps no circle for a loop.
  for (const v of verts.values()) {
    if (!v.summit) continue;
    const lp = v.arms.find((a) => a.loop), loop = summitLoop(v, lp, v.summit);
    if (!loop.failed) { v.loopCurve = loop; continue; }
    const M = v.summit;
    M.noLoop = loop.failed; M.reserve = undefined; v.summit = null;
    if (v.summitOut) {
      const { out, o } = v.summitOut;
      out.dropped = false; lines.push(out); v.lines.push(out); o.lines.push(out);
      makeArms(o, true);
    }
    makeArms(v, true);
  }
  relax();
  // In gentle country each switch sits at its own ground (within ARM_DY of the junction's level), and
  // the curves between them follow the land: a junction on a slope or a bumpy patch slopes with it,
  // instead of being dug into the high side and up on a bridge over the low side.
  for (const v of verts.values()) {
    if (!v.flat) continue;
    for (const a of v.arms) {
      if (!a.line) continue;
      const o = a.line.p === v ? a.line.q : a.line.p, up = mountainness(o.x, o.z) > 0;
      // (the curves between switches are 250 m or more: room to climb the 25 m a junction may be lifted)
      a.y = Math.max(BED_Y, up ? v.y : v.level + Math.max(-ARM_DY, Math.min(ARM_DY, ground(a.x, a.z) - v.level)));
    }
  }
  // In the mountains too, a switch on a slope below (or above) its junction moves down (or up) towards
  // its own ground, when that's the way its line is going anyway (so its climb's never any harder):
  // no switch out on a viaduct over the hillside below a junction on a knoll.
  for (const v of verts.values()) {
    if (v.flat) continue;
    for (const a of v.arms) {
      if (!a.line) continue;
      const o = a.line.p === v ? a.line.q : a.line.p, want = Math.max(BED_Y, ground(a.x, a.z)) - v.y;
      a.y = v.y + (want * (o.y - v.y) > 0 ? Math.sign(want) * Math.min(Math.abs(want), JUNCTION_LIFT, Math.abs(o.y - v.y)) : 0);
      if (a.y !== v.y) a.moved = v.y;
    }
    // (and no two switches further apart in height than the curve between them can climb: the one
    // moved further gives way, back towards the junction's height, where they all fit)
    for (let round = 0; round < 8; round++) for (const A of v.arms) for (const B of v.arms) {
      if (A === B || A.moved === undefined) continue;
      const lim = 0.8 * MAX_GRADE * Math.hypot(A.x - B.x, A.z - B.z), ya = A.y, yb = B.y ?? v.y;
      if (Math.abs(ya - yb) <= lim || (B.moved !== undefined && Math.abs(yb - v.y) > Math.abs(ya - v.y))) continue;
      const t = yb + Math.sign(ya - yb) * lim;
      A.y = (t - v.y) * (ya - v.y) > 0 && Math.abs(t - v.y) < Math.abs(ya - v.y) ? t : v.y;
    }
  }
  T.push(performance.now());
  const times = T.slice(1).map((t, i) => Math.round(t - T[i]));
  return { times, allLines, verts: [...verts.values()].filter((v) => inside(v, 0)), allVerts: verts, lines: lines.filter((l) => inside(l.p, 0) || inside(l.q, 0)), sites };
}

// sea, or within pad metres of it
// (by the water that's really there: an ocean region's coast formula alone isn't, where it blends
// into the land next door)
export function seaAt(x, z) {
  const bw = biomeWeights(x, z);
  return !!(bw.ocean && bw.oceanW > 0.3 && naturalHeight(x, z) < WATER_Y);
}
export function atSea(x, z, pad = 25) {
  if (seaAt(x, z)) return true;
  for (const r of [pad / 2, pad]) for (let k = 0; k < 8; k++) if (r > 0 && seaAt(x + Math.sin(k * 0.785) * r, z + Math.cos(k * 0.785) * r)) return true;
  return false;
}
// 0 in gentle country, 1 in the mountains (where the line may climb steeply)
export const mountainness = (x, z) => smooth(0.1, 0.5, Math.max(mountainMask(x, z), massifUp(x, z)));

// the height the line would like to be at: the lie of the land, but not down in the water
export const ground = (x, z) => Math.max(naturalHeight(x, z), WATER_Y + 2);

// How much the curves into a summit loop's branch climb (towards the mountainside there, at up to 15%
// over the branch's length)
function loopRise(y, arm) {
  return Math.min(Math.max(0, ground(arm.x, arm.z) - 5 - y), 0.15 * arm.len);
}
// the average height of the ground round a junction (its level)
// the lowest and highest ground anywhere the junction's curves might run
function groundRange(v) {
  let lo = Infinity, hi = -Infinity;
  for (const r of [0, 50, 100, ARM]) for (let k = 0; k < (r ? 12 : 1); k++) {
    const g = ground(v.x + Math.sin(k * 0.5236) * r, v.z + Math.cos(k * 0.5236) * r);
    lo = Math.min(lo, g); hi = Math.max(hi, g);
  }
  return [lo, hi];
}
function groundAround(v) {
  let sum = 0, cnt = 0;
  for (const r of [0, ARM * 0.5, ARM]) for (let k = 0; k < (r ? 6 : 1); k++) { sum += ground(v.x + Math.sin(k * 1.047) * r, v.z + Math.cos(k * 1.047) * r); cnt++; }
  return sum / cnt;
}
// how much of a line of points is in tunnel (the land 12 m or more above it)
export function buried(pts) {
  let all = 0, tun = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    all += d; if (naturalHeight(pts[i].x, pts[i].z) - pts[i].y > 12) tun += d;
  }
  return all ? tun / all : 0;
}

function distSeg(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
}

// Where a junction goes: the middle of the circle through its three block centres, unless that's
// out at sea (then the nearest dry land) or outside the triangle between them (then just inside it).
// Anywhere inside that triangle, the lines round the blocks still can't overlap: each line's strip is
// the two triangles from its junctions to the side between its two blocks.
// A junction keeps this far in from its triangle's sides. Two neighbouring junctions are on opposite
// sides of the side their triangles share, so they're always at least twice this apart: room for
// both junctions' curves and a line between them. (In a triangle too small for that, it goes in the
// middle, as far from the sides as it can be.)
const EDGE_ROOM = ARM + 110;
const WEDGE_PAD = 0.38; // (an arm stays at least this angle in from its strip's sides at the junction: ~22°)
function place(v) {
  placeRoom(v);
  if (!v.noRoom) placeFlat(v);
}
// In gentle country a junction on rough ground (a knoll on one side, a dip on the other) would have
// its curves in a tunnel or up on a bridge, as it's level: it moves to the flattest spot near by
// (still with room in its triangle, and off the sea).
const ROUGH = 12;
function placeFlat(v) {
  if (mountainness(v.x, v.z) > 0) return;
  const spread = (x, z) => { const [lo, hi] = groundRange({ x, z }); return hi - lo; };
  let best = { x: v.x, z: v.z, s: spread(v.x, v.z) };
  if (best.s <= ROUGH) return;
  const [a, b, c] = v.sites;
  const room = (x, z) => Math.min(sideDist(x, z, a, b, c), sideDist(x, z, b, c, a), sideDist(x, z, c, a, b));
  for (const r of [120, 240, 360]) for (let k = 0; k < 8; k++) {
    const x = v.x + Math.sin(k * 0.785 + r) * r, z = v.z + Math.cos(k * 0.785 + r) * r;
    if (room(x, z) < EDGE_ROOM || atSea(x, z, 220) || mountainness(x, z) > 0) continue;
    const sp = spread(x, z) + r * 0.01;
    if (sp < best.s - 2) best = { x, z, s: sp };
  }
  if (best.x !== v.x) { v.x = best.x; v.z = best.z; v.moved = true; }
}
function placeRoom(v) {
  const [a, b, c] = v.sites;
  const room = (x, z) => Math.min(sideDist(x, z, a, b, c), sideDist(x, z, b, c, a), sideDist(x, z, c, a, b));
  if (room(v.x, v.z) >= EDGE_ROOM && !atSea(v.x, v.z, 220)) return;
  const cands = [];
  const N = 18;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N - i; j++) {
    const u = i / N, w = j / N, x = a.x + (b.x - a.x) * u + (c.x - a.x) * w, z = a.z + (b.z - a.z) * u + (c.z - a.z) * w;
    const r = room(x, z);
    // (with room enough, the nearest such place to where it would be; otherwise the roomiest)
    // (and never so near a side that its own curves wouldn't fit: if there's nowhere like that on dry
    // land, it's a junction at sea, and left out)
    if (r >= ARM + 40) cands.push({ x, z, score: Math.min(r, EDGE_ROOM) * 1000 - Math.hypot(x - v.x, z - v.z) });
  }
  cands.sort((p, q) => q.score - p.score);
  const best = cands.find((p) => !atSea(p.x, p.z, 220));
  if (best) { v.x = best.x; v.z = best.z; v.moved = true; } else v.noRoom = true;
}
// how far (x, z) is inside the triangle's side a-b (negative: outside), c being the third corner
function sideDist(x, z, a, b, c) {
  const ex = b.x - a.x, ez = b.z - a.z, n = Math.hypot(ex, ez);
  const s = ((x - a.x) * ez - (z - a.z) * ex) / n, sc = ((c.x - a.x) * ez - (c.z - a.z) * ex) / n;
  return Math.sign(sc) * s;
}

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h; }

function spread(arms) {
  arms.sort((a, b) => a.a - b.a);
  for (let it = 0; it < 20; it++) {
    let moved = false;
    for (let k = 0; k < arms.length && arms.length > 1; k++) {
      const a = arms[k], b = arms[(k + 1) % arms.length];
      const gap = wrap(b.a - a.a + Math.PI) + Math.PI; // 0..2pi, counter-clockwise from a to b
      if (gap < MIN_GAP) { const f = (MIN_GAP - gap) / 2 + 0.001; a.a -= f; b.a += f; moved = true; }
    }
    if (!moved) break;
  }
}

// A line whose junctions at both ends have no other way on (it's all on its own, cut off from the rest
// of the railway: nowhere the train can ever get to)
export function isolated(l, live) {
  const others = (v) => v.arms.some((a) => (a.loop ? true : a.line !== l && live(a)));
  return !others(l.p) && !others(l.q);
}

// After routing: lines that lead only to turning loops that would run into each other are left out
// (taking the line away from the junction with the later name), over again until none do. Returns
// the lines left out. live(arm): its line was routed and is still in.
export function settle(lines, verts, live) {
  const out = [];
  for (let round = 0; round < 6; round++) {
    const discs = [];
    for (const v of verts) {
      const arms = v.arms.filter((a) => (a.loop ? true : live(a)));
      if (arms.length !== 1 || arms[0].loop) continue;
      const A = arms[0], c = Math.sqrt(LOOP_R * LOOP_R + 2 * LOOP_RS * LOOP_R), h = A.a + Math.PI;
      discs.push({ v, line: A.line, x: A.x + Math.sin(h) * c, z: A.z + Math.cos(h) * c, r: LOOP_R + 25 });
    }
    let changed = false;
    // (a turning loop that would run into another junction's curves: its line is left out)
    for (const a of discs) {
      if (a.line.left) continue;
      const hit = verts.some((w) => w !== a.v && w.arms.some((x) => (x.loop ? true : live(x))) && Math.hypot(a.x - w.x, a.z - w.z) < a.r + ARM + 10);
      if (hit) { a.line.left = true; out.push(a.line); changed = true; }
    }
    for (let i = 0; i < discs.length; i++) for (let j = i + 1; j < discs.length; j++) {
      const a = discs[i], b = discs[j];
      if (Math.hypot(a.x - b.x, a.z - b.z) > a.r + b.r || a.line.left || b.line.left) continue;
      const drop = a.v.id > b.v.id ? a : b;
      drop.line.left = true; out.push(drop.line); changed = true;
    }
    if (!changed) break;
  }
  return out;
}

// ---------- the curves through a junction ----------
// From each arm (heading in) to each other arm (heading out): a cubic curve tangent to both.
// (only arms whose line was routed: live(arm))
// A junction with just one line left (the others would have gone out to sea) is a turning loop: the
// line splits, runs round a big teardrop and comes back on itself, so the train can always go on.
// (a switch's height: settled, once its line's routed; or what it was planned as before that)
const yOf = (a, v) => a.fy ?? a.y ?? v.y;
export function junctionCurves(v, live = () => true) {
  const out = [];
  // the summit loop, round the mountain (if there's no way to fit one, the junction is just a bend)
  const summit = v.loopCurve;
  if (summit) out.push({ ...summit, pts: roundOff(summit.pts) });
  // (a line between two junctions that have nothing else is cut off from everything: it's left out, see
  // isolated(), and those junctions have no track at all)
  const arms = v.arms.filter((a) => (a.loop ? true : live(a) && !isolated(a.line, live)));
  if (arms.length === 1) return [...out, balloon(v, arms[0])];
  // (each curve is one piece of track, used both ways: from A to B is the same rails as from B to A)
  const curves = [];
  for (const [ia, A] of arms.entries()) for (const [ib, B] of arms.entries()) {
    if (ib <= ia) continue;
    const { pts, R } = curveBetween(A, B);
    curves.push({ from: A, to: B, pts, radius: R, v });
  }
  // (how far each point of a curve is from the other curves from the same switch, at either end: where
  // two curves part, they keep to the same heights till they're apart, see joinUp)
  const seg = (q, a, b) => {
    const abx = b.x - a.x, abz = b.z - a.z, L = abx * abx + abz * abz;
    const t = L ? Math.max(0, Math.min(1, ((q.x - a.x) * abx + (q.z - a.z) * abz) / L)) : 0;
    return Math.hypot(q.x - a.x - abx * t, q.z - a.z - abz * t);
  };
  const apart = (c, arm) => c.pts.map((q) => {
    let m = Infinity;
    for (const o of curves) if (o !== c && (o.from === arm || o.to === arm)) for (let j = 1; j < o.pts.length; j++) m = Math.min(m, seg(q, o.pts[j - 1], o.pts[j]));
    if (summit && (summit.from === arm || summit.to === arm)) for (let j = 1; j < summit.pts.length; j++) m = Math.min(m, seg(q, summit.pts[j - 1], summit.pts[j]));
    return m;
  });
  for (const c of curves) {
    const { from: A, to: B, pts } = c, sepA = apart(c, A), sepB = apart(c, B);
    pts.forEach((p, i) => { p.y = mix(yOf(A, v), yOf(B, v), i / (pts.length - 1)); });
    const G = (v.flat ? LOW_GRADE : MAX_GRADE) * 0.9;
    fitHeights(pts, yOf(A, v), yOf(B, v), G);
    joinUp(pts, A, B, G, sepA, sepB);
    out.push(c);
  }
  return out;
}
// A summit loop's final heights: its changes of grade rounded off (over 30 m or so either way), as the
// lines' and curves' are (taut's rounding, which a summit loop's own fitting keeps inside its corridor,
// can leave a sharp dip or crest where that's tight: the train would jolt over it). Its two ends (at its
// switch) stay where they are; rounding never makes it any steeper.
function roundOff(pts) {
  const n = pts.length;
  if (n < 3) return pts;
  let s = 0;
  const S = pts.map((p, i) => (s += i ? Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0));
  let y = pts.map((p) => p.y);
  const at = (z, t) => {
    let lo = 0, hi = n - 1;
    if (t <= S[0]) return z[0]; if (t >= S[hi]) return z[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= t) lo = m; else hi = m; }
    return z[lo] + (z[hi] - z[lo]) * (t - S[lo]) / Math.max(1e-6, S[hi] - S[lo]);
  };
  for (let pass = 0; pass < 24; pass++) {
    const z = y.slice();
    for (let i = 1; i < n - 1; i++) y[i] = (at(z, S[i] - 8) + 2 * z[i] + at(z, S[i] + 8)) / 4;
  }
  // (near its ends, which stay put, rounding could make it steeper: not past how steep it was)
  let gmax = 0;
  for (let i = 1; i < n; i++) if (S[i] - S[i - 1] > 1e-6) gmax = Math.max(gmax, Math.abs(pts[i].y - pts[i - 1].y) / (S[i] - S[i - 1]));
  y[0] = pts[0].y; y[n - 1] = pts[n - 1].y;
  const fwd = () => { for (let i = 1; i < n - 1; i++) { const d = (S[i] - S[i - 1]) * gmax; y[i] = Math.min(Math.max(y[i], y[i - 1] - d), y[i - 1] + d); } };
  fwd();
  for (let i = n - 2; i >= 1; i--) { const d = (S[i + 1] - S[i]) * gmax; y[i] = Math.min(Math.max(y[i], y[i + 1] - d), y[i + 1] + d); }
  fwd();
  return pts.map((p, i) => ({ ...p, y: y[i] }));
}
// The curve from switch A to switch B through their junction (its points, and its radius).
function curveBetween(A, B) {
  const ua = { x: Math.sin(A.a), z: Math.cos(A.a) }, ub = { x: Math.sin(B.a), z: Math.cos(B.a) };
  const theta = Math.acos(Math.max(-1, Math.min(1, ua.x * ub.x + ua.z * ub.z))); // angle between the arms
  const R = Math.min(A.len, B.len) * Math.tan(theta / 2), turn = Math.PI - theta, k = (4 / 3) * Math.tan(turn / 4) * R;
  const p0 = { x: A.x, z: A.z }, p1 = { x: A.x - ua.x * k, z: A.z - ua.z * k };
  const p3 = { x: B.x, z: B.z }, p2 = { x: B.x - ub.x * k, z: B.z - ub.z * k };
  // (points every 5 m or so, as on the lines: the game draws a smooth curve through them, and further
  // apart that would overshoot where the grade changes)
  const pts = [], N = Math.max(24, Math.ceil((Math.hypot(B.x - A.x, B.z - A.z) * 1.3) / 5));
  for (let i = 0; i <= N; i++) {
    const t = i / N, s = 1 - t;
    pts.push({ x: s * s * s * p0.x + 3 * s * s * t * p1.x + 3 * s * t * t * p2.x + t * t * t * p3.x,
      z: s * s * s * p0.z + 3 * s * s * t * p1.z + 3 * s * t * t * p2.z + t * t * t * p3.z });
  }
  return { pts, R };
}

const LOOP_R = 90, LOOP_RS = 150; // the turning loop's radius, and its legs' (where they split apart)
const SUMMIT_C = 620; // a mountain's summit-loop junction is at least this (plus a bit) from its middle
const SUMMIT_RMIN = 400;
const SUMMIT_RMAX = 760; // ...and at most this // the summit loop is at least this far from the mountain's middle (clear of the peaks)
function balloon(v, A, LOOP_R_ = LOOP_R, LOOP_RS_ = LOOP_RS, climb = false) {
  const LOOP_R = LOOP_R_, LOOP_RS = LOOP_RS_;
  // the legs curve apart (radius LOOP_RS) until they meet the loop's circle (centre on the line, beyond
  // the switch) head on; the loop goes round the far side of it
  const c = Math.sqrt(LOOP_R * LOOP_R + 2 * LOOP_RS * LOOP_R), al = Math.acos(LOOP_RS / (LOOP_RS + LOOP_R));
  const pts = [];
  // (a turning loop heads back in towards its junction; a summit loop on away from it, round the mountain)
  let x = A.x, z = A.z, h = climb ? A.a : A.a + Math.PI;
  const run = (k, ang) => {
    const n = Math.ceil(Math.abs(ang) / Math.abs(k) / 6), ds = Math.abs(ang) / Math.abs(k) / n;
    for (let i = 0; i < n; i++) { h += k * ds; x += Math.sin(h) * ds; z += Math.cos(h) * ds; pts.push({ x, z, y: v.y }); }
  };
  pts.push({ x, z, y: v.y });
  run(1 / LOOP_RS, al); run(-1 / LOOP_R, Math.PI + 2 * al); run(1 / LOOP_RS, al);
  pts[pts.length - 1] = { x: A.x, z: A.z, y: v.y };
  if (climb) fitHeights(pts, v.y, v.y);
  else { const G = (v.flat ? LOW_GRADE : MAX_GRADE) * 0.9; fitHeights(pts, yOf(A, v), yOf(A, v), G); joinUp(pts, A, A, G); }
  return { from: A, to: A, pts, radius: LOOP_R, v, loop: true, summit: climb, reach: c + LOOP_R };
}

// The summit loop: from its switch it curves round onto a ledge along the mountainside, at about
// the same height all the way round (so the land falls away below it and the summits tower above),
// right round the mountain and back to the switch. It keeps inside the mountain's own block.
function summitLoop(v, A, M) {
  const N = 90, dth0 = (2 * Math.PI) / N, RMIN = SUMMIT_RMIN, rm = M.reserve - MARGIN;
  // (no room for it: another mountain's too close)
  if (rm < RMIN) return { from: A, to: A, pts: [], v, loop: true, summit: true, failed: 'no room' };
  // the mountainside: the ground at each step round and each distance out (measured once a mountain)
  if (!M.prof || M.profR !== rm) {
    M.profR = rm;
    M.prof = Array.from({ length: N }, (_, k) => { const out = []; for (let rr = RMIN; rr <= rm; rr += 10) out.push([rr, ground(M.x + Math.sin(k * dth0) * rr, M.z + Math.cos(k * dth0) * rr)]); return out; });
  }
  // (starting from the step round nearest the switch)
  const sh = (((Math.round(Math.atan2(A.x - M.x, A.z - M.z) / dth0)) % N) + N) % N;
  const ths = Array.from({ length: N }, (_, k) => (sh + k) * dth0), prof = ths.map((_, k) => M.prof[(sh + k) % N]);
  // How far out it runs at each step round: chosen for the whole way round at once (dynamic
  // programming over the steps and the distances out), so that it keeps to the surface of the
  // mountainside, climbing or dropping no more steeply than it may, bending gently, as high up as it
  // can get, and starting and ending about level with its junction.
  const G = MAX_GRADE * 0.85, dth = (2 * Math.PI) / N, R = prof[0].length, MAXDR = 30;
  const y0 = A.y ?? v.y;
  let cost = prof[0].map(([, h]) => 3 * Math.abs(h - y0)), from = [];
  for (let k = 1; k < N; k++) {
    const next = new Array(R).fill(Infinity), back = new Array(R).fill(-1);
    for (let j = 0; j < R; j++) {
      const [rj, hj] = prof[k][j];
      for (let i = 0; i < R; i++) {
        const [ri, hi] = prof[k - 1][i];
        if (Math.abs(rj - ri) > MAXDR || cost[i] === Infinity) continue;
        const arc = ((ri + rj) / 2) * dth, gr = Math.abs(hj - hi) / arc;
        const c = cost[i] + arc + (gr > G ? 400 * (gr - G) * arc : 0) + 0.5 * Math.abs(rj - ri) - 0.15 * (hj - y0) * arc / 30;
        if (c < next[j]) { next[j] = c; back[j] = i; }
      }
    }
    from.push(back); cost = next;
  }
  let j = 0;
  cost = cost.map((c, i) => c + 3 * Math.abs(prof[N - 1][i][1] - y0));
  for (let i = 1; i < R; i++) if (cost[i] < cost[j]) j = i;
  const pick = new Array(N);
  for (let k = N - 1; k >= 0; k--) { pick[k] = j; if (k) j = from[k - 1][j]; }
  let r = pick.map((i, k) => prof[k][i][0]);
  for (let pass = 0; pass < 2; pass++) r = r.map((_, k) => (k === 0 || k === N - 1 ? r[k] : (r[k - 1] + 2 * r[k] + r[k + 1]) / 4));
  const target = Math.max(...pick.map((i, k) => prof[k][i][1]));
  const at = (k) => ({ x: M.x + Math.sin(ths[k]) * r[k], z: M.z + Math.cos(ths[k]) * r[k] });
  const head = (k) => { const p = at((k + N - 1) % N), q = at((k + 1) % N); return Math.atan2(q.x - p.x, q.z - p.z); };
  // the legs: from the switch round onto the ledge, and back
  for (let skip = 4; skip < N / 3; skip++) {
    const k0 = skip, k1 = N - skip;
    const legIn = bezier(A, A.a, at(k0), head(k0), 1 / 75, () => true);
    const legOut = bezier(at(k1), head(k1), A, A.a + Math.PI, 1 / 75, () => true);
    if (!legIn || !legOut) continue;
    const pts = [{ x: A.x, z: A.z }, ...legIn];
    for (let k = k0 + 1; k < k1; k++) pts.push(at(k));
    pts.push(at(k1), ...legOut);
    fitHeights(pts, y0, y0);
    return { from: A, to: A, pts, v, loop: true, summit: true, target };
  }
  return { from: A, to: A, pts: [], v, loop: true, summit: true, failed: 'legs' };
}

// Heights along a line of points: following the land, no steeper than MAX_GRADE, from y0 to y1.
function fitHeights(pts, y0, y1, G = MAX_GRADE * 0.9) {
  const last = pts.length - 1;
  let s = 0;
  const S = pts.map((p, i) => (s += i ? Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0)), L = S[last];
  for (const p of pts) p.y = ground(p.x, p.z);
  for (let pass = 0; pass < 4; pass++) {
    const y = pts.map((p) => p.y);
    for (let i = 1; i < last; i++) pts[i].y = (y[i - 1] + 2 * y[i] + y[i + 1]) / 4;
  }
  pts[0].y = y0;
  for (let i = 1; i <= last; i++) { const d = (S[i] - S[i - 1]) * G; pts[i].y = Math.min(Math.max(pts[i].y, pts[i - 1].y - d), pts[i - 1].y + d); }
  pts[last].y = y1;
  for (let i = last - 1; i >= 0; i--) { const d = (S[i + 1] - S[i]) * G; pts[i].y = Math.min(Math.max(pts[i].y, pts[i + 1].y - d), pts[i + 1].y + d); }
  // (then straightened, through the cut-and-fill corridor round that)
  const band = pts.map((p) => corridor(naturalHeight(p.x, p.z), p.y));
  band[0] = [y0, y0]; band[last] = [y1, y1];
  profile(pts, S, band);
}

// ---------- the track's heights: straight grades through a corridor ----------
const CUT = 9;   // cuttings up to this deep (deeper: a tunnel, structures.js)
const FILL = 5;  // embankments up to this high (higher: a bridge)
// The corridor at a point (land n, and y, where the track is now): [lowest, highest] the track may go.
function corridor(n, y) {
  const lo = Math.min(y, Math.max(BED_Y, n - CUT));
  const hi = Math.max(y, n < WATER_Y ? WATER_Y + 12 : n + FILL); // (over water it's a bridge anyway)
  return [lo, hi];
}
// Heights for points (at distances S along them) within their bands: the taut string through the
// corridor, i.e. the shortest way, made of straight grades that only change where the land makes them,
// with the changes then rounded off (vertical curves). Never steeper than the steepest way through.
function profile(pts, S, band, iron = false) {
  const y = taut(S, band, iron);
  for (let i = 0; i < pts.length; i++) pts[i].y = y[i];
}
function taut(S, band, iron = false) {
  const n = S.length, y = new Array(n);
  let a = 0, ya = band[0][0];
  y[0] = ya;
  while (a < n - 1) {
    let up = Infinity, dn = -Infinity, iu = -1, id = -1, next = -1, ny = 0;
    for (let k = a + 1; k < n; k++) {
      const ds = S[k] - S[a];
      if (ds < 1e-6) continue;
      const su = (band[k][1] - ya) / ds, sd = (band[k][0] - ya) / ds;
      // (the corridor closes: the string bends round the point that pinched it)
      if (sd > up) { next = iu; ny = band[iu][1]; break; }
      if (su < dn) { next = id; ny = band[id][0]; break; }
      if (su < up) { up = su; iu = k; }
      if (sd > dn) { dn = sd; id = k; }
    }
    if (next < 0) { next = n - 1; ny = band[n - 1][0]; }
    for (let i = a + 1; i <= next; i++) y[i] = ya + (ny - ya) * (S[i] - S[a]) / Math.max(1e-6, S[next] - S[a]);
    a = next; ya = ny;
  }
  const taut = y.slice();
  // (round off the bends, over 30 m or so, keeping in the corridor; by distance along, as the points
  // can be any way apart)
  const at = (z, s) => {
    let lo = 0, hi = n - 1;
    if (s <= S[0]) return z[0]; if (s >= S[hi]) return z[hi];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
    return z[lo] + (z[hi] - z[lo]) * (s - S[lo]) / Math.max(1e-6, S[hi] - S[lo]);
  };
  for (let pass = 0; pass < 24; pass++) {
    const z = y.slice();
    for (let i = 1; i < n - 1; i++) y[i] = Math.min(band[i][1], Math.max(band[i][0], (at(z, S[i] - 6) + 2 * z[i] + at(z, S[i] + 6)) / 4));
  }
  // (then for the final heights a little more, not kept in: where the corridor's edge is rough, keeping
  // to it would make the track saw up and down)
  if (iron) for (let pass = 0; pass < 6; pass++) {
    const z = y.slice();
    for (let i = 1; i < n - 1; i++) if (band[i][0] !== band[i][1]) y[i] = (at(z, S[i] - 4) + 2 * z[i] + at(z, S[i] + 4)) / 4;
  }
  // (and the rounding mustn't make it any steeper than the straight grades were, where the corridor's
  // edge pushed it back in)
  let gmax = 0;
  for (let i = 1; i < n; i++) if (S[i] - S[i - 1] > 1e-6) gmax = Math.max(gmax, Math.abs(taut[i] - taut[i - 1]) / (S[i] - S[i - 1]));
  for (let i = 1; i < n; i++) { const d = (S[i] - S[i - 1]) * gmax; y[i] = Math.min(Math.max(y[i], y[i - 1] - d), y[i - 1] + d); }
  for (let i = n - 2; i >= 0; i--) { const d = (S[i + 1] - S[i]) * gmax; y[i] = Math.min(Math.max(y[i], y[i + 1] - d), y[i + 1] + d); }
  // (and points that had to be just where they were, are)
  for (let i = 0; i < n; i++) if (band[i][0] === band[i][1]) y[i] = band[i][0];
  return y;
}

// ---------- the final heights, all joined up ----------
// Once the lines are routed, the heights of everything are settled together, so the ride carries on
// smoothly from a line through a junction's curve onto the next line:
// 1. each line's own heights: the straightest way through its corridor, its ends free to be wherever
//    suits it best;
// 2. each switch's height: where its line would like it, but near enough the junction's height that
//    the curves between its switches can climb between them (each within half of what the shortest
//    curve from it can climb of a middle height; only the junction and the line come into it, so every
//    square's plan has the same);
// 3. each line's heights again, from those switches;
// 4. the curves through each junction, carrying on the lines' grades through the switches (see
//    junctionCurves).
export function settleHeights(lines) {
  for (const l of lines) if (l.route && !l.route.free) l.route.free = freeEnds(l.route);
  for (const l of lines) if (l.route) {
    // (each end where the line would like it, as near as its junction lets it be; but never further
    // apart than the line can climb between them: then they come closer, within what their junctions
    // let them be if they can, or else a curve at one of them will have to be a little steeper)
    const Ip = switchRange(l.p, l.armP), Iq = switchRange(l.q, l.armQ), C = 0.98 * climb(l.route);
    let a = clampTo(l.route.free[0], Ip), b = clampTo(l.route.free[1], Iq);
    if (a - b > C) { a = Math.max(Ip[0], b + C); if (a - b > C) b = Math.min(Iq[1], a - C); if (a - b > C) { const m = (a + b) / 2; a = m + C / 2; b = m - C / 2; } }
    if (b - a > C) { b = Math.max(Iq[0], a + C); if (b - a > C) a = Math.min(Ip[1], b - C); if (b - a > C) { const m = (a + b) / 2; b = m + C / 2; a = m - C / 2; } }
    // (and a station or a depot, if there's a spot for one: which may move them)
    const st = pickStop(l, Ip, Iq, a, b);
    l.armP.fy = st ? st.a : a; l.armQ.fy = st ? st.b : b;
  }
  // (and in the mountains, no two switches of a junction further apart in height than the curve
  // between them can climb, leaving it its first and last LEVEL_RUN level with the curves it parts from
  // (see joinUp): the two come closer, each as far as its line can still climb to it)
  const ends = new Map();
  for (const l of lines) if (l.route) { const C = 0.98 * climb(l.route), st = !!l.route.stop; ends.set(l.armP, [l.armQ, C, st]); ends.set(l.armQ, [l.armP, C, st]); }
  const verts = new Set(lines.flatMap((l) => (l.route ? [l.p, l.q] : [])));
  for (const v of verts) {
    if (v.flat) continue;
    const arms = v.arms.filter((a) => ends.has(a) || (a.loop && a.y !== undefined)); // (a summit loop's switch stays put)
    for (let round = 0; round < 4; round++) for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) {
      const A = arms[i], B = arms[j], lim = curveGrade(v) * Math.max(0, Math.hypot(A.x - B.x, A.z - B.z) - 2 * LEVEL_RUN);
      const yA = A.fy ?? A.y, yB = B.fy ?? B.y, ex = Math.abs(yA - yB) - lim;
      if (ex <= 0.01) continue;
      const [hi, lo] = yA > yB ? [A, B] : [B, A];
      let dHi = -ex / 2, dLo = ex / 2;
      dHi = movable(hi, dHi); dLo = movable(lo, Math.min(ex - Math.abs(dHi), ex));
      if (Math.abs(dHi) + Math.abs(dLo) < ex) dHi = movable(hi, -(ex - Math.abs(dLo)));
      if (dHi) hi.fy += dHi; if (dLo) lo.fy += dLo;
    }
  }
  function movable(a, dy) {
    // as far as dy as a's line can still climb between its ends (not at all if it has a station or a
    // depot: that was fitted to its ends)
    if (!ends.has(a)) return 0;
    const [o, C, st] = ends.get(a), y = a.fy + dy;
    if (st) return 0;
    if (Math.abs(y - o.fy) <= C) return dy;
    const lim = o.fy + Math.sign(y - o.fy) * C;
    return (lim - a.fy) * dy > 0 ? lim - a.fy : 0;
  }
  for (const l of lines) if (l.route) lineHeights(l.route, l.armP.fy, l.armQ.fy);
}
const clampTo = (y, [lo, hi]) => Math.min(hi, Math.max(lo, y));
// (the most a line can climb from end to end, along its route)
function climb(r) {
  let c = 0;
  for (let i = 1; i < r.S.length; i++) c += (r.S[i] - r.S[i - 1]) * Math.max(r.G[i], r.G[i - 1]);
  return c;
}
const curveGrade = (v) => 0.85 * (v.flat ? LOW_GRADE : MAX_GRADE);
// Where switch a may be: [lowest, highest].
function switchRange(v, a) {
  const others = v.arms.filter((b) => b !== a);
  if (!others.length) return [BED_Y, Infinity];
  const G = curveGrade(v), reach = (b) => 0.5 * G * Math.min(...v.arms.filter((c) => c !== b).map((c) => Math.hypot(c.x - b.x, c.z - b.z)));
  // (the middle: the junction's height, or in gentle country the height that suits its ground (it may
  // have been raised to help a line climb, but the lines are routed now); or as near that as a summit
  // loop's switch lets it be)
  const lp = v.arms.find((b) => b.loop), y = v.flat ? v.level : v.y;
  let mid = lp ? Math.min(lp.y + reach(lp), Math.max(lp.y - reach(lp), y)) : y;
  // (and high enough for every curve to get over the land between its switches, not under it)
  if (!lp) mid = Math.max(mid, ...v.arms.map((b) => lowest(v, b) - reach(b)));
  const D = reach(a), lo = Math.max(BED_Y, lowest(v, a), mid - D);
  return [lo, Math.max(lo, mid + D)];
}
// The lowest switch a may be, for the curves from it to climb over the land on the way (counting on no
// help from the other end): no deeper than a cutting. (In gentle country: in the mountains a curve may
// tunnel through the mountainside.)
function lowest(v, a) {
  if (!v.flat) return -Infinity;
  if (a.lowest !== undefined) return a.lowest;
  const G = (v.flat ? LOW_GRADE : MAX_GRADE) * 0.9;
  let lo = -Infinity;
  for (const b of v.arms) {
    if (b === a || a.loop || b.loop) continue;
    const { pts } = curveBetween(a, b);
    let s = 0;
    for (let i = 1; i < pts.length; i++) { s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); lo = Math.max(lo, naturalHeight(pts[i].x, pts[i].z) - CUT - G * s); }
  }
  return (a.lowest = lo);
}
// (each point's corridor; and level through the line's station, if it has one)
const bandsOf = (r, st = r.stop) => {
  const band = r.pre.map((y, i) => corridor(r.nat[i], y));
  if (st) for (const [i, b] of st.bands) band[i] = b;
  return band;
};
// A line's heights with its ends free: as if it carried on, mirrored, past each end.
function freeEnds(r, band = bandsOf(r, null)) {
  const n = r.S.length, L = r.S[n - 1], S = [], B = [];
  for (let i = n - 1; i >= 1; i--) { S.push(-r.S[i]); B.push(band[i]); }
  for (let i = 0; i < n; i++) { S.push(r.S[i]); B.push(band[i]); }
  for (let i = n - 2; i >= 0; i--) { S.push(2 * L - r.S[i]); B.push(band[i]); }
  const mid = (b) => { const m = (b[0] + b[1]) / 2; return [m, m]; };
  B[0] = mid(B[0]); B[B.length - 1] = mid(B[B.length - 1]);
  const y = taut(S, B);
  return [y[n - 1], y[2 * n - 2]];
}
// ---------- stations and depots ----------
// A line may have a station or a train depot (not both): on a straight, level stretch well away from
// its junctions, with room round it (for a station's town, or beside it for a depot's yard: the game
// flattens the ground for them, terrain.js) and nothing else there: no other line (they're all outside
// this line's strip, and at least MARGIN inside their own), and no summit loop. The line's heights are
// settled with it: level through it, easing into the line's grade either side. Only the line and its
// own junctions come into it, so every square's plan has the same.
// Every line with room for a depot gets one (they're rare: a depot needs a long, straight, level
// stretch with room beside it); a line without one rolls for whether it may have a station (so there
// are about as many as on the grown track).
const STOPS = {
  station: {
    chance: 0.6,
    flat: 60,   // level this far either side of its middle (the platform, and the train stopped at it)
    ease: 60,   // ...then easing into the line's grade over this
    end: 140,   // at least this far along the line from either switch (clear of the junction and its curves)
    bend: [[70, 2]], // straight: no more than 2 m off the chord over 70 m either side (a 900 m radius)
    rough: 16,  // the ground round it for its town no more than this above or below it
  },
  depot: {
    chance: 1,
    flat: 140,  // (the yard: tracks.js and depot.js level the line 120 m either side of the depot's middle)
    ease: 80,
    end: 250,   // (the depot's piece of line is 400 m long, and the line either side of it at least 50 m)
    bend: [[120, 2], [200, 6]], // (nearly straight: it's made straight through the yard, straighten)
    rough: 14,
  },
};
const ST_ROOM = 120;  // a station is this far from its strip's sides (its town; the next line is another MARGIN beyond)
const ST_TOWN = 95;   // (its town: on fairly even, dry ground)
const DEPOT_YARD = [180, 125]; // a depot's yard, and the ground flattened round it: this far along the line either way, and out to one side
const STOP_DEV = 5;   // (levelling it moves the line no more than this, where it would have been)
// Two kinds of station are special, and a line through where they go has one there before anything
// else (see stopSpots and pickStop). The game levels the ground round a station to its platform
// (terrain.js), so the line either side of one is in that levelled ground: the easing into the line's
// grade isn't held to the line's corridor.
//  - A quarry's has site cabins and heaps round it, out to ~65 m, not a town: it needs less room, and
//    can be on rougher ground, in a deeper cutting or on a higher bank, and move the line further.
//    (In the middle of a quarry, where the grown track always has a station.)
//  - A ski village (a station in the mountains, with a chairlift up the mountainside: skitown.js) is
//    on a mountain line, which winds and climbs: it only needs to be straight along its 40 m platform
//    (the grown track's are on a gentle curve either side), and it can move the line further, as the
//    grown track does (it levels the whole 260 m of a mountain station's piece, and catches up after),
//    on a mountainside (rougher ground), in a deeper cutting or on a higher bank. Its chairlift and ski
//    run are planned with it (skiLift).
//  - Anywhere else in the mountains (or in a ski village's country, where there's no clear way up for
//    its chairlift), a mountain village: a station like a ski village's, without the lift.
// A station in the mountains is mountain-sized: level only a little longer than the train (flat), and
// its village smaller (town: the ground levelled round it, and where its houses go), so it fits on a
// mountainside without moving the line far off where it climbs, or levelling half the mountain.
const SPECIAL = {
  quarry: { at: (w) => (w.quarry ?? 0) > 0.75, room: 80, rough: 28, dev: 10, cut: 25, fill: 10 },
  ski: { at: (w) => Object.keys(w).every((b) => w[b] <= w.mountain), room: ST_ROOM, rough: 40, dev: 12, cut: 14, fill: 9, bend: [[25, 0.4], [70, 4]], flat: 35, ease: 45, town: 60 },
  alp: { at: (w, x, z) => mountainness(x, z) > 0.5, room: 75, rough: 24, dev: 10, cut: 14, fill: 9, bend: [[25, 0.4], [70, 4]], flat: 35, ease: 45, town: 60 },
};
const specialAt = (x, z) => { const w = biomeWeights(x, z).w; for (const k in SPECIAL) if (SPECIAL[k].at(w, x, z)) return k; return null; };
// A ski village's chairlift runs from..to metres from the station, straight up the mountainside, and its
// ski run beside it, run metres to one side (skitown.js builds them; a lift that climbs less than rise
// isn't worth having). On planned track it may be shorter, down to minTo, to keep clear of other track.
export const SKI_LIFT = { from: 95, to: 340, minTo: 200, run: 34, rise: 18 };
// Where a point s along a route is: [x, z], and which way the route's heading there: [tx, tz].
function along(r, s) {
  const S = r.S, pts = r.pts;
  let lo = 0, hi = S.length - 1;
  s = Math.min(S[hi], Math.max(0, s));
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
  const t = (s - S[lo]) / Math.max(1e-6, S[hi] - S[lo]), dx = pts[hi].x - pts[lo].x, dz = pts[hi].z - pts[lo].z, d = Math.hypot(dx, dz) || 1;
  return [mix(pts[lo].x, pts[hi].x, t), mix(pts[lo].z, pts[hi].z, t), dx / d, dz / d];
}
// Every spot on a line where a station (or a depot) could go: straight, with room round it, and with
// a level the land allows (between lo and hi), and the ground round it (ground: the land there).
function stopSpots(l, kind) {
  const r = l.route, K = STOPS[kind];
  r.spots ??= {};
  if (r.spots[kind]) return r.spots[kind];
  const S = r.S, L = S[S.length - 1], out = [];
  const kite = [[l.p, l.sides[0]], [l.sides[0], l.q], [l.q, l.sides[1]], [l.sides[1], l.p]];
  const inKite = (x, z) => {
    const s = (p, q) => (q.x - p.x) * (z - p.z) - (q.z - p.z) * (x - p.x);
    const tri = (a, b, c) => { const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
    return tri(l.p, l.sides[0], l.sides[1]) || tri(l.q, l.sides[0], l.sides[1]);
  };
  const summit = (x, z, pad) => l.sides.some((M) => M.mountain && M.reserve !== undefined && Math.hypot(x - M.x, z - M.z) < M.reserve + pad);
  // A ski village's chairlift: the way that climbs highest up the mountainside (not along the line),
  // with the lift and its ski run inside the line's strip (so clear of every other line), clear of the
  // summit loops and of the line itself, as long as it can be (down to minTo), its run on whichever side
  // has room: [dx, dz, to, run] (which way it goes, how far, and the run's offset to its left), or null
  // if there's no clear way up.
  const skiLift = (c, x, z, tx, tz, y) => {
    const { from, minTo, rise } = SKI_LIFT;
    let best = null;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx;
      if (Math.abs(dx * tx + dz * tz) > 0.55) continue;
      for (const run of [SKI_LIFT.run, -SKI_LIFT.run]) {
        // (how far it's clear: the lift, its run, and 15 m either side of them)
        let to = SKI_LIFT.to;
        const clear = (px, pz) => inKite(px, pz) && !summit(px, pz, 25);
        for (let u = from - 15; u <= to + 20; u += 10) {
          if ([-15, 0, run / 2, run, run + Math.sign(run) * 15].every((v) => clear(x + dx * u + sx * v, z + dz * u + sz * v))) continue;
          to = Math.min(to, u - 20);
        }
        for (let k = 0; k < S.length; k++) {
          if (Math.abs(S[k] - c) < 60) continue;
          const p = r.pts[k], dx0 = p.x - x, dz0 = p.z - z, u = dx0 * dx + dz0 * dz, v = dx0 * sx + dz0 * sz;
          if (u > from - 30 && Math.min(Math.abs(v), Math.abs(v - run)) < 30 || (v - 0) * (v - run) < 0 && u > from - 30) to = Math.min(to, u - 30);
        }
        if (to < minTo) continue;
        const top = naturalHeight(x + dx * to, z + dz * to);
        if (top - y < rise + 2) continue;
        // (the highest it can get, and then the longest)
        const score = top + 0.05 * to;
        if (!best || score > best.score) best = { score, lift: [dx, dz, to, run] };
      }
    }
    return best?.lift ?? null;
  };
  for (let c = K.end; c <= L - K.end; c += 8) {
    const [x, z, tx, tz] = along(r, c);
    const sk0 = kind === 'station' ? specialAt(x, z) : null;
    // (a ski village's spot with no way up for its lift may do for a mountain village)
    for (const sk of sk0 === 'ski' ? ['ski', 'alp'] : [sk0]) if (spotAt(c, x, z, tx, tz, sk)) break;
  }
  function spotAt(c, x, z, tx, tz, sk) {
    const Q = SPECIAL[sk], room = Q?.room ?? ST_ROOM, flat = Q?.flat ?? K.flat;
    if (kind === 'station' && (kite.some(([a, b]) => distSeg(x, z, a, b) < room) || summit(x, z, room))) return false;
    if (kind === 'depot' && mountainness(x, z) > 0.35) return false;
    // straight: the stretch through it bends no more than so far off its chord
    let bent = false;
    for (const [h, off] of Q?.bend ?? K.bend) {
      const [x0, z0] = along(r, c - h), [x1, z1] = along(r, c + h), cl = Math.hypot(x1 - x0, z1 - z0);
      for (let d = -h; d <= h && !bent; d += 10) {
        const [px, pz] = along(r, c + d);
        if (Math.abs((px - x0) * (z1 - z0) - (pz - z0) * (x1 - x0)) / cl > off) bent = true;
      }
    }
    if (bent) return false;
    // a level the land along it allows (a cutting or an embankment, not a tunnel or a bridge)
    // (a quarry's or ski village's can be in a deeper cutting, or on a higher bank: see SPECIAL)
    const cut = Q?.cut ?? CUT, fill = Q?.fill ?? FILL;
    let lo = BED_Y, hi = Infinity;
    for (let d = -flat; d <= flat; d += 8) {
      const [px, pz] = along(r, c + d), n = naturalHeight(px, pz);
      lo = Math.max(lo, n - cut + 1.5); hi = Math.min(hi, n + fill - 1.5);
    }
    if (lo > hi) return false;
    if (kind === 'station') {
      // and dry ground round it for its town
      const ground = [];
      const town = Q?.town ?? ST_TOWN;
      for (const rr of [town / 2, town]) for (let a = 0; a < 12; a++) ground.push(naturalHeight(x + Math.sin(a * 0.5236) * rr, z + Math.cos(a * 0.5236) * rr));
      if (Math.min(...ground) < WATER_Y + 1) return false;
      // (a ski village needs a clear way up the mountain for its chairlift)
      const lift = sk === 'ski' ? skiLift(c, x, z, tx, tz, hi) : null;
      if (sk === 'ski' && !lift) return false;
      out.push({ s: c, x, z, lo, hi, ground, special: sk, lift });
      return true;
    }
    // a depot: its yard on one side or the other, inside the strip (so clear of every other line), clear
    // of the line itself where it carries on, and on dry ground
    for (const side of [1, -1]) {
      const lx = tz * side, lz = -tx * side; // (the yard's side: as depot.js has it)
      const [U, W] = DEPOT_YARD, ground = [];
      let ok = true;
      for (let u = -U; ok && u <= U; u += 20) for (let v = 10; ok && v <= W; v += 15) {
        const px = x + tx * u + lx * v, pz = z + tz * u + lz * v;
        if (!inKite(px, pz) || summit(px, pz, 0) || seaAt(px, pz)) ok = false;
        else { const n = naturalHeight(px, pz); if (n < WATER_Y + 1) ok = false; else ground.push(n); }
      }
      if (ok) for (let i = 0; i < S.length && ok; i++) {
        if (Math.abs(S[i] - c) <= 200) continue;
        const dx = r.pts[i].x - x, dz = r.pts[i].z - z, u = dx * tx + dz * tz, v = dx * lx + dz * lz;
        if (Math.abs(u) < U + 20 && v > -10 && v < W + 20) ok = false;
      }
      if (ok) { out.push({ s: c, x, z, lo, hi, ground, side }); break; }
    }
  }
  return (r.spots[kind] = out);
}
// ---------- grand bridges ----------
// Now and then a line crosses a wide river (with big ships) or a six-lane highway on a grand bridge
// (crossings.js and grandbridges.js build them). The river or highway is a straight corridor across
// the line, carved into the land; it's planned with the line, and only the line and its own junctions
// come into it: it has to fit inside the line's strip (so clear of every other line), clear of the
// line's junctions and of the line itself where it carries on, and of summit loops. The bridge is
// level across it, high enough for the ships (or over the highway: the game sinks the highway into a
// cutting under it), and the line ramps up onto it at no more than GRAND_RAMP.
const GRAND = {
  chance: 1, // (every line with room for one, and no depot or station)
  // (half the river's or highway's width, the banks either side, and the least it must reach either
  // way from the line, as crossings.js has them; but the river a little narrower than the grown
  // track's, W 52 and S 60, so it fits in more lines' strips; the bridge is level this far either side of the
  // line, which is at least what every design needs: designReach in grandbridges.js)
  river: { W: 44, S: 50, min: 320, flat: 135, deck: WATER_Y + 24 },
  highway: { W: 17, S: 30, min: 450, flat: 80, deck: WATER_Y + 19 },
};
export const GRAND_PIECE = 60; // (the bridge's piece of line in the game: this far on past its level deck either way)
const GRAND_MAX = 1500;  // the corridor reaches at most this far either side of the line
const GRAND_RAMP = 0.055; // up onto the bridge at no more than this (the grown track's ramps are 1 in 16)
const GRAND_RAISE = 20;  // the bridge at most this far above (or below) where the line would be
// Every spot on a line where a grand bridge could go: straight across, in gentle country, with room
// for its corridor (L1, L2: how far it reaches either side; kind: river or highway).
function grandSpots(l) {
  const r = l.route;
  r.spots ??= {};
  if (r.spots.grand) return r.spots.grand;
  const S = r.S, L = S[S.length - 1], out = [];
  const kite = [[l.p, l.sides[0]], [l.sides[0], l.q], [l.q, l.sides[1]], [l.sides[1], l.p]];
  const inKite = (x, z) => {
    const s = (p, q) => (q.x - p.x) * (z - p.z) - (q.z - p.z) * (x - p.x);
    const tri = (a, b, c) => { const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
    return tri(l.p, l.sides[0], l.sides[1]) || tri(l.q, l.sides[0], l.sides[1]);
  };
  const bw0 = biomeWeights((l.p.x + l.q.x) / 2, (l.p.z + l.q.z) / 2), snow = snowiness(bw0) > 0.08;
  // (a river if there's room for one: they're the best, with their ships, but they need the most room)
  for (const kind of snow ? ['highway'] : ['river', 'highway']) {
    const K = GRAND[kind], pad = K.W + K.S, end = K.flat + GRAND_PIECE + 40;
    for (let c = end; c <= L - end; c += 16) {
      let [x, z] = along(r, c);
      const bw = biomeWeights(x, z);
      if (mountainness(x, z) > 0.15 || (bw.w.swamp ?? 0) > 0.3 || bw.oceanW > 0.1 || naturalHeight(x, z) < WATER_Y + 1) continue;
      // straight across the bridge
      const [x0, z0] = along(r, c - K.flat), [x1, z1] = along(r, c + K.flat), cl = Math.hypot(x1 - x0, z1 - z0);
      let bent = false;
      for (let d = -K.flat; d <= K.flat && !bent; d += 10) {
        const [px, pz] = along(r, c + d);
        if (Math.abs((px - x0) * (z1 - z0) - (pz - z0) * (x1 - x0)) / cl > 3) bent = true; // (straightened: linePts)
      }
      if (bent) continue;
      const ux = x1 - x0, uz = z1 - z0, tl = Math.hypot(ux, uz), t = [ux / tl, uz / tl], a = [-t[1], t[0]];
      // (the middle of the bridge: on the straight line across it)
      const off = (x - x0) * a[0] + (z - z0) * a[1];
      x -= a[0] * off; z -= a[1] * off;
      // how far the corridor reaches either way (-a: L1, +a: L2) before it would run out of the strip
      // or into a junction, a summit loop, the mountains or (a highway) the water
      const ext = [-1, 1].map((sg) => {
        for (let s = 0; s <= GRAND_MAX; s += 15) {
          const px = x + a[0] * s * sg, pz = z + a[1] * s * sg;
          let hit = !inKite(px, pz) || kite.some(([p, q]) => distSeg(px, pz, p, q) < pad + 5) ||
            [l.p, l.q].some((v) => Math.hypot(px - v.x, pz - v.z) < pad + ARM + 100) ||
            l.sides.some((M) => M.mountain && M.reserve !== undefined && Math.hypot(px - M.x, pz - M.z) < M.reserve + pad) ||
            mountainness(px, pz) > 0.5 || (kind === 'highway' && naturalHeight(px, pz) < WATER_Y + 1.5);
          if (hit) return s - 15 - 20;
        }
        return GRAND_MAX;
      });
      // ...or into the line itself, where it carries on
      for (let i = 0; i < S.length; i++) {
        if (Math.abs(S[i] - c) <= K.flat + 40) continue;
        const dx = r.pts[i].x - x, dz = r.pts[i].z - z, w = dx * t[0] + dz * t[1], s = dx * a[0] + dz * a[1];
        if (Math.abs(w) >= pad + 20) continue;
        const k = s < 0 ? 0 : 1;
        ext[k] = Math.min(ext[k], Math.abs(s) - pad - 20);
      }
      if (ext.some((e) => e < K.min)) continue;
      // the bridge's deck: high enough, and clear of the land at either end of it
      let lo = K.deck;
      for (let d = -K.flat; d <= K.flat; d += 8) {
        if (Math.abs(d) < K.W) continue;
        const [px, pz] = along(r, c + d);
        lo = Math.max(lo, naturalHeight(px, pz) - 1);
      }
      out.push({ s: c, x, z, t, kind, W: K.W, S: K.S, L1: ext[0], L2: ext[1], lo, flat: K.flat, chord: [x0, z0, x1, z1] });
    }
    if (out.length) break;
  }
  return (r.spots.grand = out);
}
// A line's points as the game has them: straight across its grand bridge, if it has one (the route
// is no more than 3 m off straight there: it's moved onto the straight line, easing back onto the
// route over the next 60 m either side).
export function linePts(r) {
  const g = r.grand, pts = r.pts.map((p) => ({ x: p.x, y: p.y, z: p.z }));
  if (!g) return pts;
  const [x0, z0, x1, z1] = g.chord, ux = x1 - x0, uz = z1 - z0, L2 = ux * ux + uz * uz;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.abs(r.S[i] - g.s);
    if (d >= g.flat + 60) continue;
    const p = pts[i], k = ((p.x - x0) * ux + (p.z - z0) * uz) / L2, w = 1 - smooth(g.flat, g.flat + 60, d);
    p.x = mix(p.x, x0 + ux * k, w); p.z = mix(p.z, z0 + uz * k, w);
  }
  return pts;
}
// The line's heights through a grand bridge at y: level across it, then ramping down (or up) into the
// line's grade either side, at no more than GRAND_RAMP, easing into it over the first 60 m. Returns
// the bands that differ from the line's own corridor, or null if the corridor can't take it.
function grandBands(r, sp, y) {
  const S = r.S, bands = [], E = 60;
  for (let i = 0; i < S.length; i++) {
    const d = Math.abs(S[i] - sp.s);
    if (d <= sp.flat) { bands.push([i, [y, y]]); continue; }
    const x = d - sp.flat, g = Math.min(GRAND_RAMP, r.G[i]), e = x < E ? 0.5 * g * x * x / E : g * (x - E / 2);
    const [clo, chi] = corridor(r.nat[i], r.pre[i]);
    if (y - e <= clo && y + e >= chi) continue;
    const lo = Math.max(clo, y - e), hi = Math.min(Math.max(chi, lo), y + e);
    if (lo > hi) return null;
    bands.push([i, [lo, hi]]);
  }
  return bands;
}

// The line's station or depot, if it rolls for one and has room: where it would be best, and its
// switches (within Ip and Iq) can climb to and from it through the line's corridor. (a0, b0: where the
// switches would be without one.) It's levelled where the line would be anyway, as near as the land
// lets it, so it makes as little difference to the ride as it can: best where the line is nearly level
// already, on even ground, near the middle of the line. Each spot is tried out in full, and only taken
// if the line's heights come out level through it. Returns where its switches are then, or null.
function pickStop(l, Ip, Iq, a0, b0) {
  const r = l.route;
  r.station = null; r.depot = null; r.grand = null;
  // (a route is shared by every square's plan with its line in it: put it back as it was routed, if
  // another square's straightened it for its depot)
  if (r.routed) { r.routed.pts.forEach((p, i) => { r.pts[i].x = p[0]; r.pts[i].z = p[1]; }); r.nat = r.routed.nat.slice(); }
  const roll = hash(0, 3, 5, hashStr(l.id) ^ l.seed)();
  const kinds = [];
  // (a line through a quarry, or the mountains, has its station there before anything else: SPECIAL)
  for (const k in SPECIAL) if (r.pts.some((p, i) => i % 4 === 0 && specialAt(p.x, p.z) === k)) kinds.push(k);
  if (kinds.includes('ski') && !kinds.includes('alp')) kinds.push('alp'); // (see stopSpots)
  if (roll < STOPS.depot.chance) kinds.push('depot');
  if (hash(0, 5, 3, hashStr(l.id) ^ l.seed)() < STOPS.station.chance) kinds.push('station');
  if (hash(0, 4, 9, hashStr(l.id) ^ l.seed)() < GRAND.chance) kinds.push('grand');
  let base = null;
  for (const k of kinds) {
    const kind = SPECIAL[k] ? 'station' : k, S = r.S, L = S[S.length - 1], K = STOPS[kind];
    const spots = kind === 'grand' ? grandSpots(l) : stopSpots(l, kind).filter((sp) => !SPECIAL[k] || sp.special === k);
    if (!spots.length) continue;
    if (!base) { base = r.pts.map((p) => ({ x: p.x, y: p.y, z: p.z })); lineHeights(r, a0, b0, null, base); }
    const tried = [];
    if (kind === 'grand') for (const sp of spots) {
      // (as near where the line would be as it can be, but high enough)
      const win = [];
      for (let i = 0; i < S.length; i++) if (Math.abs(S[i] - sp.s) <= sp.flat) win.push(base[i].y);
      const y = Math.max(sp.lo, win.reduce((t, v) => t + v, 0) / win.length), dev = Math.max(...win.map((v) => Math.abs(v - y)));
      if (dev > GRAND_RAISE) continue;
      const bands = grandBands(r, sp, y);
      if (bands) tried.push({ kind, ...sp, y, bands, score: dev + 0.04 * Math.abs(sp.s - L / 2) });
    }
    else for (const sp of spots) {
      const Q = SPECIAL[sp.special], flat = Q?.flat ?? K.flat, ease = Q?.ease ?? K.ease; // (a quarry's or ski village's: see SPECIAL)
      const win = [];
      for (let i = 0; i < S.length; i++) if (Math.abs(S[i] - sp.s) <= flat) win.push(base[i].y);
      const y = clampTo(win.reduce((t, v) => t + v, 0) / win.length, [sp.lo, sp.hi]);
      const dev = Math.max(...win.map((v) => Math.abs(v - y))), rough = Math.max(...sp.ground.map((n) => Math.abs(n - y)));
      if (dev > (Q?.dev ?? STOP_DEV) || rough > (Q?.rough ?? K.rough)) continue;
      // the line's heights through it: level, then easing into the grade it may have there
      const bands = [];
      let ok = true;
      for (let i = 0; i < S.length && ok; i++) {
        const d = Math.abs(S[i] - sp.s);
        if (d <= flat) { bands.push([i, [y, y]]); continue; }
        if (d >= flat + ease) continue;
        const g = 0.5 * r.G[i] * (d - flat) ** 2 / ease, [blo, bhi] = Q ? [BED_Y, Infinity] : corridor(r.nat[i], r.pre[i]); // (in its levelled ground still)
        const b = [Math.max(blo, y - g), Math.min(bhi, y + g)];
        if (b[0] > b[1]) ok = false; else bands.push([i, b]);
      }
      if (ok) tried.push({ kind, s: sp.s, x: sp.x, z: sp.z, y, side: sp.side, lift: sp.lift, open: flat + ease, town: Q?.town, bands, score: 3 * dev + 0.5 * rough + 0.04 * Math.abs(sp.s - L / 2) });
    }
    tried.sort((a, b) => a.score - b.score);
    for (const st of tried) {
      const band = bandsOf(r, st), i0 = st.bands[0][0], i1 = st.bands[st.bands.length - 1][0];
      const A = reach(r, band, i0, -1, Ip), B = reach(r, band, i1, 1, Iq);
      if (!A || !B) continue;
      const free = freeEnds(r, band), a = clampTo(free[0], A), b = clampTo(free[1], B);
      const pts = r.pts.map((p) => ({ x: p.x, y: p.y, z: p.z }));
      lineHeights(r, a, b, st, pts);
      if (st.bands.some(([i, [lo, hi]]) => lo === hi && Math.abs(pts[i].y - lo) > 0.02)) continue; // (the easing either side is smoothed a little: that's fine)
      if (kind === 'depot') straighten(r, st.s);
      r[kind] = st; r.stop = st;
      return { a, b };
    }
  }
  r.stop = null;
  return null;
}
// A depot's yard is built straight (depot.js), beside its line: so the line is made straight through
// it, along the chord DEPOT_STRAIGHT either side of its middle (where it's no more than its bend
// allows off it: well inside the line's strip), easing back onto its route over the next
// DEPOT_BLEND (clear of the switches).
const DEPOT_STRAIGHT = 150, DEPOT_BLEND = 95;
function straighten(r, c) {
  r.routed ??= { pts: r.pts.map((p) => [p.x, p.z]), nat: r.nat.slice() };
  const S = r.S, [x0, z0] = along(r, c - DEPOT_STRAIGHT), [x1, z1] = along(r, c + DEPOT_STRAIGHT);
  const L = Math.hypot(x1 - x0, z1 - z0), tx = (x1 - x0) / L, tz = (z1 - z0) / L;
  for (let i = 0; i < S.length; i++) {
    const d = Math.abs(S[i] - c);
    if (d >= DEPOT_STRAIGHT + DEPOT_BLEND) continue;
    const p = r.pts[i], u = (p.x - x0) * tx + (p.z - z0) * tz, w = 1 - smooth(DEPOT_STRAIGHT, DEPOT_STRAIGHT + DEPOT_BLEND, d);
    p.x = mix(p.x, x0 + tx * u, w); p.z = mix(p.z, z0 + tz * u, w);
    r.nat[i] = naturalHeight(p.x, p.z);
  }
}
// Where a switch at the end of the line (dir -1: the start, 1: the end) can be, to climb to point i
// through the corridor (within I): [lowest, highest], or null if nowhere.
function reach(r, band, i, dir, I) {
  const S = r.S, G = r.G, end = dir < 0 ? 0 : S.length - 1;
  let lo = band[i][0], hi = band[i][1];
  for (let k = i + dir; k !== end + dir; k += dir) {
    const d = 0.97 * Math.abs(S[k] - S[k - dir]) * Math.max(G[k], G[k - dir]);
    lo -= d; hi += d;
    if (k !== end) { lo = Math.max(lo, band[k][0]); hi = Math.min(hi, band[k][1]); }
    if (lo > hi) return null;
  }
  lo = Math.max(lo, I[0]); hi = Math.min(hi, I[1]);
  return lo > hi ? null : [lo, hi];
}
// A line's heights between its switches' (no steeper anywhere than it may be there).
function lineHeights(r, y0, y1, st = r.stop, pts = r.pts) {
  const last = pts.length - 1, S = r.S, Gp = r.G, band = bandsOf(r, st);
  band[0] = [y0, y0]; band[last] = [y1, y1];
  profile(pts, S, band, true);
  pts[0].y = y0; pts[last].y = y1;
  for (let i = 1; i <= last; i++) { const d = (S[i] - S[i - 1]) * Math.max(Gp[i], Gp[i - 1]); pts[i].y = Math.min(Math.max(pts[i].y, pts[i - 1].y - d), pts[i - 1].y + d); }
  pts[last].y = y1;
  for (let i = last - 1; i >= 0; i--) { const d = (S[i + 1] - S[i]) * Math.max(Gp[i], Gp[i + 1]); pts[i].y = Math.min(Math.max(pts[i].y, pts[i + 1].y - d), pts[i + 1].y + d); }
}
// The line from switch a, as it leaves the junction (up to 80 m of it, after the switch).
function leaving(a) {
  const r = a.line?.route;
  if (!r || a.fy === undefined) return [];
  const pts = a.line.armP === a ? r.pts : [...r.pts].reverse(), out = [];
  let d = 0;
  for (let i = 1; i < pts.length && d < 80; i++) { d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); out.push(pts[i]); }
  return out;
}
// A curve's heights (pts from switch A to switch B), carrying on from the line coming in at A and on
// into the line going out at B: the straightest way through its corridor, between those.
// (sepA, sepB: how far each point is from the other curves from switch A, and from B. Near a switch,
// where two curves part, each keeps to the line's grade carried on through the switch, exactly, till
// it's PART_FROM from the others (their beds side by side, so neither is under the other), then within a
// quarter of how much further apart they are: so the ground between them is a gentle bank, never a cliff
// with one up on a ledge above the other.)
const PART = 0.25, PART_FROM = 10, PART_TILL = 30, PART_CUT = 30, PART_FILL = 12;
function joinUp(pts, A, B, G, sepA = null, sepB = null) {
  const before = leaving(A).reverse(), after = leaving(B);
  if (!before.length && !after.length) return;
  const all = [...before, ...pts, ...after];
  let s = 0;
  const S = all.map((p, i) => (s += i ? Math.hypot(p.x - all[i - 1].x, p.z - all[i - 1].z) : 0));
  const band = all.map((p, i) => (i < before.length || i >= before.length + pts.length ? [p.y, p.y] : corridor(naturalHeight(p.x, p.z), p.y)));
  band[before.length] = [pts[0].y, pts[0].y]; band[before.length + pts.length - 1] = [pts[pts.length - 1].y, pts[pts.length - 1].y];
  // (the grade the line comes in at, at each switch: carried on through it, along the curve)
  const grade = (line, y0) => { const k = line.findIndex((q, i) => i && Math.hypot(q.x - line[0].x, q.z - line[0].z) > 20); return k > 0 ? (y0 - line[k].y) / Math.hypot(line[k].x - line[0].x, line[k].z - line[0].z) : 0; };
  const n = pts.length, i0 = before.length, Sc0 = S[i0], ScN = S[i0 + n - 1];
  const gA = before.length ? grade([...before].reverse(), pts[0].y) : 0, gB = after.length ? grade(after, pts[n - 1].y) : 0;
  // (each point's [lowest, highest] for parting on the level, if it's near a switch)
  const part = pts.map((p, i) => {
    let lo = -Infinity, hi = Infinity;
    const keep = (sep, ref) => { if (sep >= PART_TILL) return; const dev = PART * Math.max(0, sep - PART_FROM); lo = Math.max(lo, ref - dev); hi = Math.min(hi, ref + dev); };
    if (sepA) keep(sepA[i], pts[0].y + gA * (S[i0 + i] - Sc0));
    if (sepB) keep(sepB[i], pts[n - 1].y + gB * (ScN - S[i0 + i]));
    return lo > hi ? [(lo + hi) / 2, (lo + hi) / 2] : [lo, hi];
  });
  const last = n - 1, Sc = S.slice(i0, i0 + n);
  const G0 = Math.max(G, 1.01 * Math.abs(pts[last].y - pts[0].y) / Math.max(1, Sc[last] - Sc[0]));
  const fit = (bands) => {
    const y = taut(S, bands, true), out = y.slice(i0, i0 + n);
    // (no steeper than a curve may be, between its switches: unless they're further apart than that)
    for (let i = 1; i < last; i++) { const d = (Sc[i] - Sc[i - 1]) * G0; out[i] = Math.min(Math.max(out[i], out[i - 1] - d), out[i - 1] + d); }
    for (let i = last - 1; i > 0; i--) { const d = (Sc[i + 1] - Sc[i]) * G0; out[i] = Math.min(Math.max(out[i], out[i + 1] - d), out[i + 1] + d); }
    return out;
  };
  const within = (b, [plo, phi]) => { const lo = Math.max(plo, b[0]), hi = Math.min(phi, b[1]); return lo <= hi ? [lo, hi] : [Math.max(-1e4, plo), Math.min(1e4, phi)]; }; // (parting wins)
  // the corridor (no cutting deeper than a cutting, nor a bank higher than a bank), and parting on the level
  let y = fit(band.map((b, k) => (k > i0 && k < i0 + last ? within(b, part[k - i0]) : b)));
  // (but if keeping in the corridor too, over a hill say, leaves it no way down to its switch at a grade
  // it may climb, the parting wins: it goes through, in a deeper cutting (a tunnel only under a really
  // big hill), or over on a higher bank, once it's apart)
  const off = (y) => y.some((h, i) => h < part[i][0] - 0.5 || h > part[i][1] + 0.5);
  if (off(y)) {
    const wide = all.map((p, k) => { const n = naturalHeight(p.x, p.z), b = band[k]; return [Math.min(b[0], Math.max(BED_Y, n - PART_CUT)), Math.max(b[1], n < WATER_Y ? WATER_Y + 12 : n + PART_FILL)]; });
    y = fit(band.map((b, k) => (k > i0 && k < i0 + last ? within(wide[k], part[k - i0]) : b)));
    // (and if even that won't do, straight through: a tunnel or a bridge)
    if (off(y)) y = fit(band.map((b, k) => (k > i0 && k < i0 + last ? [Math.max(-1e4, part[k - i0][0]), Math.min(1e4, part[k - i0][1])] : b)));
  }
  for (let i = 0; i < n; i++) pts[i].y = y[i];
}

// ---------- routing a line over the land ----------
// Hybrid A*: the route moves in STEP-metre steps, turning only gently, from one junction's switch to
// the other's, staying inside its strip. It costs length, plus steep climbs (so it winds round to
// ease them), plus water (bridges).
export function routeLine(l, opts = {}) {
  const r = routeOnce(l, opts);
  if (r.ok || r.tooSteep || opts.why) return r;
  // (a mountain junction's switch moved to its own ground may have left its line no way out, down in a
  // gully, say: then it's back at the junction's height, as it can always be)
  const moved = [l.armP, l.armQ].filter((a) => a.moved !== undefined);
  if (!moved.length) return r;
  const was = moved.map((a) => a.y);
  for (const a of moved) a.y = a.moved;
  const r2 = routeOnce(l, opts);
  if (r2.ok) return r2;
  moved.forEach((a, i) => { a.y = was[i]; });
  return r;
}
function routeOnce(l, opts = {}) {
  // (a line with a long climb from a gentle junction: see the tries below)
  const lift = opts.why ? [] : [[l.p, l.armP, l.q], [l.q, l.armQ, l.p]].filter(([v, a, o]) => v.gentle && a.y !== undefined && Math.abs(o.y - v.y) > (l.can ?? Infinity));
  // (...which most likely needs its switch lifted: so not too long looking for a way without)
  const r = searchLine(l, lift.length && !opts.limit ? { ...opts, limit: 30000 } : opts);
  // (a line that winds right round over itself has to pass well above itself, on a bridge)
  if (r.ok && !opts.why && selfClash(r.pts)) { r.ok = false; r.clash = true; }
  if (r.ok || r.tooSteep || opts.why || opts.relaxed) return r;
  // Otherwise, more tries, in turn:
  // - a line with a long climb from a gentle junction: its switch there starts the climb, up to
  //   2 ARM_DY above (or below) the junction's level, and the curves into it slope up to it
  // - if there's no way that keeps out of tunnels and deep cuttings, then one that doesn't
  // - now and then the search just misses its way in to the far switch, closing off every way to it
  //   that arrives at the right height and heading: searching a little differently finds one
  const lifted = (on) => lift.forEach(([v, a, o]) => { a.was ??= a.y; a.y = on ? Math.max(BED_Y, v.y + Math.sign(o.y - v.y) * 2 * ARM_DY) : a.was; });
  const tries = [
    ...(lift.length ? [{ lift: true, relaxed: true }] : []),
    { relaxed: true },
    ...(opts.weight === undefined ? [{ weight: 1.5 }, { weight: 1.5, relaxed: true }] : []),
    ...(lift.length && opts.weight === undefined ? [{ lift: true, weight: 1.5, relaxed: true }] : []),
  ];
  for (const { lift: up, ...t } of tries) {
    lifted(!!up);
    const rt = searchLine(l, { ...opts, ...t });
    if (rt.ok && !selfClash(rt.pts)) { if (t.relaxed) rt.relaxed = true; return rt; }
  }
  lifted(false);
  return r;
}
// Does a line of points cross over itself less than 12 m above (or below) itself?
// (only bits of it well apart along it: a real loop round is a long way)
function selfClash(pts) {
  let s = 0;
  const S = pts.map((p, i) => (s += i ? Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) : 0));
  for (let i = 1; i < pts.length; i++) for (let j = i + 3; j < pts.length; j++) {
    if (S[j - 1] - S[i] < 200) continue;
    const a = pts[i - 1], b = pts[i], c = pts[j - 1], d = pts[j];
    const den = (b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x);
    if (!den) continue;
    const t = ((c.x - a.x) * (d.z - c.z) - (c.z - a.z) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    if (Math.abs(a.y + (b.y - a.y) * t - (c.y + (d.y - c.y) * u)) < 12) return true;
  }
  return false;
}
function searchLine(l, opts = {}) {
  // (a line between junctions further apart in height than it could climb even winding to nearly twice
  // its length: the mountainside's too steep there, so it's left out)
  if (!opts.why) {
    const run = Math.hypot(l.armQ.x - l.armP.x, l.armQ.z - l.armP.z), G = 0.9 * mix(LOW_GRADE, MAX_GRADE, Math.min(mountainness(l.p.x, l.p.z), mountainness(l.q.x, l.q.z)));
    if (Math.abs(l.q.y - l.p.y) > G * run * 1.8) return { ok: false, tooSteep: true, expanded: 0, trail: [], kite: [l.p, l.sides[0], l.q, l.sides[1]] };
  }
  const A = l.armP, B = l.armQ;
  const [s1, s2] = l.sides;
  // (the heights it runs between: its switches', or else its junctions')
  const P = { ...l.p, y: A.y ?? l.p.y }, Q = { ...l.q, y: B.y ?? l.q.y };
  const goalH = wrap(B.a + Math.PI);
  // the strip: the kite P, s1, Q, s2, shrunk by MARGIN; and out of the junctions' own circles
  const edgesK = [[P, s1], [s1, Q], [Q, s2], [s2, P]];
  const cx = (P.x + Q.x + s1.x + s2.x) / 4, cz = (P.z + Q.z + s1.z + s2.z) / 4;
  const halfs = edgesK.map(([a, b]) => {
    let nx = -(b.z - a.z), nz = b.x - a.x; const n = Math.hypot(nx, nz); nx /= n; nz /= n;
    const off = (cx - a.x) * nx + (cz - a.z) * nz; // the inside is the side the middle is on
    return { a, nx: nx * Math.sign(off), nz: nz * Math.sign(off) };
  });
  // (inside both triangles' union: a kite can be slightly concave, so test it as two triangles)
  const inTri = (x, z, a, b, c) => {
    const s = (p, q) => (q.x - p.x) * (z - p.z) - (q.z - p.z) * (x - p.x);
    const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const loopArms = [P, Q].flatMap((E) => E.arms.filter((a) => a.loop).map((a) => ({ x: a.x, z: a.z, v: E })));
  const okPlace = (x, z) => {
    if (!(inTri(x, z, P, s1, s2) || inTri(x, z, Q, s1, s2))) return false;
    for (const [a, b] of edgesK) if (distSeg(x, z, a, b) < MARGIN) return false;
    if (Math.hypot(x - P.x, z - P.z) < ARM - 1 || Math.hypot(x - Q.x, z - Q.z) < ARM - 1) return false;
    // (out of a mountain's summit loop's circle, and clear of the way in to it)
    for (const m of [s1, s2]) if (m.reserve && Math.hypot(x - m.x, z - m.z) < m.reserve) return false;
    for (const lp of loopArms) if (distSeg(x, z, lp.v, lp) < MARGIN + 30) return false;
    return true;
  };
  // (for working out why a place is ruled out)
  if (opts.why) {
    const [x, z] = opts.why, out = [];
    if (!(inTri(x, z, P, s1, s2) || inTri(x, z, Q, s1, s2))) out.push('outside strip');
    edgesK.forEach(([a, b], i) => { if (distSeg(x, z, a, b) < MARGIN) out.push('near strip edge ' + i); });
    if (Math.hypot(x - P.x, z - P.z) < ARM - 1) out.push('in P junction'); if (Math.hypot(x - Q.x, z - Q.z) < ARM - 1) out.push('in Q junction');
    for (const m of [s1, s2]) if (m.reserve && Math.hypot(x - m.x, z - m.z) < m.reserve) out.push('in summit circle');
    for (const lp of loopArms) if (distSeg(x, z, lp.v, lp) < MARGIN + 30) out.push('near summit branch');
    return out;
  }
  const hc = new Map();
  const height = (x, z) => {
    const k = `${Math.round(x / 8)},${Math.round(z / 8)}`;
    let h = hc.get(k);
    if (h === undefined) {
      const n = naturalHeight(x, z), bw = biomeWeights(x, z);
      const cd = bw.ocean && bw.oceanW > 0.3 ? coastDistance(bw.ocean, x, z) : null;
      // (G: the steepest the line may be here)
      h = { g: Math.max(n, WATER_Y + 2), n, sea: cd !== null && n < WATER_Y, cd, G: 0.9 * mix(LOW_GRADE, MAX_GRADE, mountainness(x, z)) };
      hc.set(k, h);
    }
    return h;
  };
  const tailBuried = (n, tail) => {
    let tl = 0;
    const S = tail.map((p, i) => (tl += Math.hypot(p.x - (i ? tail[i - 1] : n).x, p.z - (i ? tail[i - 1] : n).z)));
    return tail.some((p, i) => { const h = height(p.x, p.z); return h.G < 0.9 * LOW_GRADE + 0.001 && h.g - (n.y + (Q.y - n.y) * (S[i] / tl)) > GENTLE_CUT + 1; });
  };
  const NB = 32, cellOf = (x, z, h) => `${Math.round(x / 16)},${Math.round(z / 16)},${((Math.round(h / (2 * Math.PI / NB)) % NB) + NB) % NB}`;
  const heur = (x, z) => Math.hypot(B.x - x, B.z - z);
  const open = new Heap();
  const G = MAX_GRADE * 0.9;
  const heurY = (x, z, y) => Math.max(heur(x, z), Math.abs(Q.y - y) / G);
  const start = { x: A.x, z: A.z, h: A.a, g: 0, prev: null, y: P.y, dt: 0, gs: 0 };
  open.push(start, heurY(A.x, A.z, P.y));
  const closed = new Set();
  let found = null, expanded = 0, best = null, buriedTails = 0;
  const dbg = opts.debug;
  const W = opts.weight ?? (opts.relaxed ? 3 : 2), LIMIT = opts.limit ?? Math.max(120000, 160 * Math.hypot(B.x - A.x, B.z - A.z));
  while (open.size && expanded < LIMIT) {
    const n = open.pop();
    const ck = cellOf(n.x, n.z, n.h) + ',' + Math.round(n.y / 10);
    if (closed.has(ck)) continue;
    closed.add(ck); expanded++;
    const hb = heurY(n.x, n.z, n.y);
    if (!best || hb < best.hb) best = { n, hb };
    // within reach of the far switch: try curving straight in to it (gently, and clear of everything)
    const dB = Math.hypot(B.x - n.x, B.z - n.z);
    if (dbg && dB < 260) { dbg.near++; if (Math.abs(Q.y - n.y) > G * dB) dbg.tooLow++; dbg.minDB = Math.min(dbg.minDB ?? 1e9, dB); }
    if (dB < 260 && (expanded % 3 === 0 || dB < 60) && Math.abs(Q.y - n.y) <= G * dB) {
      const tail = bezier(n, n.h, B, goalH, 1 / 95, okPlace);
      // (its heights run straight from here to the far junction's: not under a knoll in gentle country)
      if (tail && (opts.relaxed || !tailBuried(n, tail))) { found = n; found.tail = tail; break; }
      // (every way in runs under a knoll by the switch: no use looking on, it'll take a tunnel)
      if (tail && ++buriedTails > 300) break;
    }
    for (const dt of TURN) {
      const h = n.h + dt, x = n.x + Math.sin(h) * STEP, z = n.z + Math.cos(h) * STEP;
      if (!okPlace(x, z)) { if (dbg) dbg.place++; continue; }
      const hh = height(x, z);
      // the line follows the land, as steeply as it may; where the land is steeper it cuts in (dev > 0)
      // or rides up on an embankment or bridge (dev < 0). Or it keeps climbing (or dropping) on its
      // own, away from the land, to meet the far junction's level.
      const Gl = hh.G;
      const follow = Math.min(Math.max(hh.g, n.y - Gl * STEP), n.y + Gl * STEP);
      for (const y of new Set([follow, n.y + Gl * STEP, n.y - Gl * STEP])) {
      if (y < BED_Y) continue;
      const dev = hh.g - y;
      const gs = (y - n.y) / STEP, g = Math.abs(gs);
      // (curves cost a bit, and wiggling from one way to the other a lot more: long smooth sweeps)
      let c = STEP * (1 + Math.abs(dt) * 5 + (dt * n.dt < 0 ? 1.5 : 0));
      c += STEP * 25 * Math.max(0, g - 0.06) ** 2;             // steep is fine, but not all the time
      c += STEP * 40 * Math.max(0, g - 0.05) ** 2 * (hh.G < 0.9 * LOW_GRADE + 0.001 ? 1 : 0); // (and in gentle country, gentle)
      c += STEP * (opts.relaxed ? 0 : 3) * Math.abs(gs - n.gs);                     // and steady: not up and down and up again
      c += STEP * (0.015 * Math.abs(dev) + (opts.relaxed ? 0 : 0.004 * Math.max(0, dev - 6) ** 2 + 0.05 * Math.max(0, dev - 11) ** 2) + 0.002 * Math.max(0, -dev - 20) ** 2); // deep cuttings and tunnels, or really tall bridges: go round
      // (in gentle country the line keeps close to the land: no tunnels under little hills, and no
      // bridges over dry land where it could just run along the ground. Over water a bridge is fine)
      // (but only so much: it's no reason to wander off the long way round)
      if (hh.G < 0.9 * LOW_GRADE + 0.001) {
        const k = opts.relaxed ? 0.2 : 1;
        c += STEP * k * Math.min(12, 0.5 * Math.max(0, dev - GENTLE_CUT) ** 2);
        if (hh.n >= WATER_Y + 0.3) c += STEP * k * Math.min(2, 0.05 * Math.max(0, -dev - GENTLE_FILL) ** 2);
      }
      if (hh.n < WATER_Y + 0.3) c += STEP * 1.5;               // over a lake or river: a bridge
      if (hh.sea) c += STEP * 2.5;                             // over the sea: a long bridge, so only across a bay
      // a line along the coast keeps just behind the beach
      if (l.coastal) c += STEP * 0.6 * (hh.cd === null ? 1 : Math.min(1, Math.abs(hh.cd + 70) / 150));
      const node = { x, z, h, y, dt, gs, g: n.g + c, prev: n };
      open.push(node, node.g + W * heurY(x, z, y));
      }
    }
  }
  if (!found) {
    const probe = (P0, a) => [10, 30, 60].map((d) => okPlace(P0.x + Math.sin(a) * d, P0.z + Math.cos(a) * d));
    const trail = [];
    for (let n = best?.n; n; n = n.prev) trail.push({ x: n.x, z: n.z, y: n.y });
    return { ok: false, expanded, limit: expanded >= LIMIT, trail, kite: [P, s1, Q, s2], startOk: probe(A, A.a), endOk: probe(B, B.a), endSea: height(B.x, B.z).sea, startSea: height(A.x, A.z).sea };
  }
  const pts = [];
  for (let n = found; n; n = n.prev) pts.push({ x: n.x, z: n.z, y: n.y });
  pts.reverse();
  // (the heights the search planned; along the last curve in, straight on to the far junction's level)
  let tl = 0;
  const tail = found.tail, tailS = tail.map((p, i) => (tl += Math.hypot(p.x - (i ? tail[i - 1] : found).x, p.z - (i ? tail[i - 1] : found).z)));
  tail.forEach((p, i) => { p.y = found.y + (Q.y - found.y) * (tailS[i] / tl); });
  const smoothPts = [...chaikin(chaikin(pts)).slice(0, -1), ...tail];
  smoothPts[0] = { x: A.x, z: A.z, y: P.y };
  let s = 0;
  const S = smoothPts.map((p, i) => (s += i ? Math.hypot(p.x - smoothPts[i - 1].x, p.z - smoothPts[i - 1].z) : 0));
  const L = S[S.length - 1];
  const last = smoothPts.length - 1;
  // The heights: long straight grades, as on a real railway, not up and down with every rise and dip.
  // The track may run anywhere from a cutting CUT deep to an embankment FILL high (the game digs and
  // banks the land to suit: terrain.js), or wherever the search had it (a bridge or tunnel it chose),
  // and takes the straightest way through that corridor.
  const pre = smoothPts.map((p) => p.y);
  const band = smoothPts.map((p, i) => corridor(height(p.x, p.z).n, pre[i]));
  band[0] = [P.y, P.y]; band[last] = [Q.y, Q.y];
  profile(smoothPts, S, band);
  const Gp = smoothPts.map((p) => height(p.x, p.z).G);
  smoothPts[0].y = P.y; smoothPts[last].y = Q.y;
  for (let i = 1; i <= last; i++) { const d = (S[i] - S[i - 1]) * Math.max(Gp[i], Gp[i - 1]); smoothPts[i].y = Math.min(Math.max(smoothPts[i].y, smoothPts[i - 1].y - d), smoothPts[i - 1].y + d); }
  smoothPts[last].y = Q.y;
  for (let i = last - 1; i >= 0; i--) { const d = (S[i + 1] - S[i]) * Math.max(Gp[i], Gp[i + 1]); smoothPts[i].y = Math.min(Math.max(smoothPts[i].y, smoothPts[i + 1].y - d), smoothPts[i + 1].y + d); }
  // (and what the final heights need, once the junctions' switches are settled: see settleHeights)
  const nat = smoothPts.map((p) => height(p.x, p.z).n);
  return { ok: true, pts: smoothPts, length: L, expanded, feasible: Math.abs(Q.y - P.y) <= MAX_GRADE * L, S, pre, nat, G: Gp };
}

// A cubic curve from a (heading ha) to b (heading hb), if it's no tighter than curvature kMax and ok()
// all along; its points (from a step past a, to b), or null.
function bezier(a, ha, b, hb, kMax, ok) {
  const d = Math.hypot(b.x - a.x, b.z - a.z), k = d / 3;
  const p1 = { x: a.x + Math.sin(ha) * k, z: a.z + Math.cos(ha) * k }, p2 = { x: b.x - Math.sin(hb) * k, z: b.z - Math.cos(hb) * k };
  const n = Math.max(3, Math.ceil(d / 6)), pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, s = 1 - t;
    pts.push({ x: s * s * s * a.x + 3 * s * s * t * p1.x + 3 * s * t * t * p2.x + t * t * t * b.x,
      z: s * s * s * a.z + 3 * s * s * t * p1.z + 3 * s * t * t * p2.z + t * t * t * b.z });
  }
  for (let i = 1; i < n; i++) {
    const p = pts[i - 1], q = pts[i], r = pts[i + 1];
    const h1 = Math.atan2(q.x - p.x, q.z - p.z), h2 = Math.atan2(r.x - q.x, r.z - q.z);
    const ds = (Math.hypot(q.x - p.x, q.z - p.z) + Math.hypot(r.x - q.x, r.z - q.z)) / 2;
    if (Math.abs(wrap(h2 - h1)) / ds > kMax) return null;
  }
  for (const p of pts) if (!ok(p.x, p.z)) return null;
  return pts.slice(1);
}

function chaikin(pts) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    out.push({ x: 0.75 * a.x + 0.25 * b.x, z: 0.75 * a.z + 0.25 * b.z, y: 0.75 * a.y + 0.25 * b.y }, { x: 0.25 * a.x + 0.75 * b.x, z: 0.25 * a.z + 0.75 * b.z, y: 0.25 * a.y + 0.75 * b.y });
  }
  out.push(pts[pts.length - 1]);
  return out;
}

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(v, k) {
    const a = this.a; a.push([k, v]);
    let i = a.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0][1], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}
