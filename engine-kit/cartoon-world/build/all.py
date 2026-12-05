"""Makes the models: all of them, or the ones named after "--". Also writes what the catalogue says about each object."""
import json
import os
import sys

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import animal  # noqa: E402
import buildings  # noqa: E402
import globe  # noqa: E402
import outfits  # noqa: E402
import people  # noqa: E402
import person  # noqa: E402
import places  # noqa: E402
import plants  # noqa: E402
import street  # noqa: E402
import things  # noqa: E402
import vehicles  # noqa: E402
from pieces import computer, engine, water  # noqa: E402
from common import MODELS, clear  # noqa: E402

CATALOG = os.path.join(HERE, "..", "catalog.json")
PEOPLE = {**person.PEOPLE, **people.PEOPLE}
OBJECTS = [street, vehicles, plants, buildings, things, places, globe]
MAKERS = {**{f"person-{n}": f for n, f in PEOPLE.items()}, **{n: f for m in OBJECTS for n, f in m.MAKERS.items()}}
INFO = {n: i for m in OBJECTS for n, i in m.INFO.items()}
PIECE_MODULES = [water, computer, engine]
MAKERS.update({n: f for m in PIECE_MODULES for n, f in m.MAKERS.items()})
MAKERS.update(outfits.MAKERS)
MAKERS.update(animal.MAKERS)
PIECES = {n: p for m in PIECE_MODULES for n, p in m.PIECES.items()}
OUTFITS = {"hero": ["everyday", "work", "rain", "diver", "astronaut"]}


def size():
    """Across, deep and high, with every moving part as it is stored."""
    bpy.context.view_layer.update()
    at = [o.matrix_world @ Vector(v.co) for o in bpy.data.objects if o.type == "MESH" for v in o.data.vertices]
    return [round(max(p[i] for p in at) - min(p[i] for p in at), 2) for i in range(3)]


def note(name):
    with open(CATALOG, encoding="utf-8") as f:
        c = json.load(f)
    if name in INFO:
        parts = [o.name for o in bpy.data.objects if o.type == "MESH"]
        has = lambda start: any(p.startswith(start) for p in parts)
        c["objects"][name] = {"group": "", "file": f"{name}.glb", "size": size(), "colours": [], "wheels": has("wheel"), "opens": has("open_"), "reaches": has("reach_"), **INFO[name]}
    c["people"] = {n: {"file": f"person-{n}.glb", "outfits": OUTFITS.get(n, ["everyday"]), **({"files": outfits.FILES[n]} if n in outfits.FILES else {}), **({"scale": people.SCALE[n]} if n in people.SCALE else {})} for n in PEOPLE if os.path.isfile(os.path.join(MODELS, f"person-{n}.glb"))}
    c["objects"] = {n: c["objects"][n] for n in MAKERS if n in c["objects"]}
    c["pieces"] = {n: p for n, p in PIECES.items() if os.path.isfile(os.path.join(MODELS, p["file"]))}
    had = c.get("animals", {})
    c["animals"] = {n: animal.INFO.get(n, had.get(n)) for n in animal.ANIMALS if os.path.isfile(os.path.join(MODELS, f"animal-{n}.glb")) and (n in animal.INFO or n in had)}
    c.update(animal.LISTS)
    one = lambda v: json.dumps(v, ensure_ascii=False)
    rows = lambda d: "{\n" + ",\n".join(f"    {one(k)}: {one(v)}" for k, v in d.items()) + "\n  }"
    with open(CATALOG, "w", encoding="utf-8") as f:
        f.write("{\n" + ",\n".join(f"  {one(k)}: {rows(v) if isinstance(v, dict) else one(v)}" for k, v in c.items()) + "\n}\n")


wanted = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
for name in wanted or MAKERS:
    if name not in MAKERS:
        raise SystemExit(f"no such model: {name}. There are: {', '.join(MAKERS)}")
    clear()
    MAKERS[name]()
    note(name)
