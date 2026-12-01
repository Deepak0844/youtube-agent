# Technique: how a 3D film is built

The directing guide (DIRECTOR.md) was written for films drawn as web pages. For this film, this guide replaces everything it says about pages, three.js, Chrome and its render commands. Its section numbers below match the ones DIRECTOR.md points at.

## 1. What you have

- Blender 5.x, EEVEE, with `bpy`, `bmesh`, `mathutils` and Python's standard library. No add-ons, no downloads, no network, no other programs. Build every model, material and sky in code.
- The app's fixed settings: 1080x1920, 24 fps, EEVEE, 16 samples, view transform Standard. The app sets them again before every frame; do not fight them.
- The kit (`ref/kit/kit.py`), given to your film as `kit`.

## 2. The picture is a function of time

`film/film.py` defines exactly these:

```python
DUR = 72.4                         # seconds, at most 120
EV = [{"t": 3.2, "type": "pop"}]   # sound events; extra number fields are allowed
TEXTS = [{"id": "q", "text": "First line\nsecond line", "style": "caption", "t0": 0.0, "t1": 4.0}]

def build(kit):      # makes the whole scene once, and places every text
    ...

def update(t, kit):  # sets the whole scene for the moment t (seconds)
    ...
```

- Loading the file must make nothing: all scene work is inside `build`. `DUR`, `EV` and `TEXTS` are worked out when the file loads; they may read `voice/dur.json` beside the file.
- **`update(t, kit)` gives the same picture whatever was drawn before it.** Frames are drawn in separate batches and any order, and the app tests this. So: set every moving or hidden thing on every call; never add to a value from the last call; never store state in `update`; no physics, particle or cloth bakes; random numbers only seeded (`random.Random(7)`) and drawn in `build`.
- Animate by setting properties in `update` (location, rotation, scale, `hide_render`, material values, curve points). You need no keyframes.
- Keep what `update` needs in a module-level dictionary filled by `build`.
- You may split the code over several `.py` files beside `film.py`.
- Not available: Sculpt Mode (it crashes without a window), motion tracking, the video sequencer, compositor effects.

### The kit

- Shapes: `kit.box(name, x0,x1, y0,y1, z0,z1, material, group=None, bevel=0.03)`, `kit.ball(name, loc, scale, material, group=None, sub=3)`, `kit.cyl(name, loc, r, h, material, group=None, r2=None, seg=48, rot=(0,0,0))`, `kit.tube(name, points, radius, material, group=None)` with `kit.set_pts(tube, points)` (same number of points), `kit.from_bm(name, bm, material, group=None, smooth=False)`, `kit.link(object, group=None)`. `group` is a list the object is added to.
- Materials: `kit.mat(name, "RRGGBB", rough=0.5, metal=0.0, alpha=1.0, glow=0.0)` and `kit.flat(name, "RRGGBB")` (no light changes it). `kit.lin("RRGGBB")` gives the linear colour for a node socket.
- Helpers: `kit.clamp(x)`, `kit.ease(x)`, `kit.visible(objects, on)`.
- **Background and light:** `kit.stage("paper", floor=0.0, target=(x, y, z), size=1.0)` or `kit.stage("workshop", ...)`, in `build`. Use it; make no world, room or main lights of your own. STYLE.md says which look. `target` is the middle of the subject, `size` is 1 for a subject a few units wide. For a second place far away, call it again with that place's target (the same look). You may add a small light where something glows.
- Camera: the kit owns it. Call `kit.look(position, target)` on every `update`. It is 50 mm on the tall axis: at distance d the picture is 0.72*d high and 0.405*d wide. Add your own lights and a world.

## 3. One timeline drives everything

Take every time from the real voice (`input/durations.json`, `input/words.json`) and write it in `film/TIMING.md`. `DUR`, `TEXTS`, `EV`, the shots in `update` and `mix.py` all use those times.

## 4. Voice

The studio voices `film/lines.json` with `voice_lines()`. Put each line's audio where its picture is.

## 5. Music

Write an original score from the cue map in `mix.py` with numpy and `core.audio.pluck`. There are no sample libraries. Measure the low end after mixing: bass built from sine waves gets heavy quickly.

## 6. Sound effects and mix

`core.audio.sfx` makes effects (click, whoosh, thump, ding, pop, noise beds) with filters, envelopes and `add(buffer, sound, at, gain, pan)`. Drive them from the events in `events.json` (your `EV`), so each sound sits on its frame. The app sets the loudness to about -14 LUFS.

## 7. Captions and labels

**No Blender text:** never make a font or text object; the film is refused. The app draws every text as a picture from `TEXTS`, in English or Tamil.

- Every word on screen is an item of `TEXTS`: a unique `id` (a-z, 0-9, - and _), `text` (at most 120 characters, `\n` breaks a line), `style` `"caption"` (large) or `"label"` (small), and `t0`, `t1`. At most 80 items.
- In `build`, place each one exactly once: `kit.caption("id", y=0.66)` (centred) or `kit.label("id", x, y, point=(X, Y, Z))`. x and y run from -1 to 1 across and up the screen. With `point`, the kit draws a line from the label to that spot in the scene and keeps it right as the camera moves.
- The kit shows and hides them from `t0` and `t1`. Do not hide them yourself.
- Reading time: each text stays at least 1.5 s plus its characters divided by 15 (Chinese, Japanese and Korean characters by 4.5). `readcheck` tests it.
- A running number cannot be a text unless every value is its own item.
- Tamil lines are wider than English ones: use shorter lines, and look at them.
- Burned-in captions do not replace `film/cues.json`, which makes the subtitle file.

## 8. Review loop

1. Contact sheets over the whole film, then fix everything seen in one go.
2. A few strips at 0.2 s for the key actions.
3. `events`, `readcheck` and `sound_check` together.
4. The app then draws the whole film. Before that it compares a few frames drawn in two orders.

## 9. Making 3D that reads, and draws in time

- Move the camera with purpose; a still camera for many seconds looks like a slide.
- Fill the tall frame: the subject large, in the middle band; captions in the top part, never over the subject; no large empty floor or wall below.
- Never leave seconds where nothing happens. Show a thing when the narration names it, not later.
- When a cover closes, hide the inside parts, so nothing shows through it.
- Every part on screen is named by the narration or a label, or explained by what it does. Otherwise remove it.
- A close view keeps whole parts in frame: nothing the viewer is following is cut off at the edge.
- Cut open what is hidden. Separate scenes can sit far apart in one Blender scene, with the camera cutting between them.
- Look for parts that float, sink or pass through each other, and for flickering faces in the same place.
- Lights come from `kit.stage`. Keep bright colours below white so shapes stay visible, and mid to strong colours so they stand out from a light page.
- Speed: every frame is drawn once. A light scene takes about 1 to 2 s a frame and a 90 s film has 2160 frames. A film predicted to take over 3 hours is stopped. Reuse mesh data for repeated objects, keep counts and subdivision low where no one looks, avoid fog volumes and very many transparent layers.

## 10. Characters

Realistic people are out of reach here. If the story needs a figure, make a simple, clearly stylised one from basic shapes, and move it little.

## 11. Assets, credits and fonts

Everything is made in code, so `film/CREDITS` lists only what you used that is not yours. Fonts belong to the app.
