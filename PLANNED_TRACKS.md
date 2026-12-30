# Planned tracks

The railway can be planned for the whole world up front from the seed (`src/plan.js`), instead of
grown out from the train piece by piece (`src/tracks.js`). Planned lines can't cross.

- **See it from above:** `tools/plan.html?seed=3&km=12` (add `&color=height` to colour track by height).
  The panel on the right measures crossings, failed lines, grades, tunnels, summit loops and more.
- **Check what a rider would see:** `tools/check.html?from=1&to=20` plans the squares round the start
  for each seed, as the game does, and lists tunnels and bridges over dry land in gentle country
  (and whether a bridge is a hump: up and back down again), and cuttings that dip to the water (they'd
  flood). Takes a minute or two.
- **Ride it as a measurement:** `tools/ride.html?from=1&to=10&km=25` rides the original track and the
  planned track for 25 km on each seed, turning left or right at random, and measures what the train
  goes over (`&mode=planned` or `&mode=grown` for just one). This is the measure to trust: it sees the
  joins between lines and junction curves, which measuring each piece on its own misses.
- **Ride it:** add `?tracks=planned` to the game's address. The plan is worked out a 3 km square at a
  time in a background worker (`src/planworker.js`, `src/plancell.js`) and turned into track by
  `src/planned.js`. The ride starts asleep in a depot near the middle of the world, as on the grown
  track. Not there yet: grand bridges.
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
- A gentle junction sits at a level that suits its ground, and moves to flatter ground near by if its
  spot is rough. The heights junctions and switches are given at this stage are only for routing the
  lines (a line climbing into the mountains, say, is routed for a switch lifted for the climb); the
  final heights come afterwards, all together:
- **The final heights** (`settleHeights` and `junctionCurves`) are worked out like a real railway's:
  long straight grades through a corridor from a 9 m cutting to a 5 m embankment (the game digs the
  cuttings and banks up the embankments: `terrain.js`), or through a bridge or tunnel where the search
  chose one; the grade changes are rounded off.
  1. Each line's heights, with its ends free: where it would like its switches to be.
  2. Each switch's height: where its line would like it, but near enough the middle of its junction
     that the curves between its switches can climb between them (each switch within half of what the
     shortest curve from it can climb). The middle is the junction's height (in gentle country, the
     height that suits its ground), or as near that as its summit loop's switch lets it be; in gentle
     country no switch is so low that a curve from it would have to tunnel under the land on the way.
     A line's two switches are never further apart than the line can climb: if they would be, they
     come closer (a curve at one of them is a little steeper, if they have to).
  3. The line's station or depot, if it has one (below), which may move its switches.
  4. Each line's heights again, between those switches.
  5. Each curve and turning loop, carrying on the lines' grades through the switches, so the ride runs
     smoothly from a line through a junction onto the next line; and each summit loop's changes of
     grade rounded off (`roundOff`), as the lines' are.

  A switch's height depends only on its own junction and its own line, so every square's plan has the
  same, and the line and the curves meet exactly.
