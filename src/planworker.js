// The planned railway's background worker: plans one square of the world at a time and routes its
// lines (which can take a second or so), so the game never stalls for it. See planned.js.
import { setClimateSeed } from './heights.js';
import { setStartBiome } from './biomes.js';
import { planCell } from './plancell.js';

let seed = 0;
onmessage = ({ data }) => {
  if (data.init) { seed = data.seed; setClimateSeed(seed); setStartBiome(data.biome); return; }
  postMessage({ cell: data.cell, result: planCell(seed, data.cell) });
};
