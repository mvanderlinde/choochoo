# Planned tracks

The railway is planned for the whole world up front from the seed (`src/plan.js`), instead of grown
out from the train piece by piece (`src/tracks.js`). Planned lines can't cross. This is the game's
track; add `?tracks=grown` to the address for the original.

- **See it from above:** `tools/plan.html?seed=3&km=12` (add `&color=height` to colour track by height).
  The panel on the right measures crossings, failed lines, grades, tunnels, summit loops and more.
- **Check what a rider would see:** `tools/check.html?from=1&to=20` plans the squares round the start
  for each seed, as the game does, and lists tunnels and bridges over dry land in gentle country
  (and whether a bridge is a hump: up and back down again), and cuttings that dip to the water (they'd
  flood). Takes a minute or two.
- **Check the quarries:** `tools/quarries.html?from=1&to=10&km=25` rides both tracks and checks each
  quarry it goes into (its station, its work sites, and how the track gets through). Rides go into
  few quarries (three in 250 km on the grown track).
- **Check the ski villages:** `tools/skivillages.html?from=1&to=10&km=25` rides both tracks and checks
  each ski village (mountain station) it passes: its chairlift, track near the lift or ski run, the
  ground round it and the line either side. Planned rides go into the mountains little (about 3 km of
  every 25), so they meet few.
- **Check the level crossings:** `tools/crossings.html?from=1&to=10&km=25` rides both tracks as
  `ride.html` does and checks every road it passes.
- **Ride it as a measurement:** `tools/ride.html?from=1&to=10&km=25` rides the original track and the
  planned track for 25 km on each seed, turning left or right at random, and measures what the train
  goes over (`&mode=planned` or `&mode=grown` for just one). This is the measure to trust: it sees the
  joins between lines and junction curves, which measuring each piece on its own misses.
