import { fbm, mulberry32 } from './noise.js';

// The world is split into big regions (about 1.5 km across), each with its own biome. Regions are
// cells around jittered points; their borders are warped with noise and blended over a couple of
// hundred metres, so one biome melts into the next. biomeWeights() says how much of each biome a
// spot is (the weights add up to 1).

export const BIOMES = ['meadow', 'autumn', 'winter', 'christmas', 'swamp', 'rainforest', 'mountain', 'ocean', 'quarry'];
const CHANCE = { meadow: 0.13, autumn: 0.14, winter: 0.1, christmas: 0.1, swamp: 0.1, rainforest: 0.11, mountain: 0.14, ocean: 0.11, quarry: 0.07 };
const START = ['meadow', 'autumn', 'winter', 'christmas']; // gentle places to begin the ride
export const ICON = { quarry: '⛏️', autumn: '🍂', winter: '⛄', christmas: '🎄', swamp: '🐸', rainforest: '🌴', mountain: '🏔️', ocean: '🌊' };

const CELL = 1500, JITTER = 0.35, SOFT = 110;
// A quarry is a small region: its cell counts as this much further away than it is, so the
// neighbouring regions take most of it, leaving a patch about 900 m across round the middle.
const QUARRY_SHRINK = 600;
let seed = 0, startBiome = null;
const cells = new Map();
export function setBiomeSeed(s) { seed = s; cells.clear(); }
// ?biome=ocean etc: the first biome the ride goes into, once the train's out of the depot it starts at
export function setStartBiome(b) { if (BIOMES.includes(b)) { startBiome = b; cells.clear(); } }

function cell(i, j) {
  // (cached by its exact place: key, its dice, is the same for some pairs of regions, such as (1, 1)
  // and (-1, -1), so caching by that would hand one of them the other's region)
  const id = `${i},${j}`, key = i * 73856093 ^ j * 19349663;
  let c = cells.get(id);
  if (c) return c;
  const r = mulberry32((key ^ (seed * 2654435761)) >>> 0);
  r(); r();
  let biome;
  const centre = i === 0 && j === 0; // the start: the depot the ride begins at, in gentle country
  // ?biome=: every region round the start is that biome, so it's the first one the line runs into
  const ring = !centre && startBiome && Math.abs(i) <= 1 && Math.abs(j) <= 1;
  if (centre) {
    const gentle = START.filter((b) => b !== startBiome);
    biome = gentle[Math.floor(r() * gentle.length)];
  } else if (ring) biome = startBiome;
  else {
    let x = r();
    for (const b of BIOMES) { x -= CHANCE[b]; if (x <= 0) { biome = b; break; } }
    biome ??= 'meadow';
  }
  const a = centre || ring ? (r() < 0.5 ? 0 : Math.PI) : r() * Math.PI * 2;
  // ?biome=ocean: all the sea round the start shares one long straight coast, running the way the
  // train sets off (+z) about 160 m to one side (room for the depot yard), with the sea always on that side. (Each region having
  // its own coast would have it flip about from one to the next, and the line follow it out to sea.)
  const shore = ring && biome === 'ocean' ? (mulberry32((seed * 2654435761 ^ 0x5ea) >>> 0)() < 0.5 ? 0 : Math.PI) : null;
  const fixed = centre || ring; // (no jitter round the start, so the next region is always about as far away)
  c = {
    key, biome,
    // (with ?biome=, the start region sits back behind the depot, so the next one starts soon after it)
    x: (i + (fixed ? 0 : (r() * 2 - 1) * JITTER)) * CELL,
    z: (j + (fixed ? 0 : (r() * 2 - 1) * JITTER)) * CELL - (centre && startBiome ? 300 : 0),
    dx: Math.cos(shore ?? a), dz: Math.sin(shore ?? a), // ocean: direction out to sea
  };
  // ocean: a point on the coast (normally the middle of the region)
  c.ox = shore === null ? c.x : 160 * Math.cos(shore); c.oz = shore === null ? c.z : 0;
  if (cells.size > 5000) cells.clear();
  cells.set(id, c);
  return c;
}

