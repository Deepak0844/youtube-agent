# Anything in 3D

You build the whole scene yourself. No ready places, no fixed cast. Real detail in bright, clean light: glossy paint, chrome, glass and rubber, every part shaped, a soft fill so no shadow is black. Never a toy made of plain boxes.

**Start from the kit.** `./app/real.js` is the app's tested real-look kit; the starter page `ref/style/demo/index.html` uses it. Import it before you write any shape:
`import { stage, mat, shapes, add, people, fitShadows, filmLight, THREE } from "./app/real.js"`.
- `stage({bg, floor, cam, look, fov})` gives the renderer, a real sky for light and reflections, filmic tone mapping, a sun with soft shadows, and the camera. The real sky is also shown behind by default; pass `bg: "#rrggbb"` only for a studio backdrop. Never draw your own flat clouds.
- **Pick a ready-made set first:** `import { studio, room, outdoor, palettes } from "./app/sets.js"`, then call one right after `stage()`: `studio(scene, { palette: palettes.cool })` (curved backdrop and wood floor, for objects), `room(scene, { palette })` (floor, wall, window onto the real sky, rug, for anything indoors), `outdoor(scene, { palette })` (ground to the horizon under the real sky). Palettes: `warm`, `cool`, `fresh`. Stand the subject at the origin on the floor, camera from +z. Use a different set or palette when the place changes; vary the camera between shots.
- Build every material with `mat.*` and every shape with `shapes.*`. The app reads your page: one that builds most materials by hand (`new THREE.MeshStandardMaterial(...)`) is sent back once to be redrawn with the kit.
- `mat.paint / chrome / steel / brushed / plastic / rubber / wood / stone / glass / wet / emissive` are real materials. `mat.paint(colour)` is glossy car paint: use it for the subject's painted body. Never a plain flat-colour box or sphere.
- Light the film like a film: `const light = filmLight(renderer, scene, camera)` once, then `light.render()` in `window.render(t)` instead of `renderer.render(...)`; on a close-up pass `light.render({ focus: <metres from camera to the subject> })` to blur the background. Call `fitShadows(scene, subject)` after you build the subject so it casts a clear shadow on the ground.
- `shapes.rbox / lathe / tube / extrude / airfoilWing` are rounded, bevelled shapes. Everything has a small bevel; nothing is a sharp primitive.
- `people.hands / silhouette / far` are people without faces. Use them, never a close face.
- Models you may use without downloading are in `./app/models/` at runtime (inspect their names and sizes in `ref/world/catalog.json` and preview sheets in `ref/world/sheets/` while writing code). Kit signatures are in `ref/kit/real.js` and `ref/kit/sets.js`. More free models and textures (CC0 or CC-BY) can come through the box.

## What the film shows
- Start from something the viewer already knows. Show that simple version failing. Add one part at a time until the real machine works. Cut it open, or make the shell see-through, when the inside is the point.
- Every shot has a real setting: the real sky behind (the default), a room or cabin around the subject, or a floor or ground it stands on. Never a subject floating on a flat colour. Vary the camera between shots: a wide view, a medium view, a close-up, a side cut-away; and move the camera inside a shot to reach what the voice says.
- A 3D world seen from outside or cut open. Not a flat diagram.
- One standout subject in a colour nothing else uses. The viewer always knows what to look at.
- Every problem the script names gets its own close-up that shows it happening.
- Captions are the app's. English is one spoken word at a time, white, in a black box in the upper half. Tamil is the spoken line at the top. Do not draw those yourself. Add only a short name, when a part needs one, with an arrow. Return `[{ id, text, x0, y0, x1, y1 }]` from `window.TEXTS(t)` for those names so `readcheck` verifies reading time; if there are none, leave `window.TEXTS = () => []`.
- The camera moves for a reason: to reach the thing the voice is saying.
- Real proportions and materials. Small details on the subject; plain shapes far away.
- Detail floor for anything you build in code: no plain box as a visible part. Rounded edges, seams, bolts and real materials on every part the camera sees; lights with rims, mirrors, and wheels with tread and nuts. Use `import { wheel, lamp, grille, panelLines } from "./app/parts.js"`: `wheel({ r, width })`, `lamp({ w, h, colour })`, `grille({ w, h, slats })` each return a group to place; `panelLines(body, [{ from, to }])` draws door and hatch seams.

