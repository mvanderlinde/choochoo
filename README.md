# Choo Choo Train

A casual 3D train ride for toddlers, built with Three.js. There's no score and no way to fail.

The world is procedurally generated and endless, and every visit makes a new one. The track keeps branching ahead of the train through hills, forests, lakes and mountains, and a station with a little town turns up every few hundred metres. Stop at a platform and passengers get off and walk into the station, while the people waiting on the platform walk over and board.

Where the land rises high above the track, the train goes through a tunnel with stone portals, and the camera moves to the front of the engine so you can see the way through. Where the land drops away, it crosses a red girder bridge on stone piers.

Every couple of kilometres in gentle country, the line climbs up long ramps onto a grand bridge high above a wide river or a busy six-lane highway, with stone arches carrying it out to the main span. While the engine is on a grand bridge, the camera swoops off to a cinematic view of the bridge with the train going over it: either low down out on the river (or above the highway), panning to follow the train, or up high alongside it like a helicopter. It swoops back once the engine reaches the end of the bridge (not in the cab view). There are six designs, inspired by famous bridges:

- **Suspension**, like the Golden Gate: tall towers, swooping cables and a string of lights along them.
- **Cantilever**, like the Forth Bridge: giant red steel diamonds.
- **Towers**, like Tower Bridge: stone towers with turrets and spires, high walkways, and blue chains. Over a river it's a drawbridge: the first time the train comes up to it, it stops at a red signal, the camera pulls right back out over the river, the middle lifts up in two halves, a tall sailing ship sails through, and the bridge comes back down so the train can go on.
- **Arch**, like Sydney Harbour Bridge: a huge steel arch between granite pylons.
- **Cable-stayed**: white pylons with fans of cables.
- **Viaduct**, like the Glenfinnan Viaduct: a long row of tall stone (or brick) arches.

Big ships sail along the rivers under the bridges: container ships, cruise liners, tankers, paddle steamers, and tugs pushing barges. They turn round at the ends of the river, blow their foghorns as they pass under the bridge, and toot back when you blow the train's horn nearby. Highways have three lanes each way with cars, trucks and buses, tall lamp posts and big green signs. In snowy places it's always a highway, because the rivers would be frozen. Rivers show on the minimap, and highways show as grey roads.

The world is made of big biomes, roughly a minute of riding each, that blend into one another:

- **Meadow:** green hills, lakes and woods.
- **Autumn:** orange, red and yellow trees, birches and leaves tumbling down.
- **Winter:** snow on the ground, snowy trees and frozen lakes.
- **Christmas:** decorated Christmas trees, snowmen and lots of snowfall. Its towns are the North Pole: red, green and gingerbread houses with coloured lights, a striped North Pole signpost, a giant Christmas tree with presents, candy canes, Santa's Workshop, and reindeer (including one with a red nose) with Santa's sleigh.
- **Swamp:** murky pools, willows, dead trees, reeds, lily pads and mist.
- **Rainforest:** big jungly hills, palms, ferns and frequent rain.
- **Mountains:** each mountain region is a huge massif with a cluster of jagged snowy summits in the middle, 500 to 700 m high, and lakes in the valleys at its foot. The line winds its way up the mountainside on a steep 10% grade, with a rack rail up the middle of the steep bits. The engine slows down, puffs harder and chuffs louder going up. It climbs on ledges above the drops, over tall viaducts across the gullies and through the odd tunnel, about 300 m up to a high shoulder (often up in the clouds). It runs round below the summits for a while, then winds back down. There are no junctions on the way up or round the top; at the foot of a mountain, one way heads up it and the other off round it. Up high the haze clears, so you can see right out over the valleys to the land and mountains kilometres away. The forest stops at the tree line, and the upper slopes are snowy. Its towns are ski villages: wooden chalets with balconies and steep snowy roofs, a chairlift with people riding up the mountain, and skiers zig-zagging down the run beside it.
- **Ocean:** the line follows a long beach beside the open sea, with palms, sailboats and lighthouses.

