# Script Shapes, VoiceStudio & Audio Mix Reference

## 1. Script Shapes & Sidecar Schemas

All files live in `<filmDir>/` (recommended workspace: `.data/<slug>-film/`).

### `lines.json` (required for all voiced films)
```json
[
  {
    "id": "n01",
    "text": "You bought a $2 product, yet it crossed the world at almost zero cost. How?",
    "say": "You bought a two dollar product, yet it crossed the world at almost zero cost. How?"
  },
  {
    "id": "n02",
    "text": "If you mail one item in cardboard, you have a parcel."
  }
]
```
- `text`: exact string shown in captions and `.srt` (use digits like `$2`, `50,000`, `1956`, `97%`).
- `say` (optional): spoken-friendly form for TTS when numbers, symbols, or abbreviations would mispronounce.
- **Spoken register:**
  - **English (`en`)**: American English, conversational ("tell it to a friend"), contractions (`it's`, `don't`), short words a 12-year-old knows, ≤18 words per line, one idea per line, punctuation where a speaker breathes.
  - **Tamil (`ta`)**: Spoken home Tamil (பேச்சுத் தமிழ் — e.g. `இருந்துச்சு`, `போயிட்டாரு`, `பாத்தான்`), never formal literary Tamil (செந்தமிழ்). Avoid `கமெண்ட்` / CTA bait.
- **Hook (Line 1):** Tease the surprising result or stakes and include the topic's common search noun in the first 3 seconds. No `"In this video"`, `"Hey guys"`, or subscribe/comment CTAs (except `riddle` non-kids ending).

### `FACTS.md`
Required whenever the video states real-world facts or numbers:
```markdown
# Facts: <Topic>

- <claim> | <sourced | calculated | typical> | <source URL(s)> | <short note>

Gaps: <what could not be confirmed and was avoided>
```

### `TURNS.json` (`shape: "ladder"`)
```json
{
  "turns": [
    { "line": "n03", "problem": "Concrete failure of previous version.", "fix": "One concrete fix that triggers the next problem." }
  ],
  "payoff": "Name of the real system/object"
}
```
- 4–8 turns for 30–90s films (2 turns for 12–18s quick hooks).
- Each `"line"` points to the `lines.json` id where that turn's problem begins, in strict narration order, after line 1.

### `STORY.json` (`shape: "story"` or `"tale"`)
- `story` (kids): `{ "character": "...", "problem": "...", "moral": "..." }` (lines 8–14 words, `<= 22` max).
- `tale` (genre story): `{ "character": "...", "problem": "...", "ending": "..." }`.

### `RIDDLE.json` (`shape: "riddle"`)
- `{ "question": "n01", "reveal": "n04", "ask": "n06", "answer": "...", "forChildren": false }`
- Leave ~2 seconds of quiet before `reveal`, never show/say `answer` before `reveal`.

---

## 2. Voice Generation & Alignment (VoiceStudio)

VoiceStudio runs locally at `http://127.0.0.1:3900` (check `GET /profiles` first; see `src/server/providers/voice/voicestudio.ts` and `.data/airplane-window-film/voice_gen.ts`).

### Per-Line Flow (modelled on `.data/airplane-window-film/voice_gen.ts`)
1. `POST http://127.0.0.1:3900/v1/audio/speech` with JSON `{ "model": "tts-1", "input": line.say ?? line.text, "voice": "<profile>", "response_format": "wav", "language": "<en|ta>" }` → save to `voice-raw/<id>.wav`.
2. Trim silence & level to **-16 LUFS** at **24 kHz mono PCM WAV** (`voice/<id>.wav`):
   - Measure integrated loudness (`ebur128` for `>= 1s`, `volumedetect` for `< 1s`), compute `gain = -16 - db`, apply:
   - `volume=${gain}dB,alimiter=limit=0.84:level=false,aresample=24000,silenceremove=start_periods=1:start_threshold=-34dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-34dB:start_silence=0.05,areverse`
