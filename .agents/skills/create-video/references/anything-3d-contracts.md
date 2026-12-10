# Anything in 3D (`anything-3d`) Contracts & Gotchas

Reference for building free-form Three.js 3D videos with `engine-kit/anything-3d/` and `engine-kit/mango/core/render/`. Incorporates every contract and pitfall identified in `docs/reports/anything-3d-review.md` and `docs/reports/anything-3d-fix-plan.md`.

---

## 1. App Kit Layout (`<filmDir>/app/`)

Run the helper script from repo root before writing `index.html`:

```sh
bash .agents/skills/create-video/scripts/prepare_anything3d_app.sh <filmDir>
```

This populates `<filmDir>/app/` (never edit files inside `app/` directly; treat `app/` as app-owned):
- `app/real.js` — `stage`, `mat`, `shapes`, `add`, `people`, `V`, `THREE` (from `engine-kit/anything-3d/kit/real.js`)
- `app/sets.js` — `studio`, `room`, `outdoor`, `widen`, `palettes` (from `engine-kit/anything-3d/kit/sets.js`)
- `app/captions.js` — `drawCaption(t)` (from `engine-kit/anything-3d/starter/captions.js`)
- `app/kit/assets/` — `sky.hdr`, `metal_{d,n}.jpg`, `wood_{d,n}.jpg`, `concrete_{d,n}.jpg`
- `app/models/` & `app/catalog.json` — ready-made GLBs from `engine-kit/cartoon-world/` (preview sheets in `engine-kit/cartoon-world/sheets/`)

### Import Map in `index.html`

```html
<script type="importmap">
{
  "imports": {
    "three": "/node_modules/three/build/three.module.js",
    "three/addons/": "/node_modules/three/examples/jsm/"
  }
}
</script>
```

---

## 2. Kit API (`./app/real.js` & `./app/sets.js`)

- **`stage({ bg = "sky", floor = null, cam, look = [0, 0, 0], fov = 30, exposure = 0.95, envIntensity = 0.9, sunI = 2.6, rot = 2.6 })`**
  - Creates `WebGLRenderer`, `ACESFilmicToneMapping`, `PCFSoftShadowMap`, HDR sky environment (`sky.hdr`), directional `sun` light, and `PerspectiveCamera`.
  - Leave `bg: "sky"` (default) for real sky backdrop, or pass a hex color ONLY when paired with `studio(scene, ...)` or a `floor`.
- **`studio(scene, { palette, floor: "wood" })`** — curved cyclorama + optional wood floor.
- **`room(scene, { palette })`** — floor, back wall with window cutout, baseboard, and rug.
- **`outdoor(scene, { palette })`** — 200m ground plane + horizon fog.
- **`widen(scene, r = 30)`** — expands the directional sun shadow frustum (`[-r, r]`). **Call this** whenever the scene spans beyond ±8 units, and update `sun.position` + `sun.target.position` dynamically in `render(t)` if the camera moves far from the origin.
- **`mat.*`** (always prefer over raw `new THREE.MeshStandardMaterial`):
  - `mat.steel(c)`, `mat.brushed(c)`, `mat.plastic(c)`, `mat.rubber(c)`, `mat.wood(rep)`, `mat.stone(rep)`, `mat.glass(c)`, `mat.wet(c)`, `mat.emissive(c, i)`
- **`shapes.*`** (rounded/beveled — avoid sharp raw primitives):
  - `shapes.rbox(w, h, d, r)`, `shapes.lathe(pts, seg)`, `shapes.tube(pts, r, seg)`, `shapes.extrude(shape, depth, bevel)`, `shapes.airfoilWing(span, rootChord, tipChord, sweep, thickness)`
- **`people.*`** (no close cartoon faces):
  - `people.hands(skin, sleeve)`, `people.silhouette(h, colour)`, `people.far(h, shirt, trousers)`

---

## 3. Known Bugs & Mandatory Workarounds

Every item below comes from real render/QA failures documented in `anything-3d-review.md`:

### A. 720p (`720x1280`) Cropping in `real.js`
- `real.js` `stage()` hardcodes `renderer.setSize(1080, 1920)` and `camera.aspect = 1080 / 1920`, and `starter/index.html` lacks responsive canvas CSS.
- **Workaround:** In `index.html` CSS, add:
  ```css
  canvas { display: block; width: 100%; height: 100%; }
  ```
  And right after `await stage(...)`, sync to the actual viewport:
  ```js
  const W = window.innerWidth || 1080;
  const H = window.innerHeight || 1920;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  ```

