# Technique: how a 3D film is built

The film is a web page drawn with three.js by the app's own kit. The app writes the page and loads your `film/film.js`. Where DIRECTOR.md (the directing guide) says how a page, its scene, its text or its render commands are made, this guide replaces it. Its section numbers below match the ones DIRECTOR.md points at.

## 1. What you have

- Chrome with a graphics chip, `three` and `three/addons/...` as imports, and the kit. No other libraries, no downloads, no network.
- The app's world: five places, people with movements and faces, and a library of vehicles, trees, buildings and things (`ref/world/catalog.json` has every name, size in metres and colour; `ref/world/sheets/` has pictures). Use it. Build in code only what the topic needs and the library lacks.
- The app's fixed settings: 1080x1920, 24 fps, its own lights, shadows and post effects. Make no renderer, canvas, scene or camera of your own.
- The kit (`ref/kit/kit.js`), given to your film as `kit`.

## 2. The picture is a function of time

`film/film.js` is a module that exports exactly these:

```js
export const DUR = 62.4;                          // seconds, at most 120
export const LINES = { n01: 0.4, n02: 4.1 };      // the second each voice line starts: every id of lines.json
export const EV = [{ t: 3.2, type: "pop" }];      // sound events; extra number fields are allowed
export const TEXTS = [{ id: "tap", text: "Tap", style: "label", t0: 4.0, t1: 7.0 }];  // labels only; may be []

export async function build(kit) { }   // makes the whole scene once, and places every text
export function update(t, kit) { }     // sets the whole scene for the moment t (seconds)
```

- Loading the file must make nothing: all scene work is inside `build`. `DUR`, `LINES`, `EV` and `TEXTS` are plain values: write the times as numbers.
- `await` every call that loads: `await kit.place(...)`, `await kit.add(...)`, `await kit.person(...)`, `await kit.borewell(...)`. Without it you hold a promise, not the thing. `update` is **never** async and loads nothing.
- **`update(t, kit)` gives the same picture whatever was drawn before it.** Frames are drawn by several pages in any order, and the app tests this. So: set every moving or hidden thing on every call; never add to a value from the last call; never store state in `update`; no clocks (`Date`, `performance.now`), timers, `requestAnimationFrame`, three's animation mixer or physics.
- Chance: `Math.random` in `build` is the same on every page. Draw your numbers there and keep them; do not draw new ones in `update`.
- Keep what `update` needs in a module-level object filled by `build`.
- You may split the code over several `.js` files beside `film.js` and import them (`./name.js`).

### The place

`const place = await kit.place(name, { light, around: [0, 0, 0], size: 1, cut: 0 })`, once, first in `build`. It brings the sky, the light, the weather (`"rain"` rains by itself) and the far background. Make no world, room or main lights of your own; a small light where something glows is fine.