3. Transcribe `voice/<id>.wav` via `POST http://127.0.0.1:3900/v1/audio/transcriptions` (`model=default`, `response_format=verbose_json`, `timestamp_granularities[]=word`, `language=<en|ta>`).
4. Align recognized timestamps onto `line.text` words using `mapToScript` (`src/server/core/alignment.ts`) — script spelling always wins over ASR spelling.
5. Write `voice/dur.json` (`{ [id]: seconds }`) and `voice/words.json` (`{ [id]: [{ word, startS, endS }] }`).

### Generating `words.json`, `cues.json`, and Normalized `events.json`
After `node engine-kit/mango/core/render/events.mjs <filmDir> --size WxH` writes raw `{ dur, ev }`:
1. Separate `ev` into `lines: Record<string, number>` (from `{ type: "line", id, t }`) and `sounds` (everything else).
2. Assert every line id exists and `lines[id] + durations[id] <= dur - 0.15`.
3. Call `spokenCaptions(filmDir, dur, lines, "index.html", 1)` (`src/server/mango/spoken-captions.ts`) → write:
   - `events.json`: `{ dur, ev: sounds, lines }`
   - `words.json`: `spoken.words`
   - `cues.json`: `spoken.cues`
   - `subtitles_en.srt` (or `subtitles_<lang>.srt` since captions are burned in) via `core/render/srt.py` or equivalent.

---

## 3. Audio Mix (`mix.py`) Contract

Always read **`ev_data.get("lines", {})`** for narration starts and **`ev_data.get("ev", [])`** for sound effects (never `EV` or `events`):

```python
import json, os, sys
import numpy as np
import soundfile as sf

sys.path.insert(0, os.environ["LIB"])
from core.audio import sfx, pluck

SR = sfx.SR
HERE = os.path.dirname(os.path.abspath(__file__))
ev_data = json.load(open(os.path.join(HERE, "events.json"), encoding="utf-8"))
dur = float(ev_data["dur"])
events = ev_data.get("ev", [])
line_starts = ev_data.get("lines", {})
n_samples = int(round(dur * SR))

voice_bus = np.zeros((n_samples, 2), dtype=np.float32)
sfx_bus = np.zeros((n_samples, 2), dtype=np.float32)
music_bus = np.zeros((n_samples, 2), dtype=np.float32)
```

- **Voice bus:** Read `voice/<id>.wav`, resample if `sr != 48000`, `sfx.compress(data, thr=0.22, ratio=3.4)`, `sfx.norm(data, 0.80)`, place at `t0`, build `voice_mask` for ducking (`duck_gain = 1.0 - 0.65 * np.clip(sfx.lp(voice_mask, 6.5, o=2), 0.0, 1.0)`).
- **Ambience + 2 real silences:** Fade ambience & music down (`~0.03–0.06` gain over `80 ms`) across two 0.5–0.8 s dramatic pauses before key turns, letting the first foley hit after silence punch through.
- **Foley (`core.audio.sfx`):** `click`, `clack`, `crash`, `whoosh`, `creak`, `thump`, `step`, `ding`, `pop`, `quindar`, `rumble`, `ignite`, `roar`, `heartbeat`, `noise`, `brown`, `bp`/`lp`/`hp`, `env_exp`, `add(buf, x, at, gain, pan)`.
- **Score (`core.audio.pluck` / `sampler` / numpy):** Match the topic's mood (avoid generic piano+strings). Duck `music_bus` by `duck_gain * amb_env`.
- **Master:** Sum buses, apply `sfx.limit(ch, ceil=0.88, look=0.005)`, write `out/mix.wav` (`PCM_16`, 48 kHz stereo).
- **Run `mix.py`** with `LIB="$PWD/engine-kit/mango"` using `uv run --with numpy --with scipy --with soundfile --with numba python3 <filmDir>/mix.py` (or `engine-kit/mango/.venv/bin/python` if installed).
- **Mux & Loudnorm:** `sh engine-kit/mango/core/render/mux.sh <filmDir>/out/video.mp4 <filmDir>/out/mix.wav <filmDir>/<slug>.mp4 24 [grain]` (`grain=0` for crisp 3D/vector/pixel, `2` for painterly).