- **Ride it:** it's the game's track. The plan is worked out a 3 km square at a
  time in a background worker (`src/planworker.js`, `src/plancell.js`) and turned into track by
  `src/planned.js`. The ride starts asleep in a depot near the middle of the world, as on the grown
  track.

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
  3. The line's station, depot or grand bridge, if it has one (below), which may move its switches.
  4. Each line's heights again, between those switches.
  5. Each curve and turning loop, carrying on the lines' grades through the switches, so the ride runs
     smoothly from a line through a junction onto the next line; and each summit loop's changes of
     grade rounded off (`roundOff`), as the lines' are. Where two curves part at a switch they keep to
     the same heights until they're apart: each keeps exactly to the line's grade carried on through
     the switch till they're 10 m apart (their beds side by side), then within a quarter of how much
     further apart they are (so the ground between them is a gentle bank, never one up on a ledge
     above, or under, the other). So that they can, once the lines have picked their ends, a mountain
     junction's switches are never further apart in height than the curve between them can climb
     leaving 50 m level at each end: the two come closer, as far as their lines can still climb (not a
     line with a station or depot, nor a summit loop's switch) (`settleHeights`). If the land would make that too steep, over a hill
     say, the curve goes through it in a deeper cutting or a tunnel once it's apart (`joinUp`).
  6. In the game, no switch is on a bridge or in a tunnel: a line's bridge or tunnel ends 15 m before
     it, and each curve stays on the ground until it's 20 m from the others from that switch, then gets
     its own deck or portal (`openEnds` in `planned.js`).

  A switch's height depends only on its own junction and its own line, so every square's plan has the
  same, and the line and the curves meet exactly.
- **Stations and depots** are part of the plan (`stopSpots` and `pickStop` in `plan.js`), settled with
  the heights. A line may have one or the other: every line with room for a depot gets one, and a line
  without one rolls for a station (60%: about as many as on the grown track).
  - A **station** is on a straight stretch at least 140 m from either switch, with room for its town
    (120 m from the line's strip sides, so no other line comes within ~155 m, and clear of summit loops)
    on dry, fairly even ground. The line is level 60 m either side of its middle (the platform, and the
    train stopped at it), easing into its grade over the next 60 m.
  - A **depot** is in gentle country (mountainness under 0.35), on a 400 m piece of line (cut out of the
    line in the game: `planned.js`) that's nearly straight (no more than 2 m off its chord over 120 m
    either side of its middle, 6 m over 200 m) and level 140 m either side, easing over the next 80 m.
    Its yard is built straight (`depot.js`), so the line is made straight through it: along the chord
    150 m either side of its middle, easing back onto its route over the next 95 m (`straighten`:
    it moves no more than a few metres, well inside its strip; the tightest curve that makes is no
    tighter than the line's own). Its yard is beside it on whichever side fits inside the line's strip (so clear of every
    other line) on dry, even ground. The train can turn into it only going one way along the line (the
    other way, it's a trailing junction, as on a real railway); the rest is the grown track's depot:
    the wash, the paint shop and the sleeping shed.
  - Either is levelled at the height the line would be anyway, as near as the land lets it, and the
    best spot is where that moves the line least (then on even ground, near the middle of the line).
    Each spot is tried out in full, and only taken if the line's switches can climb to and from it
    through its corridor and its heights come out level through it. The train can come to a station
    either way along its line, and it keeps its name if it's built again. In the game there's no tunnel
    or bridge within 120 m of a station: the ground round it is levelled to its platform.
  - A line through the middle of a **quarry** has its station there, before anything else (as on the
    grown track, where a quarry always has one). A quarry's station has site cabins and heaps round it,
    not a town, and the quarry's walls are stepped, so it can be on rougher ground (28 m), in a deeper
    cutting (25 m) or on a higher bank (10 m), closer to the strip's sides (80 m), and move the line
    further (10 m). The quarry's work sites, with their trucks and diggers, are the grown track's;
    a site whose pad the track crosses doesn't get going.
  - A line through the **mountains** has its station there (a ski village) before anything else too.
    A mountain line winds and climbs, so a ski village only has to be straight along its 40 m
    platform, and it can move the line further (12 m, as the grown track levels the whole 260 m of a
    mountain station's piece), on rougher ground (40 m: the grown track's are on up to 54 m), in a
    deeper cutting (14 m) or on a higher bank (9 m). Its chairlift and ski run are planned with it
    (`skiLift`): up the mountainside, inside the line's strip (so clear of every other line), clear of
    summit loops and of the line itself; 200-340 m long (the grown track's are all 340 m), with the
    run on whichever side has room. A spot with no clear way up for a lift isn't a ski village.
  - Anywhere else in the mountains (mountainness over 0.5), or at a ski village's spot with no way up
    for its lift, a line has a **mountain village**: a station like a ski village's, without the lift.
    Every station in the mountains is mountain-sized: level 35 m either side of its middle (longer
    than the train), easing into the grade over 45 m, with a village levelled 60 m round it (not
    105 m), so it fits on a mountainside without moving the line far off its climb. 23 of 78 mountain
    lines in ten worlds have a station (3 did before): one every 2.0 km of mountain line, against 1.5 km
    in gentle country. Most of the rest are short lines between junctions, with no room for one.
    A mountain village looks like one, whatever the country round about (`alpine.js`): chalets on a
    green pasture (shingled, with flower boxes, below the snow), cows with bells grazing in a fenced
    meadow across the line, goats on a boulder past the platform, milk churns on the platform, and
    its own names.
- **Grand bridges** are part of the plan too (`grandSpots` and `pickStop` in `plan.js`): a line with no
  depot or station gets one if there's a spot for it. The bridge is over a wide river (with ships) or a
  six-lane highway, a straight corridor across the line that's carved into the land (`crossings.js`).
  - The spot is in gentle country (not the swamp or by the sea), and the line is no more than 3 m off
    straight across the bridge (it's straightened there: `linePts`).
  - The corridor has to fit inside the line's strip, with its banks (so clear of every other line), and
    keep clear of the line's junctions, of the line itself where it carries on, and of summit loops. It
    reaches as far as it can either way, up to 1.5 km, and at least 320 m for a river or 450 m for a
    highway (as on the grown track). It's a river wherever there's room for one (they're the best, with
    their ships), a little narrower than the grown track's so more lines have room; in the snow it's
    always a highway.
  - The bridge is level across the corridor and its banks, high enough for the ships (or, over a
    highway, for the game to sink the highway into a cutting under it), and clear of the land at either
    end. It's as near the height the line would be anyway as that lets it be, and at most 20 m above or
    below it. The line ramps up (or down) onto it at no more than 5.5%.
  - In the game it's the middle of three pieces of the line, like a depot's. Its river or highway is
    made as soon as the line is built, before its track. The design is picked from the line, so it's the
    same each time it's built. The train can cross either way: a drawbridge has a signal at each end,
    and the camera watches the show from the train's end.
  - The plan is worked out over the land without the rivers and highways (they come from the plan): in
    the background worker that's just the land, and when the train gets ahead of the worker and the
    plan is worked out in the game, the ones already carved are set aside while it does.
- **Level crossings** (roads with cars, trucks and buses, and lights and arms that come down for the
  horn) are the grown track's (`roads.js`), placed as the line is built: each ~700 m of a line may have
  one (55%), the same each time the line is built, never on a junction's curves or within 60 m of a
  switch, only where the track is no steeper than 6%, and the road ramps down from the crossing on a
  bank no more than 3 m high (where the land falls away faster than 15%; on both tracks). The horn
  brings the arms down whichever way the train is going. `tools/crossings.html` checks them: one every
  3.6 km of track (the grown track: 3.7 km), none over other track or near a switch, the steepest track
  at one 5.9% (the grown track: 8.6%).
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
- **About half the quarries a line goes through have a station** (6 of 12 in ten worlds; the grown
  track's always do): the other lines climb steeply through the quarry, or have no straight stretch
  there. Most of the track in quarries is up on the stepped walls or across the pits on bridges,
  rather than along the pit floors as on the grown track (it looks fine: the work sites are in view
  below). 8 of 109 work sites have track across their pads, so don't get going.
- **Ski villages are rarer than on the grown track**: most mountain spots have no clear way up for a
  chairlift inside the line's strip, so most mountain stations are mountain villages without one
  (see above). Random rides on planned track go into the mountains less, so you come to them less
  often there.
- **Depots**: one for every 6.7 km of line in the plan (104 in ten worlds; 61, one per 11.5 km, before
  their lines could be straightened). Most lines are too short for one (it needs 500 m of line). A
  line has a depot or a station, not both, so more depots cost some stations (418 to 390 in ten
  worlds). A dirty train (over half dirty) doesn't find more of them, as on the grown track, but heads
  for the nearest: at each junction it goes the way to the nearest depot it can turn into, unless you
  pick (`washWay` in `planned.js`, over the plan up to 12 km ahead), with bubbles on that way's arrow,
  and turns into the depot, where the wash is picked already. A train out of fuel does the same to the
  nearest depot or station, whichever way you pick (`endWay`, with a fuel pump on the arrow), and the
  ride ends there. Riding 25 km on each of seeds 1-10,
  getting dirty 3.5 km after each wash (`tools/ride.html?wash=steer|random`): heading for the nearest,
  29 washes, 3.6 km dirty on average before it turns into a depot (the longest 11 km); at random, 5
  washes, 15 km on average, and 7 of the 10 rides still dirty at the end (up to 22 km).
- **A little under half the grand bridges are over rivers** (30 of 64 in ten worlds; on the grown track
  about 6 in 10): a river, with its banks, needs a wider strip than many lines have.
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
| Ups and downs per km (gentle country) | 0.92 | 0.91 |
| Track steeper than 6% (gentle country) | 4.5% | 5.4% |
| Steepest (as the game draws it) | 57% | 19% |
| Track in tunnel | 13% | 5% |
| Tunnels in gentle country | 104 | 0 |
| Bridges over dry land | 8.5% | 7% |
| Dead ends | 0 | 0 |
| Distance between stations | 2.3 km | 3.4 km |
| Distance between depots (a clean train) | 63 km | 25 km |
| Distance between grand bridges | 13 km | 14 km |

(Both are noisy: 250 km takes in only a handful of depots and grand bridges, and any change to the
track changes which way the random ride goes. The planned track's numbers were 0.89 ups and downs per
km, 5.0% steeper than 6%, 3.9% tunnel, 6.0% dry bridges, 2.9 km between stations and 84 km between
depots on the run before grand bridges came in, when the plan had the same stations and depots. The
same route along the plan's lines, ridden in Node before and after grand bridges: 0.83 / 0.84 ups and downs per
km, 3.87% steeper than 6% both times, tunnel unchanged, dry bridges 5.37% / 5.58%. The original
track's numbers vary from run to run too: the run before last had 0.89 ups and downs per km, 2.9%
steeper than 6%, 62% steepest, 18% tunnel, 76 gentle tunnels and 12% dry bridges.)

The planned track is allowed up to 14% in gentle country (the original keeps to 10%), and its lines
can't cross.
