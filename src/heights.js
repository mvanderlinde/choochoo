import { WATER_Y, perlin, smooth, mix, fbm, mulberry32 } from './noise.js';
import { biomeWeights, coastDistance, setBiomeSeed, mountainCentreDistance, quarrySites } from './biomes.js';

// The infinite height field the world is generated from, built from the biome regions.
export { WATER_Y, perlin, smooth, mix, fbm, mulberry32 };
export { biomeWeights };

// 0 = not mountains, 1 = mountain country.
export function mountainMask(x, z) { return biomeWeights(x, z).w.mountain ?? 0; }

// ---------- the height the track bed follows ----------
const MASSIF = 300;
// 0 at the foot of a mountain massif, 1 on top
export const massifUp = (x, z) => smooth(1600, 250, mountainCentreDistance(x, z));
const gentle = (x, z) => 10 + fbm(x / 700 + 0.13, z / 700 + 0.29, 2, 13.7) * 10;
const TRACK_BASE = {
  quarry: (x, z) => Math.max(8, gentle(x, z) - 6), // (the line drops a little, down into the pits)
  meadow: gentle, autumn: gentle, winter: gentle, christmas: gentle,
  rainforest: (x, z) => 13 + fbm(x / 700 + 0.13, z / 700 + 0.29, 2, 13.7) * 14,
  swamp: () => 4.6,
  ocean: () => 5,
  // up the mountains: each mountain region is one huge massif, and the line winds its way right up it
  // on steep grades (see GRADE in tracks.js) to a high shoulder about 300 m up, round below the
  // summits, and back down
  mountain: (x, z) => 20 + MASSIF * smooth(0, 0.75, massifUp(x, z)) * (0.85 + 0.3 * fbm(x / 900, z / 900, 2, 14.9)),
};

function trackBase(bw, x, z) {
  let h = 0;
  for (const b in bw.w) h += bw.w[b] * TRACK_BASE[b](x, z, bw);
  return Math.max(5, h);
}
// The line's height blends between biomes over a wide distance, so the climb into the mountains is gradual.
const TRACK_SOFT = 380;
export function trackBaseHeight(x, z) { return trackBase(biomeWeights(x, z, TRACK_SOFT), x, z); }

// ---------- the land, before tracks and towns carve it ----------
function lowland(base, x, z, hills, lakes = true) {
  const h = base + 3 + fbm(x / 170, z / 170, 4, 1.7) * hills;
  if (!lakes) return h;
  return mix(h, -6, smooth(0.18, 0.4, fbm(x / 600 + 0.5, z / 600 + 0.5, 2, 21.1)));
}
const LAND = {
  meadow: (b, x, z) => lowland(b, x, z, 24),
  autumn: (b, x, z) => lowland(b, x, z, 22),
  winter: (b, x, z) => lowland(b, x, z, 20),
  christmas: (b, x, z) => lowland(b, x, z, 16),
  // big jungly hills
  rainforest: (b, x, z) => {
    const n = 1 - Math.abs(perlin.noise(x / 110, z / 110, 6.6));
    return b + 3 + fbm(x / 150, z / 150, 4, 1.9) * 26 + n * n * 18;
  },
  // flat and boggy, with lots of murky pools just below the water line
  swamp: (b, x, z) => WATER_Y - 0.7 + fbm(x / 45, z / 45, 3, 71.3) * 3.2 + fbm(x / 300, z / 300, 2, 72.9) * 1.0,
  // the massif the line climbs (b, its height here): gullies down its slopes (tall bridges over
  // them), the odd spur and craggy outcrop (cuttings and short tunnels), and lakes down in the valleys
  // at its foot. In the middle, above the shoulder the line runs round, the great jagged snowy
  // summits tower up another few hundred metres.
  mountain: (b, x, z) => {
    const up = massifUp(x, z);
    const rg = 1 - Math.abs(perlin.noise(x / 260, z / 260, 3.3));
    const gullies = -smooth(0.8, 0.97, rg) * mix(15, 55, up); // narrow clefts down the mountainside
    // the summits: a cluster of great rocky peaks and spires, on ridges running out from the middle
    const summit = smooth(0.88, 1, up);
    const crest = 1 - Math.abs(perlin.noise(x / 300, z / 300, 9.1)), spire = 1 - Math.abs(perlin.noise(x / 110, z / 110, 4.4));
    const peaks = summit * (40 + summit * (90 + 260 * crest ** 3 + 70 * spire ** 2));
    const crag = Math.max(0, perlin.noise(x / 60, z / 60, 8.8) - 0.3);
    const h = b - 2 + fbm(x / 220, z / 220, 3, 1.7) * 12 + gullies + peaks + crag * 18;
    const lake = smooth(0.22, 0.32, fbm(x / 600 + 0.5, z / 600 + 0.5, 2, 21.1) * smooth(0.3, 0.05, up)); // (with steep shores)
    return mix(h, -8, lake);
  },
  // a long beach, then the open sea
  ocean: (b, x, z, bw) => {
    if (!bw.ocean) return lowland(b, x, z, 12, false);
    const s = coastDistance(bw.ocean, x, z), u = -s;
    if (u > 0) return WATER_Y + 1 + smooth(0, 160, u) * 7 + fbm(x / 90, z / 90, 2, 62.7) * 1.5 * smooth(0, 60, u);
    return WATER_Y + 1 - smooth(0, 25, s) * 3 - smooth(0, 220, s) * 11;
  },
};

