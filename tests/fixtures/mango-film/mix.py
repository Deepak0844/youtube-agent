"""Test film sound: a soft tone bed plus the two events of events.json, written to out/mix.wav."""
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.environ["LIB"])
import numpy as np, soundfile as sf
from core.audio.sfx import SR, t_, add, whoosh, ding

J = json.load(open(os.path.join(HERE, "events.json")))
bus = np.zeros((int(J["dur"] * SR), 2))
bed = 0.05 * np.sin(2 * np.pi * 220 * t_(J["dur"]))
bus += np.stack([bed, bed], axis=1)
for e in J["ev"]:
    add(bus, {"whoosh": whoosh, "ding": ding}[e["type"]](), e["t"], 0.5)
os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
sf.write(os.path.join(HERE, "out", "mix.wav"), np.clip(bus, -0.9, 0.9), SR)
