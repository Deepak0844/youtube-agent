"""The demo's sound: the voice at its LINES starts, rain behind it, and a sound at each event of events.json.
Writes out/mix.wav."""
import json
import os
import sys
import wave

import numpy as np

sys.path.insert(0, os.environ["LIB"])
from core.audio import sfx  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 48000
with open(os.path.join(HERE, "events.json"), encoding="utf-8") as f:
    data = json.load(f)
mix = np.zeros((int(data["dur"] * SR), 2), dtype=np.float32)
mix += (sfx.lp(sfx.noise(data["dur"]), 2500) * 0.03)[:len(mix), None]
for line, at in (data.get("lines") or {}).items():
    path = os.path.join(HERE, "voice", f"{line}.wav")
    if os.path.isfile(path):  # the demo has no recorded voice
        with wave.open(path, "rb") as w:
            raw = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
            raw = raw.reshape(-1, w.getnchannels()).mean(axis=1)
            sfx.add(mix, np.interp(np.arange(0, len(raw), w.getframerate() / SR), np.arange(len(raw)), raw).astype(np.float32), at, 1.0, 0.0)
make = {"whoosh": lambda: sfx.whoosh(0.6, 0.5), "pop": lambda: sfx.pop(0.6), "ding": lambda: sfx.ding(0.7), "thump": lambda: sfx.thump(0.7, 70)}
for e in data["ev"]:
    if e["type"] in make:
        sfx.add(mix, make[e["type"]](), e["t"], 0.8, 0.0)
mix = sfx.limit(mix, 0.9, 0.005)
os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
with wave.open(os.path.join(HERE, "out", "mix.wav"), "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((np.clip(mix, -1, 1) * 32767).astype(np.int16).tobytes())
