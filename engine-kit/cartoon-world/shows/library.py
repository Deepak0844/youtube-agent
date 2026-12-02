"""Picture sheets of the library, one object for each second. `npm run cartoon-world -- sheet library-people` (or
-vehicles, -plants, -buildings, -things); GROUP is put on top by that command."""
import json
import math
import os

from hero import ground

with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "world", "catalog.json"), encoding="utf-8") as _f:
    CATALOG = json.load(_f)

CELLS = []  # (words, a picture: what is shown and how it is seen)
if GROUP == "people":
    WHO = [n for n in CATALOG["people"] if n != "hero"]
    MORE = {"grandmother": ("sit", 0.75, 50), "worker": ("hammer", 0.12, 30), "shopkeeper": ("point", 0.7, 10), "child": ("happy", 0.6, 10), "farmer": ("dig", 0.55, 60)}
    for n in WHO:
        CELLS += [(n, dict(who=n, move="stand", at=0.4, turn=14)), (f"{n}, face", dict(who=n, move="stand", at=0.4, turn=12, close=True, mood="happy" if n != "farmer" else "worried")),
                  (f"{n}, walks", dict(who=n, move="walk", at=0.04, turn=60)), (f"{n}, {MORE[n][0]}", dict(who=n, move=MORE[n][0], at=MORE[n][1], turn=MORE[n][2])), ]
    CELLS += [("together", dict(all=True)), ("from behind", dict(all=True, turn=180))]
else:
    for n, o in CATALOG["objects"].items():
        if o["group"] == GROUP:
            CELLS.append((n, dict(thing=n, turn=-34)))
            if GROUP == "vehicles":
                CELLS.append((f"{n}, colour 2", dict(thing=n, turn=-150 if n != "drill-lorry" else -34, colour=1, open=1.0 if o["opens"] else None, reach=1.5 if o["reaches"] else None)))
            if GROUP == "buildings" and o["opens"]:
                CELLS.append((f"{n}, open", dict(thing=n, turn=-20, colour=1, open=1.0)))
    if GROUP == "things":
        CELLS = [c for c in CELLS if c[0] not in ("hammer",)]
        CELLS += [("hammer", dict(thing="hammer", turn=-34))]
CELLS = CELLS[:24]
DUR = float(len(CELLS))
EV = []
TEXTS = [{"id": f"c{i}", "text": c[0], "style": "label", "t0": float(i), "t1": i + 1.0} for i, c in enumerate(CELLS)]
S = {}


def build(kit):
    ground(kit)
    S["people"] = {n: kit.person(n) for n in (CATALOG["people"] if GROUP == "people" else ["hero", "worker"])}
    S["things"] = {}
    for _, c in CELLS:
        for n in (c.get("thing"), c.get("hold")):
            if n:
                paint = (CATALOG["objects"][n]["colours"] or [None])[0 if not c.get("colour") else c["colour"]] if n == c.get("thing") and c.get("colour") else None
                S["things"][n, c.get("colour", 0)] = kit.add(n, colour=paint)
    for i in range(len(CELLS)):
        kit.label(f"c{i}", 0, 0.84 if GROUP == "people" else 0.49)


def update(t, kit):
    i = min(int(t), len(CELLS) - 1)
    c = CELLS[i][1]
    for p in S["people"].values():
        p.set(0.0, show=False)
    for x in S["things"].values():
        x.set(show=False)
    a = math.radians(c.get("turn", 14))
    if c.get("all"):
        for k, p in enumerate(S["people"].values()):
            p.set(0.4, at=(-1.5 + 0.6 * k, 0.12 * (k % 2), 0), moves=[(0, "wave" if k == 3 else "stand")])
        wide, high, mid = 3.9, 1.8, 0.85
    elif c.get("who"):
        p = S["people"][c["who"]]
        held = S["things"].get((c.get("hold"), 0))
        if held:
            held.set()
        p.set(c["at"], moves=[(0, c["move"])], mood=c.get("mood", "happy"), hold=held)
        wide, mid = (0.60 * p.scale ** 0.5, 1.44 * p.scale) if c.get("close") else (1.35, 0.92)
        high = 0
    else:
        o, x = CATALOG["objects"][c["thing"]], S["things"][c["thing"], c.get("colour", 0)]
        hang = o["size"][2] if o.get("hangs") else 0
        x.set(at=(0, 0, hang), **{k: c[k] for k in ("open", "reach") if c.get(k) is not None})
        w, d, high = o["size"]
        wide = abs(w * math.cos(a)) + abs(d * math.sin(a))
        mid = high / 2
        if GROUP in ("vehicles", "buildings") and high > 1.0:  # somebody beside it, to show how big it is
            side = 1 if math.sin(a) <= 0 else -1
            S["people"]["hero"].set(0.4, at=(math.cos(a) * (wide / 2 + 0.45) , math.sin(a) * (wide / 2 + 0.45), 0), turn=math.degrees(a))
            wide += 2.0
        if c.get("open") and GROUP == "buildings":
            wide *= 1.5
        wide = max(wide * 1.16, 0.2)
    d = max(wide / 0.405, high / 0.72 * 1.5)
    if c.get("thing"):  # the sheet shows only the middle of these pictures
        d = max(wide / 0.405 * 0.92, high / 0.72 * 2.55) + o["size"][1] * 0.30
    kit.look((math.sin(a) * d, -math.cos(a) * d, mid + d * (0.06 if c.get("who") or c.get("all") else 0.16)), (0, 0, mid))
