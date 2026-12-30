# Planned tracks

The railway can be planned for the whole world up front from the seed (`src/plan.js`), instead of
grown out from the train piece by piece (`src/tracks.js`). Planned lines can't cross.

- **See it from above:** `tools/plan.html?seed=3&km=12` (add `&color=height` to colour track by height).
  The panel on the right measures crossings, failed lines, grades, tunnels, summit loops and more.
- **Check what a rider would see:** `tools/check.html?from=1&to=20` plans the squares round the start
  for each seed, as the game does, and lists tunnels and bridges over dry land in gentle country
  (and whether a bridge is a hump: up and back down again), and cuttings that dip to the water (they'd
  flood). Takes a minute or two.
- **Ride it:** add `?tracks=planned` to the game's address. The plan is worked out a 3 km square at a
  time in a background worker (`src/planworker.js`, `src/plancell.js`) and turned into track by
  `src/planned.js`. Not there yet: stations, depots (the ride starts out on the line) and grand bridges.
  When grand bridges come, their rivers and highways reshape the land (`carvers` in `heights.js`), and
  the worker will need to know about them too, or it will plan over the land as it was.

## How it works

- Block centres sit on a jittered hexagonal grid. The lines run along the borders between blocks
  (a Voronoi diagram), so they never cross. Where three blocks meet there's a wye junction: from any
  line coming in, the train can go left or right.
- Each line is routed over the land inside its own strip (the two triangles from its junctions to the
  side between its two blocks) by a hybrid A* search: gentle curves, steady grades (up to 14% in gentle
  country, 18% in the mountains), going round hills rather than through them.
- Junctions keep 260 m inside their triangles (so no line is too short), off the sea, and at most
  25 m above or below their own ground. Their heights are evened out so every line can make its climb.
- In gentle country lines keep close to the land: no tunnels under little hills (they go round or
  over, within 8 m of the land) and no bridges over dry land where they could run along the ground (more
  than 4 m above it costs, though not so much that a line wanders off the long way round). The last
  straight run in to a junction can't pass under a knoll either. Track never goes below 2 m above the
  water, so no cutting floods.
- A gentle junction sits at a level that suits its ground (no knoll burying its curves, no dip leaving
  them up on a bridge), and moves to flatter ground near by if its spot is rough. Each of its switches
  is at its own ground (within 10 m of that level) and the curves between them follow the land. If one
  of its lines climbs into the mountains, that line's switch alone is lifted (up to 25 m) for the climb.
- In the mountains a junction's switch also moves towards its own ground (up to 25 m), when that's the
  way its line is going anyway: no switch out on a viaduct over the hillside below a junction on a
  knoll. The curves between switches follow the land, and no two switches are further apart in height
  than the curve between them can climb. If a line can't be routed from where its switch moved to,
  the switch goes back to its junction's height.
- The curves into a summit loop's switch climb at most 17%: the junction is raised towards the
  switch as far as its lines can still make their climbs, and the switch is lowered the rest of the way.
- The track's heights are worked out like a real railway's: long straight grades, not up and down
  with every rise and dip. Once a line's way over the land is found, its heights take the straightest
  way through a corridor from a 9 m cutting to a 5 m embankment (the game digs the cuttings and banks
  up the embankments: `terrain.js`), or through a bridge or tunnel where the search already chose one.
  The grade changes are then rounded off. Curves through junctions and loops get the same treatment.
- A route that crosses over itself with less than 12 m between is tried again. Each background worker
  remembers the routes it has worked out, as most lines are in two or three squares' plans.
- Each mountain is the middle of its own block. One junction on the line round it has a summit loop:
  a line that climbs onto the mountainside and runs right round below the peaks, and back down.
- Lines may bridge across bays of the sea. Lines near the sea keep just behind the beach. A line with
  nowhere to go ends in a turning loop.

## Known issues (accepted for now)

Measured with `tools/plan.html` on seeds 1-4, 12 x 12 km each.

- **A few mountains get no summit loop** (2 of 28). One has its twin's peaks in the way on one side (a
  loop round both would need ~1.2 km of clear room; there's ~0.7 km). One has a ring junction only
  628 m from its summit, leaving too narrow a band on the shoulder. Each would be 45%+ tunnel.
- **Summit loops are 0-26% tunnel** (most under 20%). Some went up by 5-18 points (seeds 3 and 4)
  when the curves into them were kept to the grade limit: they used to climb at up to 25% (44% with
  some newer worlds), and now the loop starts lower, so its way up runs into the mountainside.
- **Mountain lines tunnel more than gentle country**: 5-7% of all track is in tunnel, nearly all of it
  in the mountains (gentle country is under 1%).
- **A few lines are left out where the mountainside is too steep** (0-1 per area): their junctions are
  too far apart in height to climb even winding. Their junctions become bends or get turning loops.
- **Five short gentle-country tunnels in 20 worlds** (`tools/check.html?from=1&to=20`, 1,289 km of
  track): 32-194 m, each through a real hill 15-25 m above the track, on short lines with no room
  round (one on a junction curve).
- **Bridges over dry land in gentle country: 47 km in those 20 worlds (3.7% of the track)**, nearly all
  level or a steady slope: across valleys, and ramps up off junctions on the edge of the mountains.
  One small hump (6 m, seed 6). (Before: 176 km, with 240 humps.)
- **Planning is about 1.3x slower** than before these fixes (the game starts about a second later).
- **A few mountain lines can't be routed at all** and are left out (seed 5 `1,-1|1,0`, seed 10
  `2,1|3,2`, found outside the four test seeds; they failed before these fixes too).
- **Routing speed**: nearly every line takes under 50 ms, but about 1 in 70 takes up to ~1.6 s, and
  planning a 12 km area takes ~0.4-0.5 s. In the game this has to run in the background.