// Quarries: open pits, their floors level with the line, ringed by walls cut in big steps up to the
// land around, with level pads on the floors for the work sites.
const BENCH = 7;
function quarryLand(b, x, z) {
  const n = fbm(x / 240 + 0.7, z / 240 + 0.2, 3, 81.3);
  const up = 35 * smooth(-0.08, 0.28, n), L = up / BENCH, i = Math.floor(L);
  return b + BENCH * (i + smooth(0.86, 1, L - i)) + fbm(x / 40, z / 40, 2, 82.1) * 0.4;
}
LAND.quarry = (b, x, z) => {
  let h = quarryLand(b, x, z);
  for (const s of quarrySites(x, z)) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < s.r + 30) h = mix(s.y ??= trackBaseHeight(s.x, s.z), h, smooth(s.r, s.r + 30, d));
  }
  return h;
};

// Big features that reshape the land around them (the rivers and highways under the grand bridges,
// see crossings.js): each has carve(x, z, h), which returns h unchanged away from it.
export const carvers = new Set();

export function naturalHeight(x, z) {
  const bw = biomeWeights(x, z), base = trackBaseHeight(x, z);
  let h = 0;
  for (const b in bw.w) h += bw.w[b] * LAND[b](base, x, z, bw);
  for (const c of carvers) h = c.carve(x, z, h);
  return h;
}

// ---------- climate ----------
// Weather fronts drift slowly over time (t in seconds); some biomes are wetter than others.
let climate = [0, 0];
export function setClimateSeed(seed) {
  const r = mulberry32(seed); climate = [r() * 1000, r() * 1000];
  setBiomeSeed(Math.floor(r() * 1e9));
}
const WET = { rainforest: 0.17, swamp: 0.08, christmas: 0.12, winter: 0.03, ocean: -0.04, autumn: 0.02 };
export function wetness(x, z, t, bw = biomeWeights(x, z)) {
  let bias = 0;
  for (const b in bw.w) bias += bw.w[b] * (WET[b] ?? 0);
  return fbm(x / 900 + climate[1] + t * 0.005, z / 900 + climate[0] - t * 0.003, 2, 41.3) + bias;
}
// 0..1: how snowy it is here (snow on the ground, and snow instead of rain)
export function snowiness(bw) { return smooth(0.3, 0.75, (bw.w.winter ?? 0) + (bw.w.christmas ?? 0)); }
export function groundSnow(x, z) { return snowiness(biomeWeights(x, z)); }