### B. `room()` Overwrites the HDR Sky
- `sets.js` `room()` sets `scene.background = new THREE.Color("#cfe2f3")`, replacing `stage()`'s HDR sky through the window with a flat color.
- **Workaround:** If you want the real sky visible through the window, save `const sky = scene.background;` before `room(scene, ...)` and restore `scene.background = sky;` right after.

### C. Caption Zone Clash (`bottom: 24%` vs `20%`)
- `app/captions.js` renders 1-word captions at `bottom: 24%` (spanning roughly **24%–36% from the bottom** at `11vmin`).
- **Rule:** Keep the **bottom 35%** of the frame free of dark blocks, busy clutter, and HUD labels. Place part badges and step-ladder strips in the **upper third** (`top: 5%–18%`) or upper-right edge.

### D. `kitBypass` Static Check
- If exporting/registering into the app or matching app quality checks (`src/server/mango/review.ts`):
  - Keep `raw` (`new THREE.MeshStandardMaterial(...)` etc.) well below `kit` (`mat.*`) calls (never `raw >= 6 && raw > kit * 2`).
  - Never use `stage({ bg: "#hex" })` without a `floor` or `studio`/`room`/`outdoor`.
  - Prefer top-level `index.html` + `scene.js` so static scanners see all kit calls.

### E. `readcheck.mjs` Contract (`window.TEXTS(t)`)
- `core/render/readcheck.mjs` exits with **code `2` (`NOT CHECKED`)** if `window.TEXTS` is missing **or** returns `[]` for the entire film.
- Always implement `window.TEXTS(t)` returning `[{ id, text, x0, y0, x1, y1 }]` (in viewport pixel coordinates) for every non-caption HUD label/badge visible at `t` (using `el.getBoundingClientRect()` or projected 3D coordinates).
- Hold each readable label continuously inside `[0, innerWidth] x [0, innerHeight]` for at least:
  $$\max(1.5,\ \text{chars} / 15 + 1.5)\text{ s}$$
  (or `chars / 4.5 + 1.5` for CJK). Use `pass: true` ONLY for incidental decorative/passing text or per-word captions — never fake `pass: true` to hide missing reading time.

### F. `events.json` Schema & Last-Line Truncation
- Page exposes:
  - `window.DUR` (seconds, `<= 600`)
  - `window.EV` — array of `{ type: "line", id, t }` (one for every id in `lines.json`) PLUS sound events `{ type: "<sfx>", t, ... }`
- `core/render/events.mjs` writes `{ dur, ev }` to `events.json`.
- **CRITICAL:** Before running `mix.py`, transform `events.json` with `spokenCaptions()` (from `src/server/mango/spoken-captions.ts`) so:
  - `events.json` becomes `{ dur, ev: <sounds>, lines: { [id]: startSec } }`
  - `words.json` (used by `./app/captions.js`) and `cues.json` (used for `.srt`) are generated in sync.
- **Last-line truncation guard:** Verify for every line `id` that:
  $$\text{starts}[id] + \text{durations}[id] \le \text{window.DUR} - 0.15$$
  Otherwise `mux.sh -shortest` cuts off the final words!

### G. Shadow Map Memory & WebGL Context Stability
- `real.js` and `sets.js` set `sun.shadow.mapSize.set(4096, 4096)`. Under CPU SwiftShader or tight container RAM, 3 parallel workers with 4K shadow maps can trigger `webglcontextlost` or OOM.
- **Workaround:** If rendering under SwiftShader or constrained RAM, lower `sun.shadow.mapSize.set(2048, 2048)` (or pass `--workers 2` to `video.mjs`). On macOS, `browser.mjs` uses `MANGO_ANGLE=metal` by default.

---

## 4. GLB Models (`./app/models/` & Poly Haven CC0)

- **Built-in library (`engine-kit/cartoon-world/catalog.json`):** Normalize loaded GLBs by bounding-box height and ground `min.y` to `0`, and enable `castShadow = receiveShadow = true` on every mesh.
- **External CC0 models (Poly Haven):**
  1. Search `https://api.polyhaven.com/assets?t=models` and fetch file manifest `https://api.polyhaven.com/files/<id>` (`gltf["1k"]["gltf"]`).
  2. Download `.gltf`, `.bin`, and `textures/*` into `<filmDir>/assets/<id>/` preserving exact relative paths.
  3. Record license `"CC0"`, source URL, and author in `<filmDir>/CREDITS` and `<filmDir>/assets.json`.
- **Never** build animals, plants, organs, or close human faces out of spheres; use a GLB/CC0 model or a clean mechanical cut-away/cross-section.
