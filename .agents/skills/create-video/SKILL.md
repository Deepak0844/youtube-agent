---
name: create-video
description: >-
  Use when asked to create, render, or fix any video (YouTube Short, Reel, or 16:9 wide film)
  in this workspace using Anything in 3D (anything-3d), Mango 2D styles, Cartoon World, or Blender 3D,
  including scripting, VoiceStudio narration, Three.js or Canvas 2D scenes, foley/music mixing, QA, and optional app registration.
---

# Create Any Video (Mango & Anything-3D Pipeline)

Build deterministic, broadcast-ready videos end-to-end from `.data/<slug>-film/` (gitignored), voicing lines **before** timing the scene, reviewing contact sheets **before** full renders, and verifying loudness, subtitles, reading time, and speech intelligibility on the final MP4.

## References & Tools

- **Anything-in-3D kit, 720p/sky/caption/readcheck/events traps:** [references/anything-3d-contracts.md](./references/anything-3d-contracts.md)
- **Script schemas, VoiceStudio alignment, and `mix.py` three-bus template:** [references/script-and-audio.md](./references/script-and-audio.md)
- **Stage `anything-3d` `./app/` kit:** `bash .agents/skills/create-video/scripts/prepare_anything3d_app.sh <filmDir>`
- **Core directing & technical manuals:** `engine-kit/mango/guides/DIRECTOR.md`, `engine-kit/mango/guides/TECHNIQUE.md`

---

## Step 1: Take the Brief & Pick Style + Shape

Confirm or choose defaults (ask once only if ambiguous):

| Field | Options & Defaults |
|---|---|
| **Folder** | `.data/<slug>-film/` (gitignored) |
| **Size** | `1080x1920` (Short/Reel default), `720x1280` (720p tall), `1920x1080` (wide), `1280x720` (720p wide). *Note: 3D styles (`anything-3d`, `cartoon-world`, `blender-3d`) are tall-only in the app form.* |
| **Length** | `30–60s` default (`12–18s` quick hook, `15–30s` kids story, `60–90s`, or `90–150s` for 2D looks only) |
| **Language** | `en` (spoken American English) or `ta` (spoken home Tamil, பேச்சுத் தமிழ்) |
| **Shape** | `ladder` (objects/tech/science-history/money), `explain`, `story` (kids fable), `tale` (horror/mystery/folk/comedy/drama), `riddle` |
| **Style** | `anything-3d` (free-form Three.js), `cartoon-world` (`engine-kit/mango-world`), `blender-3d` (`engine-kit/blender`), or any 2D style under `engine-kit/mango/styles/<slug>/` |
| **Voice** | Local VoiceStudio (`http://127.0.0.1:3900`, e.g. `Arjun`) |

Read `engine-kit/mango/guides/DIRECTOR.md` and the chosen style's `GUIDE.md` / `STYLE.md` **before** opening any `DEMO.md` or demo code.

---

## Step 2: Research, Treatment & Script (Before Coding)

