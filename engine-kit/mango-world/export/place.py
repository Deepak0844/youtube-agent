"""Writes a place of the cartoon world for the browser kit. Run by us (npx tsx scripts/mango-world.ts), never by a film.

    place.py -- place <name> <folder>                 -> <name>.glb and <name>.json

The kit is read from engine-kit/blender/kit and not changed: in this program only, surfaces are left off (the browser
adds them by material name), and the place's library objects and lamps are written down instead of made."""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True  # leave nothing in the Blender kit
sys.path.insert(0, os.path.join(HERE, "..", "..", "blender", "kit"))
import cast  # noqa: E402
import place_datacentre  # noqa: E402
import place_space  # noqa: E402
import place_underwater  # noqa: E402
import world  # noqa: E402
from kit import Kit  # noqa: E402

cast.dress = world.dress = lambda m: m  # world holds its own copy of the name

PUTS, LAMPS = [], []


def put(self, name, x, y, turn=0.0, scale=1.0, z=0.0, paint=None, flip=False):
    PUTS.append({"name": name, "at": [x, y, z], "turn": turn, "scale": scale, "paint": paint, "flip": flip})
    return len(PUTS) - 1  # what moves it holds this number in place of the object


world.World.put = put
world.World.lamp = lambda self, at, reach=7.0: LAMPS.append(list(at))


def empty():
    for o in list(bpy.data.objects):  # Blender starts with a cube
        bpy.data.objects.remove(o)
    for m in list(bpy.data.materials):  # or the next light's copies would be named .001
        bpy.data.materials.remove(m)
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


def moved(w):
    """What the browser kit has to move or make itself. Meshes it makes are taken out of the model file."""
    out = []
    for m in w.moving:
        if isinstance(m, world.Fan):
            out.append({"kind": "fan", "put": m.top})
        elif isinstance(m, world.Pond):
            out.append({"kind": "pond", "at": blender_xyz(m.o.location), "rx": m.rx, "ry": m.ry})
            bpy.data.objects.remove(m.o)
        elif isinstance(m, world.Sea):
            out.append({"kind": "sea"})
            for o in (m.o, m.side):
                if o:
                    bpy.data.objects.remove(o)
        elif isinstance(m, world.Afloat):
            out.append({"kind": "afloat", "put": m.top, "x": m.x, "y": m.y, "turn": round(math.degrees(m.turn), 3)})
        elif isinstance(m, world.Traffic):
            out.append({"kind": "traffic", "puts": m.tops, "speed": m.speed, "flip": m.flip})
        elif isinstance(m, place_datacentre.Lamps):  # the browser makes the lamps, from the same list
            out.append({"kind": "lamps", "at": [[*map(float, p[:3]), p[3]] for p in place_datacentre.lamp_places()], "size": place_datacentre.LAMP})
            for o in m.objects:
                bpy.data.objects.remove(o)
        elif isinstance(m, place_underwater.Leave):  # the browser draws its own, from the same rule
            for o in m.objects:
                bpy.data.objects.remove(o)
        elif isinstance(m, place_space.Globe):
            out.append({"kind": "globe", "put": m.top})
        elif isinstance(m, place_datacentre.RackDoor):
            out.append({"kind": "rack-door", "name": m.o.name, "swing": place_datacentre.SWING})
    return out


def shading():
    """name -> how rough each material is and how much it shines of itself."""
    out = {}
    for m in bpy.data.materials:
        b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if b:
            out[m.name] = {"rough": round(b.inputs["Roughness"].default_value, 3), "glow": round(b.inputs["Emission Strength"].default_value, 3),
                           "shine": blender_xyz(b.inputs["Emission Color"].default_value[:3])}
    return out


def room_lights():
    """The lamps a place makes for itself (not its street lamps, not the sun): watts, as Blender has them."""
    out = []
    for o in bpy.data.objects:
        if o.type == "LIGHT" and o.data.type != "SUN":
            l = o.data
            lamp = {"kind": l.type.lower(), "at": blender_xyz(o.location), "power": round(l.energy, 3), "colour": blender_xyz(l.color)}
            if l.type == "SPOT":
                lamp.update(angle=round(math.degrees(l.spot_size), 2), blend=round(l.spot_blend, 2), way=blender_xyz(o.rotation_euler.to_matrix() @ Vector((0, 0, -1))))
            out.append(lamp)
    return out


def place(name, folder):
    info = {"surfaces": cast.SURFACES, "lights": {}}
    names = world.PLACE_LIGHTS[name]
    base = names[0]  # the light the model file is saved in, and the one the others are compared with
    for light in names:
        values = world.ALL_LIGHTS[light]
        empty()
        kit = Kit([])
        kit.place(name, light=light)
        w = kit._places[-1]
        bpy.context.view_layer.update()
        sun = next(o for o in bpy.data.objects if o.type == "LIGHT" and o.data.type == "SUN")
        to_sun = sun.matrix_world.to_quaternion() @ Vector((0, 0, 1))  # includes the fixed tilt World.sky adds
        movers = moved(w)
        here = shading()
        if light == base:
            first = here
        changed = {n: s for n, s in here.items() if s != first.get(n)}
        info["lights"][light] = {**values, "toSun": blender_xyz(to_sun), "materials": changed, "room": room_lights()}
        if light == base:
            info["moving"] = movers
            info["noShadow"] = [o.name for o in bpy.data.objects if o.type == "MESH" and not o.visible_shadow]
            info.update(puts=list(PUTS), lamps=list(LAMPS), rain=list(w.rain), low=w.low, points={k: list(map(float, v)) for k, v in w.points.items()}, sets=w.defaults)
            if w.front:  # an outdoor place: what the browser needs to cut its ground open
                back, earth = w.front
                b = next(n for n in earth.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                info["ground"] = {
                    "half": w.half, "lip": w.lip, "layers": [list(l) for l in w.layers], "sink": w.sink, "hole": world.HOLE, "stones": world.LAYERS,
                    "front": {"back": back, "name": earth.name.split(".")[0], "colour": blender_xyz(b.inputs["Base Color"].default_value[:3]), "rough": round(b.inputs["Roughness"].default_value, 3)},
                }
            if name == "beach":  # its second sheet of sand stands in for the apron: it goes when the ground is cut open
                bpy.data.objects["sand.001"].name = "apron"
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
