"""The app places the narration. bed.py, if the film has one, adds music and hits. The film does not edit this file."""
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.environ["LIB"])
import numpy as np
import soundfile as sf
from core.audio.sfx import SR, add


def mono(path):
    data, sr = sf.read(path, always_2d=True, dtype="float32")
    x = data.mean(axis=1)
    if sr == SR:
        return x
    n = int(round(len(x) * SR / sr))
    return np.interp(np.linspace(0, len(x), n, endpoint=False), np.arange(len(x)), x).astype(np.float32)


J = json.load(open(os.path.join(HERE, "events.json"), encoding="utf-8"))
dur = float(J["dur"])
bus = np.zeros((int(round(dur * SR)), 2), dtype=np.float32)
peak = 0.0
for lid, t0 in (J.get("lines") or {}).items():
    src = os.path.join(HERE, "voice", f"{lid}.wav")
    if not os.path.isfile(src):
        raise SystemExit(f"voice is silent: missing voice/{lid}.wav")
    x = mono(src)
    peak = max(peak, float(np.max(np.abs(x))) if len(x) else 0.0)
    add(bus, x, float(t0), 0.9)
if peak < 1e-4:
    raise SystemExit("voice is silent: the narration files have no sound")

bed = os.path.join(HERE, "bed.py")
if os.path.isfile(bed):
    spec = importlib.util.spec_from_file_location("bed", bed)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    made = np.asarray(mod.bed(dur), dtype=np.float32).reshape(-1)
    add(bus, made, 0, 0.35)

os.makedirs(os.path.join(HERE, "out"), exist_ok=True)
sf.write(os.path.join(HERE, "out", "mix.wav"), np.clip(bus, -0.98, 0.98), SR, subtype="PCM_16")
