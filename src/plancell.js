// One square of the planned railway, worked out in full: its junctions (where they are, which way
// each line leaves, and the curves through them) and the routes of the lines from them. Plain data,
// so it can come from the background worker (planworker.js) or, if the train ever gets ahead of
// that, be worked out on the spot.
import { planArea, routeLine, junctionCurves, settle, isolated } from './plan.js';

export const CELL = 3000;        // the squares (m)
const NEAR = 1000;               // (junctions this far round the square are worked out too: turning loops
                                 // keep clear of their neighbours', and those may be just over the edge)

export function planCell(seed, [ci, cj]) {
  const x0 = ci * CELL, z0 = cj * CELL, x1 = x0 + CELL, z1 = z0 + CELL;
  const plan = planArea(seed, x0 - NEAR, z0 - NEAR, x1 + NEAR, z1 + NEAR);
  const mine = (v) => v.x >= x0 && v.x < x1 && v.z >= z0 && v.z < z1;
  const near = plan.verts;
  // route every line from a junction in or near the square
  const lines = new Set();
  for (const v of near) for (const l of v.lines) lines.add(l);
  for (const l of lines) { const r = routeLine(l); l.route = r.ok ? r : null; }
  const routed = (a) => !!a.line?.route;
  // (a line cut off from everything else is left out, and so is one leading only to a turning loop
  // that would run into another, as in the viewer)
  for (const l of lines) if (l.route && isolated(l, routed)) l.cut = true;
  for (const l of lines) if (l.cut) l.route = null;
  for (const l of settle([...lines], near, (a) => a.line?.route && !a.line.left)) l.route = null;
  const live = (a) => !!a.line?.route;

  const key = (v, a) => `${v.id}#${a.loop ? 'loop' : a.line.id}`;
  const pt = (p) => [p.x, p.y, p.z];
  const verts = [], outLines = new Map();
  for (const v of near) {
    if (!mine(v)) continue;
    const curves = junctionCurves(v, live);
    if (!curves.length) continue;
    const arms = v.arms.filter((a) => a.loop || live(a)).map((a) => ({ key: key(v, a), x: a.x, z: a.z, y: a.y ?? v.y, a: a.a, line: a.line?.id ?? null, loop: !!a.loop }));
    verts.push({
      id: v.id, x: v.x, z: v.z, y: v.y, arms,
      curves: curves.map((c) => ({ from: key(v, c.from), to: key(v, c.to), loop: !!c.loop, summit: !!c.summit, pts: c.pts.map((p) => [p.x, p.y ?? v.y, p.z]) })),
    });
    for (const a of v.arms) if (live(a)) {
      const l = a.line;
      if (!outLines.has(l.id)) outLines.set(l.id, { id: l.id, from: key(l.p, l.armP), to: key(l.q, l.armQ), pts: l.route.pts.map(pt) });
    }
  }
  return { verts, lines: [...outLines.values()] };
}