- **Stations and depots** are part of the plan (`stopSpots` and `pickStop` in `plan.js`), settled with
  the heights. A line may have one or the other: every line with room for a depot gets one, and a line
  without one rolls for a station (60%: about as many as on the grown track).
  - A **station** is on a straight stretch at least 140 m from either switch, with room for its town
    (120 m from the line's strip sides, so no other line comes within ~155 m, and clear of summit loops)
    on dry, fairly even ground. The line is level 60 m either side of its middle (the platform, and the
    train stopped at it), easing into its grade over the next 60 m.
  - A **depot** is in gentle country, on a 400 m piece of line (cut out of the line in the game:
    `planned.js`) that's straight through its middle and level 140 m either side, easing over the next
    80 m, with its yard beside it on whichever side fits inside the line's strip (so clear of every
    other line) on dry, even ground. The train can turn into it only going one way along the line (the
    other way, it's a trailing junction, as on a real railway); the rest is the grown track's depot:
    the wash, the paint shop and the sleeping shed.
  - Either is levelled at the height the line would be anyway, as near as the land lets it, and the
    best spot is where that moves the line least (then on even ground, near the middle of the line).
    Each spot is tried out in full, and only taken if the line's switches can climb to and from it
    through its corridor and its heights come out level through it. The train can come to a station
    either way along its line, and it keeps its name if it's built again.
- A route that crosses over itself with less than 12 m between is tried again. Each background worker
  remembers the routes it has worked out, as most lines are in two or three squares' plans.
- Each mountain is the middle of its own block. One junction on the line round it has a summit loop:
  a line that climbs onto the mountainside and runs right round below the peaks, and back down.
- Lines may bridge across bays of the sea. Lines near the sea keep just behind the beach. A line with
  nowhere to go ends in a turning loop.

## Known issues (accepted for now)

Measured with `tools/plan.html` on seeds 1-4, 12 x 12 km each, and by riding 25 km on each of seeds 1-10
(`tools/ride.html`).

- **A few mountains get no summit loop** (2 of 28). One has its twin's peaks in the way on one side (a
  loop round both would need ~1.2 km of clear room; there's ~0.7 km). One has a ring junction only
  628 m from its summit, leaving too narrow a band on the shoulder. Each would be 45%+ tunnel.
- **Summit loops are 0-22% tunnel** (most under 15%).
- **Mountain lines tunnel more than gentle country**: 5-7% of all track is in tunnel, nearly all of it
  in the mountains (gentle country is under 1%).
- **A few lines are left out where the mountainside is too steep** (0-1 per area): their junctions are
  too far apart in height to climb even winding. Their junctions become bends or get turning loops.
- **Three short gentle-country tunnels in 20 worlds** (41-183 m, through real hills 16-24 m above the
  track, on lines with no room round), and one in the ten 25 km rides.
- **Bridges over dry land are 6% of the ridden track**, nearly all level or a steady slope (across
  valleys, and up off junctions towards the mountains).
- **About 0.9 ups and downs per km in gentle country** (more than 2 m up and then down, or the other
  way), when riding: the same as the original track. Most come where a junction is in a dip or on a rise.
- **The game's track can be a little steeper than planned for a few metres** (up to 19% where the plan
  has 18%): it draws a smooth curve through the planned points, which overshoots slightly where the
  grade changes.
- **Fewer stations in the mountains**: a mountain world (seed 8) has one every 25 km of riding, as
  straight, level stretches with room for a town are rare on mountainsides. Mountain (ski village)
  stations, with their chairlift, haven't been looked at on planned track yet.
- **Depots are a little rarer than on the grown track, and don't come sooner for a dirty train**: one
  for every 11 km of line in the plan, but riding at random, one every ~84 km (the grown track, with a
  clean train: every ~63 km; a dirty train finds them much more often there). Most lines are too short
  for one (it needs 520 m of line).
- **Planning is about 1.3x slower** than it was before the gentle-country fixes (the game starts about
  a second later, in 3-5 s).
- **A few mountain lines can't be routed at all** and are left out (seed 5 `1,-1|1,0`, seed 10
  `2,1|3,2`, found outside the four test seeds; they failed before these fixes too).
- **Routing speed**: nearly every line takes under 50 ms, but about 1 in 70 takes up to ~1.6 s, and
  planning a 12 km area takes ~0.4-0.5 s. In the game this has to run in the background.

## Compared with the original track

Riding 25 km on each of seeds 1-10 (`tools/ride.html`):

| | Original | Planned |
|---|---|---|
| Ups and downs per km (gentle country) | 0.92 | 0.89 |
| Track steeper than 6% (gentle country) | 4.5% | 5.0% |
| Steepest (as the game draws it) | 57% | 19% |
| Track in tunnel | 13% | 4% |
| Tunnels in gentle country | 104 | 0 |
| Bridges over dry land | 8.5% | 6% |
| Dead ends | 0 | 0 |
| Distance between stations | 2.3 km | 2.9 km |
| Distance between depots (a clean train) | 63 km | 84 km |

(The original track's numbers vary a little from run to run: the last run before this one had 0.89 ups
and downs per km, 2.9% steeper than 6%, 62% steepest, 18% tunnel, 76 gentle tunnels and 12% dry
bridges. The planned track's are the same every time.)

The planned track is allowed up to 14% in gentle country (the original keeps to 10%), and its lines
can't cross.
