# Anything in 3D

You build the whole scene yourself. No ready places, no fixed cast. It must look real, never like a toy.

**Start from the kit.** `./app/real.js` is the app's tested real-look kit; the starter page `ref/style/demo/index.html` uses it. Import it before you write any shape:
`import { stage, mat, shapes, add, people, THREE } from "./app/real.js"`.
- `stage({bg, floor, cam, look, fov})` gives the renderer, a real sky for light and reflections, filmic tone mapping, a sun with soft shadows, and the camera. `bg: "sky"` shows the sky behind.
- `mat.steel / brushed / plastic / rubber / wood / stone / glass / wet / emissive` are real materials. Never a plain flat-colour box or sphere.
- `shapes.rbox / lathe / tube / extrude / airfoilWing` are rounded, bevelled shapes. Everything has a small bevel; nothing is a sharp primitive.
- `people.hands / silhouette / far` are people without faces. Use them, never a close face.
- Models you may use without downloading are in `./app/models/` (names in `./app/catalog.json`). More free models and textures (CC0 or CC-BY) can come through the box.

## What the film shows
- A 3D world seen from outside or cut open. Not a flat diagram.
- One standout subject in a colour nothing else uses. The viewer always knows what to look at.
- Every problem the script names gets its own close-up that shows it happening.
- Captions are one word at a time and are the app's. Add only short labels, when a part needs a name.
- The camera moves for a reason: to reach the thing the voice is saying.
- Real proportions and materials. Small details on the subject; plain shapes far away.

## Rules for people and living things
- People: hands, backs, silhouettes or far away, never a close face.
- Animals, plants, organs and other soft natural forms: use a library model or a CC0 download when one exists. If none, show a cut-away, a cross-section or a close detail (scales, a vessel wall). Never a hand-built full body made of spheres.
- If a real thing is missing and cannot be found, simplify it to a clean version in real materials and keep the story clear.

Look rules, from real films that looked flat or cluttered:

- Everyone and everything must read at a glance, for a general audience, in one second. Never a one-colour blob.
- One idea per picture. At most 3 things on screen besides the backdrop. No rows of rivets, bolts or dashes, no stray curves or streaks.
- The standout dot, arrow or highlight is big (at least 5% of the picture width), bright and used by nothing else. Never a tiny speck.
- Show a side view flat and level, not tilted, unless the story needs the tilt.
- Glass and layers: give each layer its own clear colour and a solid backdrop, never muddy dark boxes or see-through stacks. Arrows never cross the part they describe.
- Keep the caption zone (bottom 20%) free of dark blocks and large shapes.
- Clouds, trees and other filler are smooth and simple, never lumpy.
- Everyday things in a bright, friendly world. Not technical cut-aways full of parts the story never names.