1. **Research (`FACTS.md`):** Verify real claims, sizes, speeds, and dates via web search. Write `<filmDir>/FACTS.md` (`- claim | sourced/calculated/typical | url | note` + `Gaps:`). State only verified facts.
2. **Treatment (`TREATMENT.md`):** Write all 8 sections from `DIRECTOR.md` §4 (3 candidate structures → chosen, logline/arc, benchmark learn/don't, shot list, second-by-second beat sheet, BPM cue map, sound design table, caption/title design).
   - **0–2s Hook Rule:** At `t = 0`, the main subject is already close-up and moving in its most striking action. No static title cards, fade-ins, or `"In this video"` / `"Hey guys"` openers. Put the searchable common noun in line 1.
   - **No CTAs** (`subscribe`, `comment below`) except non-kids `riddle` endings.
3. **Narration (`lines.json`) + Shape Sidecar:**
   - Write `lines.json` (`[{ id, text, say? }]`) in conversational spoken register (see [references/script-and-audio.md](./references/script-and-audio.md)). Put display numbers in `text` (`$2`, `50,000`) and spoken equivalents in `say` (`two dollar`, `fifty thousand`).
   - Write the matching sidecar: `TURNS.json` (`ladder`), `STORY.json` (`story`/`tale`), or `RIDDLE.json` (`riddle`).

---

## Step 3: Voice Generation & Word Alignment FIRST

Never guess line durations in scene code — voice every line first and lock `TIMING.md` to real audio lengths.

1. Check VoiceStudio (`curl -s http://127.0.0.1:3900/profiles`).
2. Generate `voice-raw/<id>.wav` → trim silence & normalize to `-16 LUFS` 24 kHz mono WAV (`voice/<id>.wav`) → transcribe with `/v1/audio/transcriptions` → align to `line.text` via `mapToScript` (`src/server/core/alignment.ts`) → write `voice/dur.json` and `voice/words.json`.
3. Verify every line transcribes cleanly and total spoken duration leaves room for **at least two 0.5–0.8s dramatic silences** before key turns/reveals.
4. Write `<filmDir>/TIMING.md` mapping every line start `t`, camera cut, and silence window to `voice/dur.json`.
5. **Last-line truncation guard:** Pick `window.DUR` so every line satisfies `start[id] + dur[id] <= window.DUR - 0.15`.

---

## Step 4: Build the Scene (Route by Style)

All pages load via `engine-kit/mango/core/render/serve.mjs` (mounts `<filmDir>` at `/@film/` while serving `/node_modules/...` and `/core/...` from `engine-kit/mango/`).

**Global page contract:**
- `window.DUR` (seconds, `<= 600`)
- `window.EV` (`[{ type: "line", id, t }, ...foleyEvents]`)
- `window.render = (t) => { ... }` — **pure function of `t` alone** (no `Date.now()`, no unseeded `Math.random()`, no frame-to-frame state mutation)
- `window.TEXTS = (t) => [{ id, text, x0, y0, x1, y1 }]` — every readable non-caption HUD label on screen at `t`
- `window.READY = true` — set **last**, after fonts/GLBs/HDRs finish loading

### Route A: `anything-3d` (Free-form Three.js)
1. Stage the kit: `bash .agents/skills/create-video/scripts/prepare_anything3d_app.sh <filmDir>`
2. Follow [references/anything-3d-contracts.md](./references/anything-3d-contracts.md) strictly:
   - Import `stage, mat, shapes, add, people, THREE` from `./app/real.js`, `studio, room, outdoor, widen, palettes` from `./app/sets.js`, and `drawCaption` from `./app/captions.js`.
   - **Responsive 720p fix:** Set `canvas { display: block; width: 100%; height: 100%; }` and call `renderer.setSize(innerWidth, innerHeight, false)` + `camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix()` right after `stage()`.
   - **`room()` sky fix:** Save `scene.background` before `room()` and restore it after if the window should show the real HDR sky.
   - **Kit compliance:** Use `mat.*`, `shapes.*`, `people.*`, and a real set/floor (no flat-color void, no raw `MeshStandardMaterial` spheres for animals/people). Check `engine-kit/cartoon-world/catalog.json` & `sheets/` for GLBs in `./app/models/`, or fetch CC0 Poly Haven GLTFs into `assets/<id>/` (crediting them in `CREDITS` and `assets.json`).
   - **Caption clear zone:** `app/captions.js` renders at `bottom: 24%` (spanning ~24%–36% from bottom). Keep the bottom 35% clear; put HUD badges/step strips in the upper third.
   - **Shadow volume:** Call `widen(scene, r)` for large sets and update `sun.target` when tracking across scenes. Lower `sun.shadow.mapSize.set(2048, 2048)` if rendering under SwiftShader.

### Route B: 2D Mango Styles (`engine-kit/mango/styles/<slug>/`)
1. Read `engine-kit/mango/guides/TECHNIQUE.md`, `styles/<slug>/STYLE.md`, then `DEMO.md` and `demo/`.
2. Copy required engine helpers from `demo/` (replacing `../..` with `/core/...` or `/styles/<slug>/...`). Self-host OFL fonts in `<filmDir>/fonts/` (`@font-face`, never link Google Fonts at render time).
3. Render burned word/line captions in the style's typography and compute `window.TEXTS(t)` accurately.

### Route C: `cartoon-world` or `blender-3d`
- Read `engine-kit/mango-world/guides/TECHNIQUE.md` (`cartoon-world`) or `engine-kit/blender/guides/TECHNIQUE.md` + `skills/INDEX.md` (`blender-3d`), plus `engine-kit/cartoon-world/catalog.json` and `sheets/`.

---

## Step 5: Visual Review Loop (Before Full Render)

1. **Export events & build captions:**
   ```sh
   node engine-kit/mango/core/render/events.mjs <filmDir> --size WxH
   ```
   Run a small `tsx` script calling `spokenCaptions(filmDir, dur, lines, "index.html", 1)` (`src/server/mango/spoken-captions.ts`) to write `words.json`, `cues.json`, `subtitles_en.srt` (or `subtitles_<lang>.srt`), and normalized `events.json` (`{ dur, ev: sounds, lines }`).
2. **Reading-time check:**
   ```sh
   node engine-kit/mango/core/render/readcheck.mjs <filmDir> --size WxH
   ```
   Fix any `BAD` label hold times (`>= max(1.5, chars/15 + 1.5)` s) or exit-code-`2` missing `window.TEXTS(t)`.
3. **Contact sheets & action strips:**
   ```sh
   node engine-kit/mango/core/render/still.mjs <filmDir> --range 0:<dur>:2.5 --size WxH
   uv run --with pillow python3 engine-kit/mango/core/render/sheet.py <filmDir>/stills/sheet.jpg <filmDir>/stills/t_*.jpg --cols 4 --w 480
   ```
   Also render `0.2s` strips (`--range a:b:0.2`) around key mechanical/character actions.
4. **Inspect the contact sheet image directly (`read_file`)** and verify:
   - Subject fills ≥1/3 frame height, clear tone contrast against background, zero clipping/cropping.
   - Bottom 35% clear of clutter behind captions; HUD readable and inside frame.
   - **Not the demo again:** ≥4 of (structure, opening, signature shot, camera path, score shape, ending) differ from the style's demo.

---

## Step 6: Audio Mix, Full Video Render & Mastering

1. **Write `mix.py`** using the 3-bus template in [references/script-and-audio.md](./references/script-and-audio.md):
   - Read **`ev_data["lines"]`** and **`ev_data["ev"]`** (never `EV`/`events`).
   - Include compressed narration, synced foley (`core.audio.sfx`), ambience bed, original ducked score (`core.audio.pluck` / `sampler` / numpy), and **2 real silences**.
2. **Render full video (24 fps):**
   ```sh
   node engine-kit/mango/core/render/video.mjs <filmDir> --fps 24 --workers 3 --size WxH --out <filmDir>/out/video.mp4
   ```
3. **Mix audio:**
   ```sh
   LIB="$PWD/engine-kit/mango" uv run --with numpy --with scipy --with soundfile --with numba python3 <filmDir>/mix.py
   ```
4. **Mux + two-pass loudnorm (`-14 LUFS`, `TP <= -1 dB`):**
   ```sh
   sh engine-kit/mango/core/render/mux.sh <filmDir>/out/video.mp4 <filmDir>/out/mix.wav <filmDir>/<slug>.mp4 24 0
   ```
   *(Use grain `0` for 3D/vector/pixel looks, `2` for painterly/textured 2D looks.)*

---

## Step 7: Final QA & Delivery

Run all checks on `<filmDir>/<slug>.mp4`:
1. **Loudness & Black Frames:**
   ```sh
   ffmpeg -nostats -i <filmDir>/<slug>.mp4 -vn -af ebur128 -f null - 2>&1 | tail -n 10
   ffmpeg -nostats -i <filmDir>/<slug>.mp4 -an -vf "blackdetect=d=0.4:pix_th=0.03" -f null - 2>&1
   ```
   Confirm integrated loudness `-15 <= I <= -13` LUFS and zero `black_start` lines.
2. **Audio Intelligibility (STT on Final Mix):** Extract 16 kHz mono WAV from `<filmDir>/<slug>.mp4` and check via VoiceStudio `/v1/audio/transcriptions` (`>= 80%` of script words heard cleanly — catches music/SFX drowning out voice).
3. **Poster & Deliverables:**
   - Render `poster.jpg` at ~35% duration (`still.mjs <filmDir> <t> --size WxH`).
   - Verify `subtitles_en.srt` (or `subtitles_<lang>.srt`), `TREATMENT.md`, `FACTS.md`, and `CREDITS` (listing Three.js, HDRIs/textures, GLB/CC0 models, fonts, VoiceStudio/TTS, and audio libraries).
   - Check no upstream sign-off leaks (`grep -rniE "upstream ?lab|opus 5\.5" <filmDir>` returns nothing outside `CREDITS`/`LICENSE`).
4. **Optional App Registration:** If the user wants the video visible inside the YT Studio web UI, adapt `.data/airplane-window-film/register_in_app.ts` (uses `probeVideo`, `evaluateQa`, `scanVideo`, `expectedInputHash`, and writes `data/videos/<uuid>/` + Postgres rows via `register.sql`).

---

## Quick Trap Checklist (From Production Reviews)

| Trap | Fix |
|---|---|
| `mix.py` reads `EV`/`events` → silent voice or missing SFX | Read `ev_data.get("lines", {})` and `ev_data.get("ev", [])` |
| Last voice line truncated by `mux.sh -shortest` | Enforce `starts[id] + dur[id] <= window.DUR - 0.15` |
| 720p (`720x1280`) output cropped to top-left | Resize `renderer` + `camera.aspect` to `innerWidth`/`innerHeight` after `stage()` |
| `room()` replaces HDR window sky with flat `#cfe2f3` | Save & restore `scene.background` around `room()` |
| `readcheck.mjs` exits `2` (`NOT CHECKED`) | Always implement `window.TEXTS(t)` with real readable HUD labels |
| Subject collides with burned captions | Keep bottom 35% clear (`captions.js` is at `bottom: 24%`) |
| `kitBypass` fails in app review | Use `mat.*`, `shapes.*`, `people.*`, and a real set/floor |