// { w: {biome: weight}, ocean: the ocean cell nearby (or null), oceanW }
// soft: how gradually biomes blend (metres); the track's height uses a much softer blend.
export function biomeWeights(x, z, soft = SOFT) {
  const wx = x + fbm(x / 700, z / 700, 2, 51.1) * 380, wz = z + fbm(x / 700 + 9.3, z / 700 + 4.1, 2, 52.7) * 380;
  const ci = Math.round(wx / CELL), cj = Math.round(wz / CELL);
  const near = [];
  let dmin = Infinity;
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
    const c = cell(ci + di, cj + dj), d = Math.hypot(wx - c.x, wz - c.z) + (c.biome === 'quarry' ? QUARRY_SHRINK : 0);
    near.push([c, d]);
    if (d < dmin) dmin = d;
  }
  const w = {};
  let total = 0, ocean = null, oceanBest = 0;
  for (const [c, d] of near) {
    const k = d - dmin;
    if (k > soft * 5) continue;
    const v = Math.exp(-k / soft);
    w[c.biome] = (w[c.biome] ?? 0) + v;
    total += v;
    if (c.biome === 'ocean' && v > oceanBest) { oceanBest = v; ocean = c; }
  }
  for (const b in w) w[b] /= total;
  return { w, ocean, oceanW: w.ocean ?? 0 };
}

// The middle of the nearest mountain region (for the big smooth massif the line climbs), and how far
// away it is (straight-line distance, without the border wiggles, so the slopes stay gentle).
export function mountainCentre(x, z) {
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL);
  let best = { x: 0, z: 0, d: Infinity };
  for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
    const c = cell(ci + di, cj + dj);
    if (c.biome !== 'mountain') continue;
    const d = Math.hypot(x - c.x, z - c.z);
    if (d < best.d) best = { x: c.x, z: c.z, d };
  }
  return best;
}
export const mountainCentreDistance = (x, z) => mountainCentre(x, z).d;
// the middles of all the mountain regions round (x, z) (within two regions)
export function mountainCentres(x, z) {
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL), out = [];
  for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
    const c = cell(ci + di, cj + dj);
    if (c.biome === 'mountain') out.push({ x: c.x, z: c.z, d: Math.hypot(x - c.x, z - c.z) });
  }
  return out;
}

// Ocean regions: signed distance from the coastline (negative = land, positive = sea).
export function coastDistance(c, x, z) {
  return (x - c.ox) * c.dx + (z - c.oz) * c.dz + fbm(x / 420, z / 420, 2, 61.3) * 90;
}

// The work sites in a quarry region: level pads on the pit floors where the trucks and diggers are
// busy (quarry.js does the work on them; heights.js levels them). Fixed for a world, like the regions.
// Each is { x, z, a: which way it's laid out, r: radius of the pad, kind, seed }.
export const SITE_R = 50;
function sitesOf(c) {
  if (c.sites) return c.sites;
  const r = mulberry32((c.key ^ 0x51ed27 ^ (seed * 2654435761)) >>> 0), sites = [];
  for (let i = 0; i < 80 && sites.length < 6; i++) {
    const a = r() * Math.PI * 2, d = 110 + r() * 380, x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
    if ((biomeWeights(x, z).w.quarry ?? 0) < 0.9) continue;
    if (sites.some((s) => Math.hypot(s.x - x, s.z - z) < 170)) continue;
    sites.push({ x, z, a: r() * Math.PI * 2, r: SITE_R, kind: r() < 0.5 ? 'crusher' : 'heap', seed: Math.floor(r() * 1e9) });
  }
  return (c.sites = sites);
}
// all the quarry work sites in the regions round (x, z) (reach: how many regions out to look)
export function quarrySites(x, z, reach = 1) {
  const ci = Math.round(x / CELL), cj = Math.round(z / CELL), out = [];
  for (let di = -reach; di <= reach; di++) for (let dj = -reach; dj <= reach; dj++) {
    const c = cell(ci + di, cj + dj);
    if (c.biome === 'quarry') out.push(...sitesOf(c));
  }
  return out;
}
// the work site whose pad (plus pad metres) covers (x, z), if any
export function quarrySiteAt(x, z, pad = 0) {
  for (const s of quarrySites(x, z)) if (Math.hypot(x - s.x, z - s.z) < s.r + pad) return s;
  return null;
}