Station names suit the biome they're in: Pumpkin Patch in autumn, Jingle Bell Junction at Christmas, Froggy Falls in the swamp, Toucan Town in the rainforest, Eagle Peak in the mountains, Seashell Shore by the sea, and so on.

The weather changes as you go: sunny, cloudy, rain or snow falling. Some biomes are wetter than others. An icon in the top-right corner shows the weather and the biome.

The train gets dirtier the further it goes, with mud and soot building up from the wheels, faster through swamps and rainforests. Rain slowly washes it clean again and leaves it shiny and wet for a while.

Every so often the line runs past a train depot (anywhere but up in the mountains: by the sea the yard is always on the land side, and in the swamp it's built up on an embankment above the pools). It's a big yard full of sidings and parked passenger and freight trains, with engines peeking out of the engine shed. It also has a water tower, a coal stage, stacks of containers, and a turntable that slowly spins an engine round while a little shunting engine trundles up and down.

You can drive into a depot too. Just before the yard the line splits, and if you take the depot's way, the train stops just inside the yard, where its track splits three ways, and you choose what to do: ⬅ ➡ to pick and ⬆ to go, or tap a choice. That picks the way the train goes, and each way runs through its own bay of the long brick depot building (with a sign over each door) before they merge again and rejoin the main line. The train drives itself through (⬇ still stops it), and the camera moves to watch:

- **🫧 Train Wash**: through the wash bay, which has a glass wall along the main line side so you can watch the spinning brushes, spray and bubbles. Each car comes out clean and shiny.
- **🎨 Repaint Train**: in one end of the paint shop and out of the other in a new colour scheme, with clouds of paint puffing out of the roof vents as each car gets done (fresh paint is spotless, too).
- **😴 Sleep Until Morning**: into the sleeping shed, where the roller shutters come down and the hours fly by until 7 in the morning (about 8 seconds, whatever the time). Then the shutters go up, and off you go.

Depots are rare while the train is clean, but once it's really dirty they turn up much more often, about every kilometre and a half.

The quarry (⛏️) is a small biome, a patch about 900 m across. The line drops down into big open pits of dusty sand and gravel. Their walls are cut in great steps, banded with different rock, and there are heaps of sand and gravel and piles of boulders everywhere. Out on the pit floors are work sites. Big yellow and orange dump trucks drive round a haul road to an excavator, which scoops three bucketfuls of rock into each one. Then they reverse ("beep... beep...") into a bay, with a construction worker waving them back, and tip the rocks out in a cloud of dust. Some tip into a crusher, whose conveyor carries the gravel up onto a great heap; others tip onto a heap that a bulldozer pushes up. Each site has a site office and a floodlight, and construction workers in hard hats and hi-vis vests potter about and wave at the train. There's always a station in the middle of the quarry, with site cabins, heaps and a parked dump truck round it instead of a town. The people waiting there are construction workers.

Day turns to night about every six minutes. At dusk the sky glows orange, then the stars and moon come out. The engine's headlamp, the coach windows and the red tail lamp switch on, along with car and bus headlights, platform lamps and town windows. They all switch off again at dawn. The engine's headlamp also comes on inside tunnels.

Roads cross the track at level crossings, with cars, trucks and buses driving on them. The crossing lights and arms only come on when you press SPACE (the same button as the horn). If you don't, the traffic keeps crossing, and any car the train hits gets squashed flat. Once the train has passed it pops back up with a boing and drives off.

## Run
```
cd train-game
python3 -m http.server 8765
```
Then open http://localhost:8765 and press ▶ Play (or Enter) to start. Sound needs that first press.
The ride always starts in a depot, with the train asleep in its sleeping shed. Press ▶ Play (or Enter) and the shutters roll up ("Good morning!"), then press ⬆️ to drive out. The depot is in gentle country (meadow, autumn, winter or Christmas), and the first biome along the line is a random one, or the one you pick with `?biome=`.
Add `?seed=123` to the URL to replay a particular world, `?bridge=1` to get grand bridges much more often (or `?bridge=suspension`, `cantilever`, `towers`, `arch`, `stayed` or `viaduct` for lots of one design), `?depot=1` to get a depot straight away (and lots more after it), `?hour=19` to start at a particular time of day (the default is 9 in the morning), and `?biome=ocean` to pick the first biome you drive into (`meadow`, `autumn`, `winter`, `christmas`, `swamp`, `rainforest`, `mountain`, `ocean` or `quarry`).

## Settings

The start screen has two big buttons, ▶ Play and ⚙️ Settings. There's no settings button in the game itself, so little ones can't change them mid-ride; on a keyboard, Escape pauses the game and brings the two buttons back (Escape, Enter or ▶ Play carries on). Settings are kept in the browser:

- **Quality** (Low, Medium or High, the default): Low draws at 1× resolution with no antialiasing or shadows and fewer trees, rain and snow, for older tablets and phones; Medium is in between. Changing it reloads the page into the same world (so mid-ride it starts the ride again).
- **Stimulation level** (Normal, the default, Less or Least):
  - Less is quieter, with a softer horn that only sounds when it's pressed (not when leaving stations and depots or at drawbridges), softer bells, no bells for key-mashing or taps on the world, a gentler top speed, lighter weather and slightly softer colours.
  - Least is quieter still: no spoken lines, crossing or drawbridge bells, beeps or ships' horns; a soft horn only when pressed, and not too often; crossing lights that stay on instead of flashing; no rain, snow or falling leaves; a slow top speed; and muted colours.
- **Fuel** (Off, the default, or On): with it on, a fuel gauge under the passengers runs down from full over the **fuel limit** (a slider from 5 to 20 minutes of play, 15 by default; paused time doesn't count). When it's empty the screen says "Out of Fuel", the train carries on at its usual speed and heads for the nearest station or depot: at each junction it goes that way, whichever way is picked (the arrow has a ⛽ on it). It stops there by itself, even at a station or depot it's already been to, and the ride fades to "Thanks for playing! :)" and ends. **▶ Play Again** under it (or Enter) starts a new ride in a new world, as if the game had just been opened; if a settings PIN is set, it asks for the PIN first.
- **Settings PIN**: an optional 4-digit PIN that has to be entered to open Settings, and to play again after the fuel runs out. Forgot it? Open the game with `?resetpin` added to the address to remove it.

## Controls
| Key | Action |
|---|---|
| ↑ | Go faster (the train keeps cruising when you let go) |
| ↓ | Slow down / stop. A tap when "Station! Press ⬇" shows makes the train glide in and stop at the platform |
| ← / → | Pick which way to go at the next junction (shown by the green arrow signs and the on-screen arrows) |
| Space | Toot toot! It also turns on the lights and lowers the arms at the next level crossing |
| Any letter | Ding a bell |
| C | Change camera (chase / orbit / cab / high) |
| M | Show or hide the minimap |
| F | Fullscreen |
| Esc | Pause (with the Play and Settings buttons) |

On a phone or tablet, big buttons appear instead: hold the green ⬆ to go and the red ⬇ to slow down, and tap ⬅ / ➡ for the junctions, 📯 for the horn, 🎥 to change the camera and 🗺️ to show or hide the map. Tapping anywhere else rings the bell. It can be added to the home screen like an app (on an iPhone or iPad: Share, then Add to Home Screen): it gets its own train icon, opens full screen, and works without a connection once it has been opened once. Add `?touch` to the URL to show the buttons on a computer.

## Code map
- `src/noise.js`: shared noise and math helpers
- `src/biomes.js`: the biome regions (jittered cells with blended borders) and the ocean coastlines
- `src/heights.js`: the endless height field built from the biomes (hills, peaks, swamp pools, beaches, lakes), the line's height and the climate
- `src/flora.js`: trees, plants and props for each biome, and which grow where
- `src/plan.js`: the railway planned for the whole world from the seed (junctions, lines routed over the land, their heights, stations, depots and grand bridges); see `PLANNED_TRACKS.md`
- `src/plancell.js`, `src/planworker.js`: the plan worked out a 3 km square at a time, in a background worker
- `src/planned.js`: the planned railway turned into the track the train rides (the game's track)
- `src/tracks.js`: the original track (`?tracks=grown`): endless track generator (branching tree built about 1.5 km ahead, pruned behind) and junction signs; never steeper than `GRADE`, and in the mountains it steers across the slopes to climb (and go round the top, and back down)
- `src/terrain.js`: 200 m terrain tiles built around the train, each with biome-coloured ground, plants, rocks, lighthouses and town buildings
- `src/structures.js`: tunnels (portals and lining) and bridges (deck, piers and abutments), and where they go
- `src/farland.js`: the far-off land beyond the terrain tiles, about 10 km across and much less detailed, rebuilt round the train a few rows a frame and sunk out of sight under the tiles
- `src/crossings.js`: grand crossings: plans the river or highway corridor across the line (carved into the land via `carvers` in `heights.js`), and runs the ships and the highway traffic
- `src/grandbridges.js`: the six grand bridge designs and their stone-arch approaches, merged into one mesh per material (plus a drawbridge's two lifting leaves)
- `src/ships.js`: the big ships for the rivers
- `src/depot.js`: train depots (yard layout and points, parked trains, shed, turntable, shunter, the wash and the depot house with its repaint and shutters); static parts are merged into one mesh per material
- `src/daynight.js`: the clock, sun and moon, stars, and `nightGlow()`, which fades registered lamps on at dusk and off at dawn
- `src/weather.js`: rain and snow, plus the sky, fog, light, clouds and frozen lakes, following the climate regions in `heights.js`
- `src/roads.js`: roads, level crossings (lights and arms), and the cars, trucks and buses, including squashing
- `src/stations.js`: stations, platforms, towns, station names for each biome and little people, plus the passenger boarding logic
- `src/northpole.js`: the North Pole decorations for stations in the Christmas biome
- `src/quarry.js`: the quarry biome's work sites (dump trucks, excavator, bulldozer, crusher and conveyor, construction workers), built near the train and taken away behind it, and the quarry station's cabins and heaps (the pits themselves are shaped in `heights.js`, and the sites' places picked in `biomes.js`)
- `src/skitown.js`: the chairlift and skiers for ski villages in the mountains (the chalets are built by `terrain.js`)
- `src/train.js`: moves the cars along the track, handles junction choice, passengers, steam puffs
- `src/models.js`: steam locomotive, tender and coaches built from Three.js shapes
- `src/world.js`: sky, water and clouds that follow the camera
- `src/audio.js`: horn, chuffing, bell (synthesized, no audio files)
- `src/settings.js`: the Quality and Stimulation settings (and what each level changes) and the PIN, kept in the browser
- `src/menu.js`: the start screen's Play and Settings buttons, the settings dialog and its PIN keypad
- `src/loading.js`: the loading screen (in `index.html`): a little railway the engine rides along as the world is built, and what's happening (planning the railway, laying the track, growing the hills and trees, warming up the engine)
- `src/minimap.js`: the round minimap in the corner, with the map inside the circle tipped back in 3D (track, the way the train is going, stations, depots, water and biomes, and the train itself), and the 10 nearest places off the map round its rim in their direction (fainter the farther away). A station shows the country it's in (🌼 meadow, 🍂 autumn, ⛄ winter, 🎅 the North Pole, 🐸 swamp, 🌴 rainforest, 🏖️ seaside, ⛰️ mountains, ⛷️ a ski village, ⛏️ a quarry); 🫧 is a depot, 🚢 and 🌉 grand bridges, toggled with M
- `src/main.js`: renderer, lights, input, camera, main loop
- `manifest.webmanifest`, `sw.js` and `icons/`: what lets the game be added to the home screen as an app: its name, icon (`icons/icon.svg`, with PNGs rendered from it) and the offline copy (network first, falling back to the last version fetched)

Everything is procedural, so no asset downloads are needed. Station announcements use the browser's built-in speech voice. Three.js loads from the jsDelivr CDN, which means you need an internet connection.
