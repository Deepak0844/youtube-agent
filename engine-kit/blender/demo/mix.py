"""The demo's sound: a low hum while the oven runs, and a sound at each event of events.json. Writes out/mix.wav."""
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
t = np.arange(len(mix)) / SR
mix += (0.02 * np.sin(2 * np.pi * 100 * t) * np.clip((t - 5) / 1.5, 0, 1))[:, None]
make = {"whoosh": lambda: sfx.whoosh(0.6, 0.5), "pop": lambda: sfx.pop(0.6), "ding": lambda: sfx.ding(0.7), "hum": lambda: sfx.rumble(1.5, 0.3)}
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
