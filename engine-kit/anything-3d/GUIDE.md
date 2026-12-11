# Anything in 3D

You build the whole scene yourself. No ready places, no fixed cast. Real detail in bright, clean light: glossy paint, chrome, glass and rubber, every part shaped, a soft fill so no shadow is black. Never a toy made of plain boxes.

**Start from the kit.** `./app/real.js` is the app's tested real-look kit; the starter page `ref/style/demo/index.html` uses it. Import it before you write any shape:
`import { stage, mat, shapes, add, people, fitShadows, filmLight, THREE } from "./app/real.js"`.
- `stage({bg, floor, cam, look, fov})` gives the renderer, a real sky for light and reflections, filmic tone mapping, a sun with soft shadows, and the camera. The real sky is also shown behind by default; pass `bg: "#rrggbb"` only for a studio backdrop. Never draw your own flat clouds.
- **Pick a ready-made set first:** `import { studio, room, outdoor, palettes } from "./app/sets.js"`, then call one right after `stage()`: `studio(scene, { palette: palettes.cool })` (curved backdrop and wood floor, for objects), `room(scene, { palette })` (floor, wall, window onto the real sky, rug, for anything indoors), `outdoor(scene, { palette })` (ground to the horizon under the real sky). Palettes: `warm`, `cool`, `fresh`, `site`. Outdoors, use `palettes.site` (grey yard) for roads, building sites, towns and factories; `fresh` (green) only for a park, field or farm. Stand the subject at the origin on the floor, camera from +z. Use a different set or palette when the place changes; vary the camera between shots.
- **Fill the place.** A bare floor round the subject looks empty. After you build the subject, `import { surround } from "./app/sets.js"` and `await surround(scene, { place: "site", around: subject, clear: [[x, z, r]] })`: it stands things that belong there round it (cones, barrels and rocks close; buildings, trees and lorries behind). Places: `site`, `street`, `farm`, `home`, `factory`. Keep the spot of a pour, the path of anything that moves and the place a name points at empty with `clear` ([x, z, radius] in metres). When the film moves to another place, call it again there with `at: [x, z]`. For a shot whose camera looks down at the ground, also pass `camera: [x, z]` (that camera's position): low things then stand at the near left and right, so the bottom of the picture is not bare floor.
- Build every material with `mat.*` and every shape with `shapes.*`. The app reads your page: one that builds most materials by hand (`new THREE.MeshStandardMaterial(...)`) is sent back once to be redrawn with the kit.
- `mat.paint / chrome / steel / brushed / plastic / rubber / wood / stone / glass / wet / emissive` are real materials. `mat.paint(colour)` is glossy car paint: use it for the subject's painted body. Never a plain flat-colour box or sphere.
- Light the film like a film: `const light = filmLight(renderer, scene, camera)` once, then `light.render()` in `window.render(t)` instead of `renderer.render(...)`; on a close-up pass `light.render({ focus: <metres from camera to the subject> })` to blur the background. Call `fitShadows(scene, subject)` after you build the subject so it casts a clear shadow on the ground.
- `shapes.rbox / lathe / tube / extrude / airfoilWing` are rounded, bevelled shapes. Everything has a small bevel; nothing is a sharp primitive.
- `people.hands / silhouette / far` are people without faces. Use them, never a close face.
- Library models in `./app/models/` (names and sizes in `ref/world/catalog.json`, preview sheets in `ref/world/sheets/`) are simple stylised shapes: use them only for small things in the background (a far tree, a passer-by), never for the subject or a real machine or vehicle. Kit signatures are in `ref/kit/real.js` and `ref/kit/sets.js`. More free models and textures (CC0 or CC-BY) can come through the box.

## What the film shows
- Start from something the viewer already knows. Show that simple version failing. Add one part at a time until the real machine works. Cut it open, or make the shell see-through, when the inside is the point.
- Every shot has a real setting: the real sky behind (the default), a room or cabin around the subject, or a floor or ground it stands on. Never a subject floating on a flat colour. Vary the camera between shots: a wide view, a medium view, a close-up, a side cut-away; and move the camera inside a shot to reach what the voice says.
- A 3D world seen from outside or cut open. Not a flat diagram.
- One standout subject in a colour nothing else uses. The viewer always knows what to look at.
- Every problem the script names gets its own close-up that shows it happening.
- Captions are the app's. English is one spoken word at a time, white, in a black box in the upper half. Tamil is the spoken line at the top. Do not draw those yourself. Add only a short name, when a part needs one, with an arrow. Write every name through the kit so the app can make the film in another language: `import { label } from "./app/labels.js"`, then while you build (before `window.READY`) `const drum = label("drum", "Drum")`, and show `drum` on screen and in `window.TEXTS(t)` (ids in small letters, numbers, - and _). Return `[{ id, text, x0, y0, x1, y1 }]` from `window.TEXTS(t)` for those names so `readcheck` verifies reading time; if there are none, leave `window.TEXTS = () => []`.
- The camera moves for a reason: to reach the thing the voice is saying.
- Frame tight. In a medium shot the subject fills at least half the picture's height, the camera stands near the subject's middle height (not high, looking down), and bare floor is at most a third of the picture. Never cut off the part the voice is talking about or a part a name points at: check it on the contact sheet.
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
- Animals, plants, organs and other soft natural forms: use one from `find_model` when one exists (a library one only small, in the background). If none, show a cut-away, a cross-section or a close detail (scales, a vessel wall). Never a hand-built full body made of spheres.
- If a real thing is missing and cannot be found, simplify it to a clean version in real materials and keep the story clear.

## The subject model
When the owner picked the subject on the script step, the app has already put it in the film: the prompt names its file. Use it; do not call find_model for the subject.
- Load it: `const subject = await loadSubject({ scene, camera })` from `./app/real.js`. It reads `film/subject.json`, adds the model to the scene and returns `{ root, piece(n), hide(n), show(n) }`. Scale and place `subject.root` like any model.
- Its pieces are numbered, biggest first: `ref/subject/front.jpg`, `side.jpg` and `back.jpg` show each number in its own colour. Move a part with `subject.piece(n)` (rotate or move that object).
- If the part that must move is glued into a bigger piece, hide only that piece with `subject.hide(n)` and build a matching moving copy in code in its place. Hide at most one piece.
- Never build the subject in code, and never lay a code-made one over it or hide the model's root. The app checks every drawing: the model must be loaded, mostly visible and on screen in most frames, or the step fails.

## A real model first, code only if none
A real model looks real; a hand-built one looks like a toy. For the subject, and for any real machine, vehicle, animal or building the film shows:
1. `find_model(what)`: a few plain words ("cement mixer truck"). It lists models you may use (kept ones first, then NASA, Poly Haven and Sketchfab; only CC0, CC BY and public domain), with a preview picture of each. Pick the one that looks most like the real thing. Skip a cartoon, toy, low-poly or stylised model (bulging shapes, flat bright colours, chunky wheels): it makes the film look like a toy. When one of them is the subject and not a toy, you must get_model it and build the film around it: a code-built or library subject next to a real model that was found is a mistake. Only if every one is missing or a toy, build the subject in code; either way, say in a milestone which model you picked, or why none fit.
2. `get_model(id)`: the app downloads it, slims it to one GLB and puts it in `film/assets/models/`. It tells you its size in metres and its main parts, and adds the credit itself. At most 6 models a film. You cannot bring a model in any other way: `box_get` refuses one, and nothing goes in `assets.json` for it.
3. Load it: `import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"`, `await new GLTFLoader().loadAsync("./assets/models/<file>.glb")`. Scale it to its real size, stand it on the ground (move it by the bottom of its bounding box), set `castShadow` and `receiveShadow` on its meshes, and light it with the kit's `stage`. Then look at it with `still` from the front, side and back before you build the film around it.
4. A visible logo or brand name on a model: hide that part, or paint over it with the kit's `mat.paint`. If you cannot, use another model.
If nothing fits, build it in code to the detail floor above, with `./app/parts.js`. Never a body made of spheres: use the cut-away or close-detail rule above.

Look rules, from real films that looked flat or cluttered:

- Everyone and everything must read at a glance, for a general audience, in one second. Never a one-colour blob.
- One idea per picture. At most 3 things on screen besides the backdrop; the filler `surround()` stands behind counts as backdrop, so keep it low and plain. No long rows of rivets, bolts or dashes (a few real bolts and seams on the subject are right), no stray curves or streaks.
- The standout dot, arrow or highlight is big (at least 5% of the picture width), bright and used by nothing else. Never a tiny speck.
- Show a side view flat and level, not tilted, unless the story needs the tilt.
- Glass and layers: give each layer its own clear colour and a solid backdrop, never muddy dark boxes or see-through stacks. Arrows never cross the part they describe.
- Keep the upper half clear of large dark shapes: that is where the app draws the word or the spoken line. Put a part name beside the part, not on top of that word.
- Clouds, trees and other filler are smooth and simple, never lumpy.
- Everyday things in a bright, friendly world. A cut-away shows only the parts the story names, never a technical diagram full of the rest.
