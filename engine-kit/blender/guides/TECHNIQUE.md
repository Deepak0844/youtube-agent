# Technique: how a 3D film is built

The directing guide (DIRECTOR.md) was written for films drawn as web pages. For this film, this guide replaces everything it says about pages, three.js, Chrome and its render commands. Its section numbers below match the ones DIRECTOR.md points at.

## 1. What you have

- Blender 5.x, EEVEE, with `bpy`, `bmesh`, `mathutils` and Python's standard library. No add-ons, no downloads, no network, no other programs.
- The app's world: five places, people with movements and faces, and a library of vehicles, trees, buildings and things (`ref/world/catalog.json` has every name, size in metres and colour; `ref/world/sheets/` has pictures). Use it. Build in code only what the topic needs and the library lacks.
- The app's fixed settings: 1080x1920, 24 fps, EEVEE, 16 samples, view transform Standard. The app sets them again before every frame; do not fight them.
- The kit (`ref/kit/kit.py`), given to your film as `kit`.

## 2. The picture is a function of time

`film/film.py` defines exactly these:

```python
DUR = 62.4                          # seconds, at most 120
LINES = {"n01": 0.4, "n02": 4.1}    # the second each voice line starts: every id of lines.json
EV = [{"t": 3.2, "type": "pop"}]    # sound events; extra number fields are allowed
TEXTS = [{"id": "tap", "text": "Tap", "style": "label", "t0": 4.0, "t1": 7.0}]   # labels only; may be []

def build(kit):      # makes the whole scene once, and places every text
    ...

def update(t, kit):  # sets the whole scene for the moment t (seconds)
    ...
```

- Loading the file must make nothing: all scene work is inside `build`. `DUR`, `LINES`, `EV` and `TEXTS` are worked out when the file loads; they may read `voice/dur.json` beside the file.
- **`update(t, kit)` gives the same picture whatever was drawn before it.** Frames are drawn in separate batches and any order, and the app tests this. So: set every moving or hidden thing on every call; never add to a value from the last call; never store state in `update`; no physics, particle or cloth bakes; random numbers only seeded (`random.Random(7)`) and drawn in `build`.
- Keep what `update` needs in a module-level dictionary filled by `build`.
- You may split the code over several `.py` files beside `film.py`.
- Not available: Sculpt Mode (it crashes without a window), motion tracking, the video sequencer, compositor effects.

### The place

`place = kit.place(name, light=None, around=(0,0,0), size=1.0, cut=0.0)`, once, in `build`. It brings the sky, the light, the weather (`"rain"` rains by itself) and the far background. Make no world, room or main lights of your own; a small light where something glows is fine.

