"""Writes a place of the cartoon world for the browser kit. Run by us (npx tsx scripts/mango-world.ts), never by a film.

    place.py -- place <name> <folder>                 -> <name>.glb and <name>.json

The kit is read from engine-kit/blender/kit and not changed: in this program only, surfaces are left off (the browser
adds them by material name), and the place's library objects and lamps are written down instead of made."""
import json
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True  # leave nothing in the Blender kit
sys.path.insert(0, os.path.join(HERE, "..", "..", "blender", "kit"))
import cast  # noqa: E402
import world  # noqa: E402
from kit import Kit  # noqa: E402

cast.dress = world.dress = lambda m: m  # world holds its own copy of the name

PUTS, LAMPS = [], []


def put(self, name, x, y, turn=0.0, scale=1.0, z=0.0, paint=None, flip=False):
    PUTS.append({"name": name, "at": [x, y, z], "turn": turn, "scale": scale, "paint": paint, "flip": flip})


world.World.put = put
world.World.lamp = lambda self, at, reach=7.0: LAMPS.append(list(at))


def empty():
    for o in list(bpy.data.objects):  # Blender starts with a cube
        bpy.data.objects.remove(o)
    PUTS.clear()
    LAMPS.clear()


def save(path, only=None):
    """The settings of cartoon-world/build/common.py:save, without animations."""
    if only is not None:
        bpy.ops.object.select_all(action="DESELECT")
        for o in only:
            o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_apply=True, export_yup=True, export_texcoords=False,
                              export_cameras=False, export_lights=False, export_animations=False, use_selection=only is not None)


def blender_xyz(v):
    return [round(float(c), 4) for c in v]


def place(name, folder):
    info = {"surfaces": cast.SURFACES, "lights": {}}
    for light, values in world.LIGHTS.items():
        empty()
        kit = Kit([])
        kit.place(name, light=light)
        w = kit._places[-1]
        bpy.context.view_layer.update()
        sun = next(o for o in bpy.data.objects if o.type == "LIGHT" and o.data.type == "SUN")
        to_sun = sun.matrix_world.to_quaternion() @ Vector((0, 0, 1))  # includes the fixed tilt World.sky adds
        info["lights"][light] = {**values, "toSun": blender_xyz(to_sun)}
        if light == "sunny":
            info.update(puts=list(PUTS), lamps=list(LAMPS), rain=list(w.rain), low=w.low)
            if w.front:  # an outdoor place: what the browser needs to cut its ground open
                back, earth = w.front
                b = next(n for n in earth.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                info["ground"] = {
                    "half": w.half, "lip": w.lip, "layers": [list(l) for l in w.layers], "sink": w.sink, "hole": world.HOLE, "stones": world.LAYERS,
                    "front": {"back": back, "name": earth.name.split(".")[0], "colour": blender_xyz(b.inputs["Base Color"].default_value[:3]), "rough": round(b.inputs["Roughness"].default_value, 3)},
                }
            save(os.path.join(folder, f"{name}.glb"))
        for rain in (m for m in w.moving if isinstance(m, world.Rain)):
            v = rain.drops.data.vertices
            # each streak is one quad, four times, one above the other
            info["drops"] = [blender_xyz(((v[i].co.x + v[i + 1].co.x) / 2, v[i].co.y, v[i].co.z, v[i + 2].co.z - v[i].co.z)) for i in range(0, len(v), 16)]
            info["rings"] = [blender_xyz((*o.location, start, every)) for o, start, every in rain.rings]
    with open(os.path.join(folder, f"{name}.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, separators=(",", ":"))


mode, what, out = sys.argv[sys.argv.index("--") + 1:]
os.makedirs(out, exist_ok=True)
assert mode == "place", mode
place(what, out)
print(f"RESULT ok {mode}")
