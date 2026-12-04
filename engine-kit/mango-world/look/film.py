"""The street look test for the Blender kit. index.html draws the same shot from the same shot.json."""
import json
import os

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "shot.json"), encoding="utf-8") as f:
    S = json.load(f)

DUR, EV, TEXTS = S["dur"], [], []
made = {}


def camera(kit, t):
    keys = S["camera"]
    i = max([k for k, key in enumerate(keys) if key[0] <= t] or [0])
    a, b = keys[i], keys[min(i + 1, len(keys) - 1)]
    w = kit.ease((t - a[0]) / (b[0] - a[0])) if b[0] > a[0] else 0.0
    mix = lambda p, q: [x + (y - x) * w for x, y in zip(p, q)]
    return mix(a[1], b[1]), mix(a[2], b[2]), a[3] + (b[3] - a[3]) * w


def build(kit):
    kit.place(S["place"], light=S["light"], cut=S["cut"])
    kit.ground(S["layers"], S["holes"])
    w = S["water"]
    made["water"] = kit.water(*w["box"], waves=w["waves"], deep=w["deep"])
    made["hero"] = kit.person("hero")
    made["auto"] = kit.add("auto", colour=S["auto"]["colour"])


def update(t, kit):
    position, target, blur = camera(kit, t)
    kit.look(position, target, blur)
    h = S["hero"]
    mood = [m for at, m in h["moods"] if at <= t][-1]
    looking = h["looks"][0] <= t < h["looks"][1]
    made["hero"].set(t, path=h["path"], moves=h["moves"], mood=mood, look=position if looking else None)
    at, rolled, turn = kit.travel(S["auto"]["path"], t)
    made["auto"].set(at=at, rolled=rolled, turn=turn)
    made["water"].set(t)