- `name`: `street`, `home`, `village`, `beach`, `city`, `datacentre`, `underwater`, `space`. `light`: `sunny`, `rain`, `evening`, `night` for the first five; `bright`, `dim` for `datacentre`; `shallow`, `deep` for `underwater`; `space` for `space`. Leave it out for the place's first light.
- `place.point(name)` is where a named point of the place is (for labels and for what stands there). `place.set(t, ...)` changes what the place lets you change, on every `update` that wants it: `datacentre`: `busy=0.5` (0 to 1, how many lamps are lit), `door=0.0` (0 shut to 1 open, one rack's door). `underwater`: `fish=1.0`, `bubbles=1.0` (0 to 1, how many), `signal=None` (`deep` only: metres a message has travelled along the cable). `space`: `face="Chennai"`, `spin`, `routes`, `signal`, `satellites`, `clouds`; there `place.point("London")` is a city on the Earth, `None` on the far side. Read `ref/guides/places/datacentre.md`, `ref/guides/places/underwater.md` or `ref/guides/places/space.md` before using them. Points: `empty-bay` (stand `kit.computer("server", at=place.point("empty-bay"))` here), `door-rack`, `cooling`, `door`.
- Metres; Z is up; the camera looks from negative y. In outdoor places the ground is z = 0 and its front edge is y = 0.
- `cut=8` shows 8 m of open ground below the front edge (not in `home`, `datacentre`, `underwater` or `space`). `kit.ground(layers, holes)` changes its layers (`[("soil", 0.9), ("sand", 2.0), ("rock", 2.0)]`, from the top; kinds `soil sand clay gravel rock wetrock`) and cuts rooms into it (`holes=[(x0, x1, z0, z1)]`, about 1.1 m deep) for a pipe, a drain, a borehole or a tunnel.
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

Use a second place only when the story goes there (home, then the data centre the message reaches). Make both in `build`: `home = kit.place("home")`, then `dc = kit.place("datacentre")`. Everything you add after a `kit.place` belongs to that place and is hidden while the other one shows, so each place needs its own person: `kit.person("hero", ...)` after each. What you add before the first `kit.place` shows in both. In `update`, `kit.go(dc)` shows that place in this frame; without it the first place shows. The change is a plain cut, so cut on a new shot with its own `kit.look(...)`. At most two places; `kit.ground`, `kit.borewell` and `kit.water_home` act on the last place made.

### The kit

- People: `p = kit.person("hero", outfit="everyday", at=(x, y, z), turn=0, scale=1.0)` in `build`; `p.set(t, ...)` on every `update` (section 10).
- Objects: `thing = kit.add("auto", at=(x, y, z), turn=0, scale=1.0, colour="F2B21F")` in `build`; `thing.set(at=..., turn=..., rolled=..., show=..., open=..., reach=...)` in `update`.
- `at, rolled, turn = kit.travel([(0.0, (x, y, z)), (6.0, (x2, y, z))], t)` moves a vehicle along a path; pass the three to `thing.set`.
- A vehicle arrives and leaves from the side, along x. It never drives toward or away from the camera, and never appears from behind or through a building.
- A drill rig stands side-on over its hole (`turn=90`, body to the right; `-90`, to the left) and backs in. In `build`: `stand = rig.over(hole_x, 0.45, turn=90)`. In `update`: `at, gone, _ = kit.travel([(8.0, (stand[0] + 9, stand[1], 0)), (9.4, stand)], t)`, then `rig.set(at=at, turn=90, rolled=-gone, open=..., reach=...)`. Do not measure the model yourself.
- `w = kit.water(x0, x1, y0, y1, z, waves=0.1, deep=1.0)` and `w.set(t, amount=1.0, rise=0.0)`. `s = kit.smoke(at, colour="FFFFFF", size=1.0)` and `s.set(t, amount=1.0)`. Make them in `build`.
- Water inside rock (a borehole, a well, groundwater): `c = kit.cracks(x0, x1, z0, z1, gap=0.4)` on the cut face and `c.set(t, amount=1.0)`; 0 is dry rock. Use it for water held in rock; do not draw loose drops, pellets or sticks for it, and never an underground river unless the facts say there is one.
- Shapes for your own parts: `kit.box(name, x0,x1, y0,y1, z0,z1, material, group=None, bevel=0.03)`, `kit.ball(name, loc, scale, material, group=None, sub=3)`, `kit.cyl(name, loc, r, h, material, group=None, r2=None, seg=48, rot=(0,0,0))`, `kit.tube(name, points, radius, material, group=None)` with `kit.set_pts(tube, points)` (same number of points), `kit.from_bm(name, bm, material, group=None, smooth=False)`, `kit.link(object, group=None)`. `group` is a list the object is added to.
- Materials: `kit.mat(name, "RRGGBB", rough=0.5, metal=0.0, alpha=1.0, glow=0.0)` and `kit.flat(name, "RRGGBB")` (no light changes it). `kit.lin("RRGGBB")` gives the linear colour for a node socket.
- Helpers: `kit.clamp(x)`, `kit.ease(x)`, `kit.visible(objects, on)`.
- Camera: the kit owns it. Call `kit.look(position, target, blur=0.0)` on every `update`. It is 50 mm on the tall axis: at distance d the picture is 0.72*d high and 0.405*d wide. An adult is about 1.7 m, so a third of the height is d of about 7 m. `blur` 0 to 1 softens what lies behind the target: about 0.5 for a small object close to the camera.

### A borewell or narrow well

When the film shows a hole drilled or dug into the ground for water, use these ready parts. Do not draw your own hole, plug, well water, pipe, bucket rig, pump or drill chips: parts drawn by hand come out floating, boxy or not fitting.

`hole = kit.borewell(x=-0.7, deep=6.0, width=0.65, layers=[("soil", 0.9), ("clay", 1.3), ("rock", 5.0)])` in `build`, after `kit.place(..., cut=8)`. It draws the ground and its hole, so do not call `kit.ground`. Keep `kit.cracks` left and right of the hole, not across it. In `update`:
- A part you do not call on an update is not there. Keep `width` from 0.4 to 0.9.
- A scoop in wet sand or a dug well at the same place: add `well=(wide, deep)` to `kit.borewell`, for example `well=(1.6, 2.5)`, and call `hole.well(depth, water=None, mud=0, lined=True)` while it is there: metres dug so far, how far below ground its water stands, mud at its bottom, `lined=False` for a bare scoop. Without the call the ground there is whole again.
- Water in the ground itself: `hole.groundwater(level)` while it is shown. Below `level` metres the sand and its stones turn darker and damp under a thin level line; give the well and the bore the same number as their `water`. Never lay a blue sheet, slab or colour over the ground: it looks like an underground lake. Never build well water from your own boxes.
- `hole.set(depth, water=None)` every time: metres drilled so far (a shallow start such as 1.2 makes later drilling visible), and how far below ground the water stands.
- `hole.bucket(down, show=)`: a pulley frame over the mouth with a bucket on its rope, `down` metres below ground. A person stands beside it; they do not need to hold the rope.
- `hole.chips(t, depth, on=)`: rock blown up while drilling. Use it with the drill rig (`rig.over(x, hole.y)`, `reach=depth / rig_scale`).
- `hole.casing(length, amount, show=)`: the casing pipe lowered on a cable; `amount` 0 to 1.
- `hole.pump(depth, t, running=, flow=None, valve=, hot=0, show=)`: a submersible pump hung on its riser pipe and cable. `depth` is how deep its bottom is; lower it by raising `depth` over time. `flow` is how far below ground the water in the riser reaches (None: empty). `valve=True` shows the one-way flap. `hot` 0 to 1 is a motor running dry.

### Ready cut-open pieces

When the topic is one of these, show it with the ready piece, never with your own drawing of it or of any of its parts.
- Home water (ground sump, pump, roof tank, kitchen tap, sink, drain): use `kit.water_home`; read `ref/guides/pieces/water-home.md` first.
- A computer (desktop tower or a server in its rack: board, processor, memory, storage, fan, data moving): use `kit.computer`; read `ref/guides/pieces/computer.md` first.
- A petrol engine (piston, rod, crank, valves, spark plug, the four strokes; one or four cylinders): use `kit.engine`; read `ref/guides/pieces/engine.md` first.

## Before the owner sees it

Check every item on your stills and contact sheets; fix before you stop:
- A ready cut-open piece is used where one fits; none of its parts is drawn again.
- The film opens on 1 to 2 seconds of the subject in action, close up and already moving at 0 seconds. The shot after it shows the simplest, smallest version, so that each later fix visibly changes it.
- The picture shows what the words say at that moment. When the words say water is gone, a tap is dry or something broke, that is what is seen: nothing on screen still shows it working.
- The person's mood fits the line: worried or shocked on a problem, happy only on a fix or the payoff.
- Nothing hangs or stands without something holding it, and nothing appears from the sky.
- A label shows only while the thing it names is in view.
- The whole of the part being named is inside the frame.
- No vehicle or large thing stands in front of a person: move the person aside before it arrives.
- An animal stays off roads where vehicles run and never walks through walls or people.
- Water, soil and rock are not shown as beads, balls or marbles.
- No stretch longer than about 6 seconds shows only pipe or machine.
- A part moves only while something on screen drives it: hands, a motor, a pulled rope, a falling weight. When that stops, the part stops.
- A hand that works a handle, lever, wheel or rope stays on it in every frame (`grab`, section 10).
- A handle or lever keeps its length and turns about one pivot you can see.
- A drum or pulley turns only while its rope moves, and the other way when the rope goes back.
- No part of a machine passes through another part or between the bars of its frame. A broken, falling or loose thing never passes through a person.
- A beam or lattice arm ends closed: its rails meet at the tip.

## 3. One timeline drives everything

Take every time from the real voice (`input/durations.json`, `input/words.json`) and write it in `film/TIMING.md`. `DUR`, `LINES`, `TEXTS`, `EV`, the shots in `update` and `mix.py` all use those times.

## 4. Voice

The studio voices `film/lines.json` with `voice_lines()`. `LINES` is required: it says when each line starts, for every id in lines.json. The app makes the captions and the subtitle file from it. In `mix.py`, put each line's audio at `events.json` `lines[id]`.

## 5. Music

Write an original score from the cue map in `mix.py` with numpy and `core.audio.pluck`. There are no sample libraries. Measure the low end after mixing: bass built from sine waves gets heavy quickly.

## 6. Sound effects and mix

`core.audio.sfx` makes effects (click, whoosh, thump, ding, pop, noise beds) with filters, envelopes and `add(buffer, sound, at, gain, pan)`. Drive them from the events in `events.json` (your `EV`), so each sound sits on its frame. The app sets the loudness to about -14 LUFS.

## 7. Captions and labels

**No Blender text:** never make a font or text object; the film is refused. The app draws every text as a picture, in English or Tamil.

- **Captions are the app's.** From `LINES` and the voice it shows one to three words at a time in a dark box near the top (y = 0.60). Do not write captions, and never write `film/cues.json` or `film/words3d.json`.
- `TEXTS` is for labels only: a unique `id` (a-z, 0-9, - and _; not `w-` and a number), `text` (at most 120 characters, `\n` breaks a line), `style` `"label"`, and `t0`, `t1`. At most 80 items.
- In `build`, place each one exactly once: `card = kit.label("id", x, y, point=(X, Y, Z))`. x and y run from -1 to 1 across and up the screen. Keep y below 0.45 so it is clear of the captions. With `point`, the kit draws a line to that spot; for something that moves, call `card.point_at((X, Y, Z))` in `update`. `kit.caption("id", y=0.8)` shows one large centred text, only if the film truly needs it, above the word captions.
- The kit shows and hides them from `t0` and `t1`. Do not hide them yourself.
- Reading time: each label stays at least 1.5 s plus its characters divided by 15. `readcheck` tests it.
- Tamil lines are wider than English ones: use shorter labels, and look at them.

## 8. Review loop

1. Contact sheets over the whole film, then fix everything seen in one go.
2. Wherever a person works a part, or a machine part turns: a contact sheet of about 2 s at step 0.15 (at most 3 such sheets). In every one of its frames the hands are on the part, nothing moves by itself and nothing passes through.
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
- Speed: every frame is drawn once. A place takes about 1 to 2 s a frame and a 60 s film has 1440 frames. A film predicted to take over 3 hours is stopped. Reuse mesh data for repeated parts, keep counts low where no one looks, avoid fog volumes and very many transparent layers.

## 10. People and objects

**People:** `hero` (outfits `everyday`, `work`, `rain`, `diver`, `astronaut`), `grandmother`, `worker`, `shopkeeper`, `child`, `farmer`. The others have one outfit. Use `rain` for the hero in rain, `diver` under the sea, `astronaut` in space.

`p.set(t, at=None, turn=None, path=None, moves=None, mood="happy", look=None, show=True, hold=None)`, on every `update`:
- `moves=[(0.0, "stand"), (3.2, "point"), (6.0, "shock")]`: the whole film's list; each starts at its second. Moves: `stand`, `walk`, `run`, `wave`, `point`, `think`, `shock`, `happy`, `carry`, `dig`, `hammer`, `pump`, `sit`, `climb`, `slip`, `swim`, `float` (`swim` and `float` are for the sea: on a path they keep their own legs).
- `path=[(0.0, (x, y, z)), (4.0, (x2, y, z))]`: walks or runs between the places, facing the way; his arms follow `moves`.
- `mood`: `happy`, `worried`, `shocked`, `angry`, `tired`.
- `look=(X, Y, Z)` turns the head and eyes to a point. `turn` is in degrees; 0 faces the camera.
- `hold=thing`: puts it in his hands. Set the thing first (`thing.set()`), then the person. Only objects marked `held` in the catalogue.
- `grab=(left_point, right_point)`: puts his palms on two points of a part you draw yourself (a lever, handle, wheel or rope); either may be `None`. Left is his own left: at `turn=0` it is toward +x. Work the points out from the same `t` as the part, so they move together. `grab_amount` 0 to 1 eases the hands on and off. Stand him near enough: from the shoulder an adult reaches about 0.55 m, a child 0.38 m; farther, the arm only points. Not together with `hold`.
- Digging is never mimed over flat ground. The person holds the `shovel` (`hold=shovel`) and plays `dig`, and `d = kit.digging(at=..., turn=..., scale=...)` (made in `build` with the person's own place, turn and size) opens the pit, grows the heap and throws the earth: `d.set(t, start=..., stop=...)` with the seconds the move starts and stops. The pit is 0.85 m in front of the person; keep that spot clear.
- A hand pump is the library's `hand-pump`, never your own shapes. The person stands 1.31 m from it on the handle side, with the pump's own `turn`: for `turn=-90` at (x, y), the person is at (x + 1.31, y) with `turn=-90`. They play `pump` and hold it: `pump.set()` then `p.set(t, moves=[(start, "pump")], hold=pump)`; the handle follows their hands. Water: `w = kit.pour(pump.spout(), floor=0.42, forward=(-1, 0))` in `build` (floor: the height it lands, a pot's mouth or the ground; forward: from the pump out through the spout), then `w.set(t, amount=kit.clamp(1.2 - kit.stroke(t - 0.3, start)))`, so it gushes with each down stroke. Use an adult, or give pump and person the same `scale`.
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

Ready made: never shape an animal yourself; use these. `a = kit.animal(name, coat=None, at=(0, 0, 0), turn=0.0, scale=1.0)` in `build`, after `kit.place`.
- Animals: `cow` (coats `white-brown`, `white-black`, `brown`), `dog` (coats `brown`, `black`, `white-brown`), `goat` (coats `white`, `black`, `brown-white`), `buffalo` (coats `black`, `dark-grey`). No coat: the first.
- Where: `street`, `village`, `beach`, `city`; in `home` only the `dog`. Any other place is refused.
- `a.set(t, at=None, turn=None, path=None, moves=None, mood="calm", look=None, show=True)`, on every `update`, as a person: `path` walks it between places (feet keep to the ground at any speed), `moves=[(0.0, "stand")]` the whole film's list, `look=(X, Y, Z)` turns its head.
- Moves: `stand`, `walk`, `run`, `eat`, `rest`. Faster than its `runFrom` (catalogue) on a path, it runs; walk and run blend as the pace changes. Give each stretch the animal's own `pace` from the catalogue (walk about 0.3-0.4 m a second, run about 2-2.4 m a second): far from it the legs look too slow or too fast. Getting up from `rest` takes about a second: give `stand`, then start its path at least 0.9 s later (sooner is a film error). `eat` lowers the head to food on the ground or a low heap (a cow's mouth reaches about 0.35 m, a dog's the ground) and chews. `rest` goes down once and stays: the dog sits, the others lie; a later move gets it up.
- Moods: `calm` (ears relaxed, tail hangs), `happy` (ears up, tail wags), `alarmed` (head up, ears forward, eyes wide).
- No milking, patting, riding or rope.

### A thing we do not have

Only when the story needs it and `ref/world/catalog.json` has nothing close, and only for a machine or a tool. Never an animal, a person or a whole place this way. At most 2 in a film. Objects of group `mine` in the catalogue are the owner's own: `kit.add` them like any other.

Write `film/obj_<name>.py` (small letters, numbers, hyphens). It stands on z = 0, faces -Y, in metres, each side 0.05 to 30. Loading it makes nothing:

```python
INFO = {"colours": ["F2B21F"], "swing": None}  # or "swing": {"axis": "x", "closed": 0, "open": -35, "hinge": [x, y, z]}
def make(kit):
    return [every part you made with kit.box, cyl, ball, tube or from_bm]
```

- Colours from `kit.mat(name, colour, rough, metal)` only: no glow, nothing see-through, no pictures or patterns. A material named `main_...` takes `colour=`; a last word such as `_wood`, `_concrete` or `_rock` gives that surface.
- A part named `wheel_...` turns with `rolled`: its axle runs along X and it touches z = 0. A part named `open_...` swings with `open` about `hinge`; give `swing` exactly when there are such parts. They all swing together, as one piece.
- Solid, rounded, chunky and colourful, like the library. Under 20,000 triangles.
- `object_check("<name>")` shows it beside the hero. Fix what is wrong once, then use `kit.add("<name>")` as any object.

## 11. Assets, credits and fonts

Everything comes from the app's library or is made in code, so `film/CREDITS` lists only what you used that is not yours. Fonts belong to the app.