- `name`: `street`, `home`, `village`, `beach`, `city`, `datacentre`, `underwater`, `space`. `light`: `sunny`, `rain`, `evening`, `night` for the first five; `bright`, `dim` for `datacentre`; `shallow`, `deep` for `underwater`; `space` for `space`. Leave it out for the place's first light.
- `place.point(name)` is where a named point of the place is (for labels and for what stands there). `place.set(t, { ... })` changes what the place lets you change, on every `update` that wants it: `datacentre`: `busy: 0.5` (0 to 1, how many lamps are lit), `door: 0` (0 shut to 1 open, one rack's door). `underwater`: `fish: 1`, `bubbles: 1` (0 to 1, how many), `signal: null` (`deep` only: metres a message has travelled along the cable). `space`: `face: "Chennai"`, `spin`, `routes`, `signal`, `satellites`, `clouds`; there `place.point("London")` is a city on the Earth, `null` on the far side. Read `ref/guides/places/datacentre.md`, `ref/guides/places/underwater.md` or `ref/guides/places/space.md` before using them. Points: `empty-bay` (stand `await kit.computer({ form: "server", at: place.point("empty-bay") })` here), `door-rack`, `cooling`, `door`.
- Metres; Z is up; the camera looks from negative y. In outdoor places the ground is z = 0 and its front edge is y = 0. A point is `[x, y, z]`.
- `cut: 8` shows 8 m of open ground below the front edge (not in `home`, `datacentre`, `underwater` or `space`). `kit.ground(layers, holes)` changes its layers (`[["soil", 0.9], ["sand", 2.0], ["rock", 2.0]]`, from the top; kinds `soil sand clay gravel rock wetrock`) and cuts rooms into it (`holes`: `[[x0, x1, z0, z1]]`, about 1.1 m deep) for a pipe, a drain, a borehole or a tunnel.
- `size` is how many of your units one metre takes, and `around` moves the place: use them to put a full-size room round a large model of a small thing.

Where things are (y runs away from the camera):

| Place | Where people stand | Where things drive or stand | Behind |
|---|---|---|---|
| `street` | footpath y 0.3 to 1.9 | road y 2.1 to 5.6 | wall at y 7.35, houses from y 9 |
| `village` | earth y 0.3 to 1.5 | mud road y 1.7 to 4.6; well at (2.2, 6.3) | house at y 7.3, pond and fields |
| `city` | footpath y 0.3 to 1.9 | road y 2.3 to 9.3 (z 0.02), crossing x 3 to 5.2 | bus stop at (-2.6, 11), shops y 13, flyover far |
| `beach` | dry sand where x is below 0, y 0.3 to 4 | sea to the right (x above 1), water level z -0.25; do not add water | huts and palms on the left |
| `home` | floor z -0.75, round the table | table top z 0 at (0, 0); sofa near (-2.4, 2) | living room left, kitchen right (counter top z 0.11), back wall y 2.6 |
| `datacentre` | floor z 0; the aisle x -1.2 to 1.2, y 0.3 to 9 | racks left and right of the aisle from y 1.5 to 9; the server bay at (1.75, 0.3) | cooling unit and door at the back wall, y 9.5 |
| `underwater` | the seabed z 0; float in the open water y 0.3 to 2, z 0.5 to 2.5 | rocks, coral and kelp from y 2.5; in `deep`, a cable along x at y 3; fish and bubbles | the water fades to blue; the surface is 8 m up |
| `space` | no ground: an astronaut floats in front, y -2 to 2, z 0 to 3 | the Earth (the `globe`, radius 4.5) at y 12, z 1.6, turned to the city it faces | stars all round; keep the camera at y -11 or farther to see the whole Earth |

### Two places

Use a second place only when the story goes there (home, then the data centre the message reaches). Make both in `build`: `const home = await kit.place("home")`, then `const dc = await kit.place("datacentre")`. Everything you add after a `kit.place` belongs to that place and is hidden while the other one shows, so each place needs its own person: `await kit.person("hero", ...)` after each. What you add before the first `kit.place` shows in both. In `update`, `kit.go(dc)` shows that place in this frame; without it the first place shows. The change is a plain cut, so cut on a new shot with its own `kit.look(...)`. At most two places; `kit.ground`, `kit.borewell` and `kit.waterHome` act on the last place made.

### The kit

- People: `p = await kit.person("hero", { outfit: "everyday", at: [x, y, z], turn: 0, scale: 1 })` in `build`; `p.set(t, {...})` on every `update` (section 10).
- Objects: `thing = await kit.add("auto", { at: [x, y, z], turn: 0, scale: 1, colour: "F2B21F" })` in `build`; `thing.set({ at, turn, rolled, show, open, reach })` in `update`.
- `const [at, rolled, turn] = kit.travel([[0.0, [x, y, z]], [6.0, [x2, y, z]]], t)` moves a vehicle along a path; pass the three to `thing.set`.
- A vehicle arrives and leaves from the side, along x. It never drives toward or away from the camera, and never appears from behind or through a building.
- A drill rig stands side-on over its hole (`turn: 90`, body to the right; `-90`, to the left) and backs in. In `build`: `stand = rig.over(holeX, 0.45, 90)`. In `update`: `const [at, gone] = kit.travel([[8.0, [stand[0] + 9, stand[1], 0]], [9.4, stand]], t)`, then `rig.set({ at, turn: 90, rolled: -gone, open, reach })`. Do not measure the model yourself.
- `w = kit.water(x0, x1, y0, y1, z, { waves: 0.1, deep: 1 })` and `w.set(t, { amount: 1, rise: 0 })`. `s = kit.smoke(at, { colour: "FFFFFF", size: 1 })` and `s.set(t, { amount: 1 })`. Make them in `build`.
- Water inside rock (a borehole, a well, groundwater): `c = kit.cracks(x0, x1, z0, z1, { gap: 0.4 })` on the cut face and `c.set(t, { amount: 1 })`; 0 is dry rock. Use it for water held in rock; do not draw loose drops, pellets or sticks for it, and never an underground river unless the facts say there is one.
- Shapes for your own parts: `kit.box(name, x0, x1, y0, y1, z0, z1, material, { group, bevel: 0.03 })`, `kit.ball(name, loc, scale, material, { group, sub: 3 })`, `kit.cyl(name, loc, r, h, material, { group, r2, seg: 48, rot: [0, 0, 0] })` (`rot` is in radians; the length runs along Z), `kit.tube(name, points, radius, material, { group })` with `kit.setPts(tube, points)` (same number of points), `kit.mesh(name, points, faces, material, { group, smooth })`, `kit.link(object, group)`. `group` is a list the object is added to.
- Each shape is a three.js object in the same metres: move it with `o.position.set(x, y, z)`, size it with `o.scale`, turn it with `o.rotation` (radians), hide it with `o.visible = false`. To move several as one: `const g = kit.link(new THREE.Group())`, then `g.add(o)` for each.
- Materials: `kit.mat(name, "RRGGBB", { rough: 0.5, metal: 0, alpha: 1, glow: 0 })` and `kit.flat(name, "RRGGBB")` (no light changes it).
- Helpers: `kit.clamp(x)`, `kit.ease(x)`, `kit.visible(objects, on)`.
- Camera: the kit owns it. Call `kit.look(position, target, blur)` on every `update`. It is 50 mm on the tall axis: at distance d the picture is 0.72*d high and 0.405*d wide. An adult is about 1.7 m, so a third of the height is d of about 7 m. `blur` 0 to 1 softens what lies behind the target: about 0.5 for a small object close to the camera.

### A borewell or narrow well

When the film shows a hole drilled or dug into the ground for water, use these ready parts. Do not draw your own hole, plug, well water, pipe, bucket rig, pump or drill chips: parts drawn by hand come out floating, boxy or not fitting.

`hole = await kit.borewell({ x: -0.7, deep: 6, width: 0.65, layers: [["soil", 0.9], ["clay", 1.3], ["rock", 5.0]] })` in `build`, after `await kit.place(...)` with `cut: 8`. It draws the ground and its hole, so do not call `kit.ground`. Keep `kit.cracks` left and right of the hole, not across it. In `update`:
- A part you do not call on an update is not there. Keep `width` from 0.4 to 0.9.
- A scoop in wet sand or a dug well at the same place: add `well: [wide, deep]` to `kit.borewell`, for example `well: [1.6, 2.5]`, and call `hole.well(depth, { water: null, mud: 0, lined: true })` while it is there: metres dug so far, how far below ground its water stands, mud at its bottom, `lined: false` for a bare scoop. Without the call the ground there is whole again.
- Water in the ground itself: `hole.groundwater(level)` while it is shown. Below `level` metres the sand and its stones turn darker and damp under a thin level line; give the well and the bore the same number as their `water`. Never lay a blue sheet, slab or colour over the ground: it looks like an underground lake. Never build well water from your own boxes.
- `top = hole.head({ show })`: the cap that closes the casing's mouth, and the point the pipe to the house starts from. Show it once the pump is down.
- Every water pipe above ground is `line = kit.pipeline([top, [x, y, z], ...], { radius: 0.05, colour: "2F7FC1" })` in `build` and `line.set(amount)` in `update` (0 to 1: how much is laid). It makes the elbows and joint collars. Never a `kit.tube` of your own for a water pipe. Go straight up, along and down (change one of x, y, z at a time), and end the last point on the thing it feeds (the tap's `at`, the tank's side).
- A person digging a well by hand stands inside it, never beside it: `p.set(t, { at: [px, hole.y, -dug], turn, moves: [[start, "dig"]], hold: shovel })` with the same `dug` as `hole.well`, in a well at least 1.6 wide, and `px` chosen so the shovel (0.85 m in front) stays inside it. `d = kit.digging({ at: [px, hole.y, 0], turn, heap: [x, hole.y, 0] })` in `build` (heap: on the ground clear of the well) and `d.set(t, { start, stop, depth: dug })` in `update` throws the earth up onto the heap. Use one `d` for the whole film: for a later turn give that turn's `start` and `stop`, and `before`: the seconds dug in the earlier turns, so the heap keeps its earth. Move him in and out of the well over half a second, never in one jump.
- `hole.set(depth, { water: null })` every time: metres drilled so far (a shallow start such as 1.2 makes later drilling visible), and how far below ground the water stands.
- `hole.bucket(down, { show })`: a pulley frame over the mouth with a bucket on its rope, `down` metres below ground. A person stands beside it; they do not need to hold the rope.
- `hole.chips(t, depth, { on })`: rock blown up while drilling. Use it with the drill rig (`rig.over(x, hole.y)`, `reach: depth / rigScale`).
- `hole.casing(length, { amount, show })`: the casing pipe lowered on a cable; `amount` 0 to 1.
- `hole.pump(depth, t, { running, flow: null, valve, hot: 0, show })`: a submersible pump hung on its riser pipe and cable. `depth` is how deep its bottom is; lower it by raising `depth` over time. `flow` is how far below ground the water in the riser reaches (null: empty). `valve: true` shows the one-way flap. `hot` 0 to 1 is a motor running dry.

### Ready cut-open pieces

When the topic is one of these, show it with the ready piece, never with your own drawing of it or of any of its parts.
- Home water (ground sump, pump, roof tank, kitchen tap, sink, drain): use `kit.waterHome`; read `ref/guides/pieces/water-home.md` first.
- A computer (desktop tower or a server in its rack: board, processor, memory, storage, fan, data moving): use `kit.computer`; read `ref/guides/pieces/computer.md` first.
- A petrol engine (piston, rod, crank, valves, spark plug, the four strokes; one or four cylinders): use `kit.engine`; read `ref/guides/pieces/engine.md` first.

## Before the owner sees it

Check every item on your stills and contact sheets; fix before you stop:
- A ready cut-open piece is used where one fits; none of its parts is drawn again.
- The first shot shows the simplest, smallest version, so that each later fix visibly changes it.
- The picture shows what the words say at that moment. When the words say water is gone, a tap is dry or something broke, that is what is seen: nothing on screen still shows it working.
- The person's mood fits the line: worried or shocked on a problem, happy only on a fix or the payoff.
- Nothing hangs or stands without something holding it, and nothing appears from the sky.
- A label shows only while the thing it names is in view.
- The whole of the part being named is inside the frame.
- No vehicle or large thing stands in front of a person: move the person aside before it arrives.
- An animal stays off roads where vehicles run and never walks through walls or people.
- Water, soil and rock are not shown as beads, balls or marbles.
- No stretch longer than about 6 seconds shows only pipe or machine.

## 3. One timeline drives everything

Take every time from the real voice (`input/durations.json`, `input/words.json`) and write it in `film/TIMING.md`. `DUR`, `LINES`, `TEXTS`, `EV`, the shots in `update` and `mix.py` all use those times.

## 4. Voice

The studio voices `film/lines.json` with `voice_lines()`. `LINES` is required: it says when each line starts, for every id in lines.json. The app makes the captions and the subtitle file from it. In `mix.py`, put each line's audio at `events.json` `lines[id]`.

## 5. Music

Write an original score from the cue map in `mix.py` with numpy and `core.audio.pluck`. There are no sample libraries. Measure the low end after mixing: bass built from sine waves gets heavy quickly.

## 6. Sound effects and mix

`core.audio.sfx` makes effects (click, whoosh, thump, ding, pop, noise beds) with filters, envelopes and `add(buffer, sound, at, gain, pan)`. Drive them from the events in `events.json` (your `EV`), so each sound sits on its frame. The app sets the loudness to about -14 LUFS.

## 7. Captions and labels

**Never draw words yourself:** no canvas text, no HTML elements, no pictures of letters. The app draws every text, in English or Tamil.

- **Captions are the app's.** From `LINES` and the voice it shows one to three words at a time in a dark box near the top (y = 0.60). Do not write captions, and never write `film/cues.json` or `film/words3d.json`.
- `TEXTS` is for labels only: a unique `id` (a-z, 0-9, - and _; not `w-` and a number), `text` (at most 120 characters, `\n` breaks a line), `style` `"label"`, and `t0`, `t1`. At most 80 items.
- In `build`, place each one exactly once: `card = kit.label("id", x, y, { point: [X, Y, Z] })`. x and y run from -1 to 1 across and up the screen. Keep y below 0.45 so it is clear of the captions. With `point`, the kit draws a line to that spot; for something that moves, call `card.pointAt([X, Y, Z])` in `update`. `kit.caption("id", { y: 0.8 })` shows one large centred text, only if the film truly needs it, above the word captions.
- The kit shows and hides them from `t0` and `t1`. Do not hide them yourself.
- Reading time: each label stays at least 1.5 s plus its characters divided by 15. `readcheck` tests it.
- Tamil lines are wider than English ones: use shorter labels, and look at them.

## 8. Review loop

1. Contact sheets over the whole film, then fix everything seen in one go.
2. A few strips at 0.2 s for the key actions.
3. `events`, `readcheck` and `sound_check` together.
4. The app then draws the whole film. Before that it compares a few frames drawn in two orders.

## 9. Making 3D that reads, and draws in time

- Move the camera with purpose; a still camera for many seconds looks like a slide.
- Fill the tall frame: the subject large, in the middle band; captions above, never over a face or the subject.
- Never leave seconds where nothing happens. Show a thing when the narration names it, not later.
- When a cover closes, hide the inside parts, so nothing shows through it.
- Every part on screen is named by the narration or a label, or explained by what it does. Otherwise remove it.
- A close view keeps whole parts and people in frame.
- Look for parts or feet that float, sink or pass through each other, and for flickering faces in the same place.
- Speed: every frame is drawn once. A place takes about a third of a second a frame and a 60 s film has 1440 frames. A film predicted to take over 40 minutes is stopped. Make everything in `build`, never new shapes or materials in `update`; reuse a geometry and a material for repeated parts (`new THREE.Mesh(first.geometry, first.material)`), keep counts low where no one looks, and avoid very many see-through layers.

## 10. People and objects

**People:** `hero` (outfits `everyday`, `work`, `rain`, `diver`, `astronaut`), `grandmother`, `worker`, `shopkeeper`, `child`, `farmer`. The others have one outfit. Use `rain` for the hero in rain, `diver` under the sea, `astronaut` in space.

`p.set(t, { at, turn, path, moves, mood: "happy", look, show: true, hold: null })`, on every `update`:
- `moves: [[0.0, "stand"], [3.2, "point"], [6.0, "shock"]]`: the whole film's list; each starts at its second. Moves: `stand`, `walk`, `run`, `wave`, `point`, `think`, `shock`, `happy`, `carry`, `dig`, `hammer`, `pump`, `sit`, `climb`, `slip`, `swim`, `float` (`swim` and `float` are for the sea: on a path they keep their own legs).
- `path: [[0.0, [x, y, z]], [4.0, [x2, y, z]]]`: walks or runs between the places, facing the way; his arms follow `moves`.
- `mood`: `happy`, `worried`, `shocked`, `angry`, `tired`.
- `look: [X, Y, Z]` turns the head and eyes to a point. `turn` is in degrees; 0 faces the camera.
- `hold: thing`: puts it in his hands. Call `thing.set()` on that update, then give it to the person. Only objects marked `held` in the catalogue.
- Digging is never mimed over flat ground or over an open hole (for a well, see the borewell section). On ground, the person holds the `shovel` (`hold: shovel`) and plays `dig`, and `d = kit.digging({ at, turn, scale })` (made in `build` with the person's own place, turn and size) opens the pit, grows the heap and throws the earth: `d.set(t, { start, stop })` with the seconds the move starts and stops. The pit is 0.85 m in front of the person; keep that spot clear.
- A hand pump is the library's `hand-pump`, never your own shapes. The person stands 1.31 m from it on the handle side, with the pump's own `turn`: for `turn: -90` at (x, y), the person is at (x + 1.31, y) with `turn: -90`. They play `pump` and hold it: `pump.set()` then `p.set(t, { moves: [[start, "pump"]], hold: pump })`; the handle follows their hands. Water: `w = kit.pour(pump.spout(), { floor: 0.42, forward: [-1, 0] })` in `build` (floor: the height it lands, a pot's mouth or the ground; forward: from the pump out through the spout), then `w.set(t, { amount: kit.clamp(1.2 - kit.stroke(t - 0.3, start)) })`, so it gushes with each down stroke. Use an adult, or give pump and person the same `scale`.
- A cut-open engine always stands on the library's `workshop` (a mechanic's corner) at `shop.stand()`, never bare on a road: ref/guides/pieces/engine.md.
- `sit`: put the `chair` 0.19 m (a `sofa` 0.16 m) behind the person. `climb`: stand 0.40 m before the `ladder`.

**Objects** (`kit.add` names):
- vehicles: `auto`, `car`, `bus`, `lorry`, `drill-lorry`, `motorbike`, `bicycle`, `boat`.
- plants: `neem`, `bush`, `coconut`, `banana`, `grass-patch`, `crop-row`, `palm-small`.
- buildings: `house-a`, `house-b`, `house-c`, `house-village`, `shop`, `apartment`, `hut`, `wall`, `light-pole`, `bus-stop`, `traffic-light`, `tower`.
- things: `bucket`, `pot`, `hand-pump`, `tap`, `pipe`, `pipe-bend`, `water-tank`, `ladder`, `shovel`, `hammer`, `barrel`, `cone`, `sign-board`, `table`, `chair`, `sofa`, `shelf`, `bed`, `stove`, `fridge`, `ceiling-fan`, `lamp`, `window-frame`, `well`, `rock`.

- Wheels turn with `rolled` (metres). `open` (0 to 1): `house-a` and `house-c` swing the front open to show empty rooms (the catalogue's `rooms`: furnish them); `drill-lorry` raises its mast. `reach` (metres below ground, mast up first): `drill-lorry`.
- `ceiling-fan` hangs from its z and spins with `turn` (about `t * 300`).

### Animals

Ready made: never shape an animal yourself; use these. `a = await kit.animal(name, { coat, at, turn, scale })` in `build`, after `kit.place`.
- Animals: `cow` (coats `white-brown`, `white-black`, `brown`), `dog` (coats `brown`, `black`, `white-brown`), `goat` (coats `white`, `black`, `brown-white`), `buffalo` (coats `black`, `dark-grey`). No coat: the first.
- Where: `street`, `village`, `beach`, `city`; in `home` only the `dog`. Any other place is refused.
- `a.set(t, { at, turn, path, moves, mood: "calm", look, show: true })`, on every `update`, as a person: `path` walks it between places (feet keep to the ground at any speed), `moves: [[0.0, "stand"]]` the whole film's list, `look: [X, Y, Z]` turns its head.
- Moves: `stand`, `walk`, `run`, `eat`, `rest`. Faster than its `runFrom` (catalogue) on a path, it runs; walk and run blend as the pace changes. Give each stretch the animal's own `pace` from the catalogue (walk about 0.3-0.4 m a second, run about 2-2.4 m a second): far from it the legs look too slow or too fast. Getting up from `rest` takes about a second: give `stand`, then start its path at least 0.9 s later (sooner is a film error). `eat` lowers the head to food on the ground or a low heap (a cow's mouth reaches about 0.35 m, a dog's the ground) and chews. `rest` goes down once and stays: the dog sits, the others lie; a later move gets it up.
- Moods: `calm` (ears relaxed, tail hangs), `happy` (ears up, tail wags), `alarmed` (head up, ears forward, eyes wide).
- No milking, patting, riding or rope.

### Slightly real, in every film

Whatever the topic, keep the library's rounded world but make what you build in code slightly real, never toy blocks. Apply it to every part, prop and effect you draw yourself (a library object stays as it is).
- Make it slightly real, still the library's rounded world: real proportions and parts (a compressor is a dark dome with a motor stub, cooling fins and copper tubes; coils are a run of bent copper or black tube; a door seal is a soft grey lip; shelves are glass or wire), never toy blocks.
- Real materials from `kit.mat`: painted steel `{ rough: 0.35, metal: 0.4 }`, bare metal and copper `{ rough: 0.25, metal: 0.8 }`, rubber `{ rough: 0.9 }`, plastic `{ rough: 0.5 }`, glass shelves and bottles with `alpha` about 0.35, frost a pale rough layer that grows. Never one flat colour on a whole part: use two or three materials on it (body, trim, fixings).
- Small real details: screws, mounting feet, wire and label plates on the parts; a light inside the fridge; shadows and a floor that reflects a little. Hot pipes warm to red and cold ones to blue with a little `glow`; gas, vapour and heat are drifting translucent puffs, not plain dots. Keep counts low and reuse geometry (the speed rule).
- Not toy: (1) Copper tube for hot and cold pipes (`{ rough: 0.25, metal: 0.8 }`, copper `B87333`, a dark `2A2D31` for the return line); show heat with a short warm or cool `glow` band moving along the pipe, never a rainbow gradient along the whole coil. (2) Puffs are `kit.ball(..., { sub: 3 })` or smoother (never faceted), small, soft (`alpha` 0.2 to 0.3), at most about 12 on screen, drifting off the pipe, never covering the part being named. (3) Body in white or light grey painted steel `{ rough: 0.35, metal: 0.3 }` with a dark rubber seal, never one bright colour: the cartoon colours stay for the backdrop. (4) Cloth, towels and soft things are draped with folds (a `kit.mesh` or a tube bundle with a wavy edge), not a flat blob. (5) Show the compressor in at least one sample frame, large, with its fins, motor stub and copper tubes.
- A little more real (about 5% further): every colour you build is a touch less saturated and slightly varied between neighbouring parts; surfaces are never perfectly smooth (`rough` 0.3 to 0.9, never 0.1 or below except water and glass); edges get a small bevel; objects show a little wear (a scuff, a rim, a worn edge, a darker seam); one soft contact shadow under everything that stands on a surface; real sizes (a bottle is 25 cm, a tomato 7 cm); and one thing in each shot slightly out of line (a tilted label, a half-open lid) so it does not look placed by a ruler.
- Detailed version: every shot shows at least 5 small details you can see on a phone (each at least 1.5% of the frame height), built from real shapes: a welded seam round a dome, a bolt head on each flange, a label plate with ruled lines, a cable with a clip, hose clamps and a foam sleeve on pipes, frost on a cold pipe, water beads on cold glass, a rubber seal with ribs, hinges, shelf rails, vent slots, a drip tray. Clay shows a throwing ring and a chip on the rim, with a darker wet band at its base; cloth sags between its points, with a hem and a drip bead; pipe colour changes in many short segments or a smooth blend, never a few big steps. Details sit where a maker would put them, and each part keeps its function visible.
- Reality +20%: (1) Water drops cling to a surface (a pot, a pipe, glass) or fall in a line; never hang in the air. (2) A cord or rope is a smooth tube with a gentle twist, never spiky segments; wires bend in curves, are held by clips, and run into something. (3) Round bodies are lathed with a profile that has a throwing ring, a lip and a slightly uneven wall; cloth has many soft folds with a rounded fall, not flat facets. (4) A colour change along a pipe is a smooth blend in short segments. (5) Food and props have organic shapes: slightly uneven fruit, an egg with a slight taper, a bottle with a shoulder, a neck ring and a printed label with ruled lines. (6) Lighting: one warm key light, one cool fill, a soft shadow under each object and a faint bounce of colour from nearby surfaces. (7) Keep every shot's picture simple to read: 8 to 12 details, none competing with the part being named.
- Real counts, never a token few: a coil has as many turns as the real thing. A fridge's inside evaporator is a serpentine of 8 to 12 stacked runs, evenly spaced, on aluminium fins or a plate; its back condenser is 12 to 16 turns of tube with thin cross wires, a drier and a thin capillary tube. A radiator, a heat exchanger, a motor winding, a cable bundle, a pipe bank and a fin stack are all drawn with their real number of turns, fins or strands. Build them with one reused tube shape and a loop (the speed rule), and show the whole set, not two or three.
- Connected, never loose: a circuit is one unbroken path. Every tube end meets a fitting, a part's inlet or outlet, or goes through a wall with a collar; no pipe ends in mid-air. A fridge's loop is: compressor outlet, to the top of the condenser, down its turns, to the drier, through the thin capillary, to the evaporator inlet, up and down its turns, then the suction line back to the compressor's inlet. Draw each tube between its two points with `kit.tube`, with the end points of one tube equal to the start of the next, and check the whole path in one still before you stop. Flow arrows are thin flat chevrons lying on the tube and following its bends, never cones.
- Smooth soft things and richer props: cloth uses a smooth surface (`sub` 3 or more) with a few long folds, not many small facets; a tiffin box shows 3 stacked tiers with rims, a clip on each side, a carrying handle and a lid with a knob, in steel with a dull and a bright band.
- Last toy details: (1) Heat and cold on a pipe is a thin tinted tube just wider than the pipe, with round ends and `alpha` about 0.5, or a colour change of the pipe's own material, never a square glassy sleeve. (2) Wet cloth is a muted, slightly darker blue-grey cotton `{ rough: 0.95 }`, darker where wet; the clay pot is terracotta with a rough surface, a visible rim lip and a slightly uneven body. (3) Food and bottles are recognisable: a milk bottle or jug with a cap and label, an egg tray, a tomato or apple with a stalk, a steel tiffin box; never plain balls, bricks and tins in bright primary colours. (4) The back panel is a ribbed or perforated grey steel plate with a seam and screws, or a frosted evaporator plate; never a flat cream rectangle.

### A film about a thing

When the topic is a thing or machine (fridge, clock, pump), the thing and its parts are the picture. No hero or other people unless one shot needs scale; a plain `place` and nothing else round it.
- The thing fills at least two thirds of the frame height in every shot. Open it out or cut it open so the real inner parts show; a library `fridge` or other object is only the outside.
- Build each part as itself, from several shapes (a compressor is a dome with a motor, pipes and mounts; coils are a run of bent tube; a seal is a thin lip): never a plain box with a name.
- Give each part its own colour from `kit.mat`, so neighbours never merge. Label each part with a short `TEXTS` label as the narration names it, and show what moves or flows (a heat colour on the pipe, moving dots or arrows along it).
- Show the parts one at a time in the order of the chain, then pull back to the whole thing working. Use `kit.look` close-ups on a part while it is explained.
- The "at most 2" below does not apply to the thing itself: build all its parts.

### A thing we do not have

Only when the story needs it and `ref/world/catalog.json` has nothing close, and only for a machine or a tool. Never an animal, a person or a whole place this way. At most 2 in a film. Objects of group `mine` in the catalogue are the owner's own: `kit.add` them like any other.

Build it in your film from the kit's shapes, in `build`: put its parts in one `kit.link(new THREE.Group())`, standing on z = 0, facing -Y, in metres, and move the group in `update`.

- Colours from `kit.mat` only: no glow, nothing see-through, no pictures or patterns (a film about a thing may use glow and see-through as the section above says).
- Solid, rounded, chunky and colourful, like the library.
- Look at it beside a person in a still before you use it in the film. Fix what is wrong once.

## 11. Assets, credits and fonts

Everything comes from the app's library or is made in code, so `film/CREDITS` lists only what you used that is not yours. Fonts belong to the app.