## Showing how it works inside
When the story is about what happens inside a machine (a drum mixing, a tank filling, a pump pushing), open it with the cut-away and show the inside moving. `import { cutaway, wetMass, lumps, pour, liquid, flow, spin } from "./app/action.js"`. Each returns `{ set(t) }`; call every one's `set(t)` in `window.render(t)` before the frame is drawn. `lumps`, `pour` and `flow` also return `{ object }`: add it where it belongs.
- `cutaway(machine, { open: (t) => 0..1 })`: show the machine closed first, then open its near side.
- `spin(drum, { axis: "y", speed })`: turning parts. Put the drum inside a group that only tilts; wet mass and liquid go in that group, not in the drum.
- `wetMass(group, { profile, level })`: concrete, dough or mud inside a lathe-shaped inside (`profile` is the `[r, y]` list you built it with). `liquid(tank, { profile, level: (t) => metres })`: water rising or falling. `flow(path, { kind: "bubbles" })`, `lumps({ along })`, `pour({ from, to })`: what moves through it.
- The physics stays true: wet mass and liquid stay level with the ground however the container tilts, a lifted piece falls back, and a piece never floats in the air. Cut faces are solid, light grey for concrete, never brown.

## Rules for people and living things
- People: hands, backs, silhouettes or far away, never a close face.
- Animals, plants, organs and other soft natural forms: use a library model or a CC0 download when one exists. If none, show a cut-away, a cross-section or a close detail (scales, a vessel wall). Never a hand-built full body made of spheres.
- If a real thing is missing and cannot be found, simplify it to a clean version in real materials and keep the story clear.

## Finding a real model (Poly Haven, CC0, tried and working)
A real scanned model looks real; a hand-built one looks like a toy. In the box:
1. Search: `curl -s https://api.polyhaven.com/assets?t=models` is a JSON map of id to {name, tags, categories}. Pick an id whose name or tags fit (animals are under category `creature`; there are also heads, shells, food and props).
2. Files: `curl -s https://api.polyhaven.com/files/<id>`; read `["gltf"]["1k"]["gltf"]`: its `url` is the .gltf and its `include` map lists the .bin and texture files, each with a `url` and the relative path to save it under. Download them all, keeping those relative paths, only from `https://dl.polyhaven.org/`.
3. Bring them in with one `box_get(from, to)` per file, keeping the layout the .gltf expects: `to` is `<id>/<id>_1k.gltf`, `<id>/<id>.bin` and `<id>/textures/<file>.jpg` (at most three names deep; the folders are made for you). Proven from the box: it reaches api.polyhaven.com and dl.polyhaven.org through the gate and has curl and python3. List the model in `film/assets.json` with license "CC0", the Poly Haven url and author.
4. Load it: `import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"`, `await new GLTFLoader().loadAsync("./assets/<id>/<id>_1k.gltf")`. Scale it to the height you want, stand it on the ground (move it by the bottom of its bounding box), set `castShadow` and `receiveShadow` on its meshes, and light it with the kit's `stage`.
If no model fits the topic, do not build one from spheres: use the cut-away or close-detail rule above.

Look rules, from real films that looked flat or cluttered:

- Everyone and everything must read at a glance, for a general audience, in one second. Never a one-colour blob.
- One idea per picture. At most 3 things on screen besides the backdrop. No rows of rivets, bolts or dashes, no stray curves or streaks.
- The standout dot, arrow or highlight is big (at least 5% of the picture width), bright and used by nothing else. Never a tiny speck.
- Show a side view flat and level, not tilted, unless the story needs the tilt.
- Glass and layers: give each layer its own clear colour and a solid backdrop, never muddy dark boxes or see-through stacks. Arrows never cross the part they describe.
- Keep the upper half clear of large dark shapes: that is where the app draws the word or the spoken line. Put a part name beside the part, not on top of that word.
- Clouds, trees and other filler are smooth and simple, never lumpy.
- Everyday things in a bright, friendly world. Not technical cut-aways full of parts the story never names.
