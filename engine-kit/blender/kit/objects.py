"""Objects a film builds for itself: one file each, obj_<name>.py. Written by the app, not by a film.

    INFO = {"colours": ["F2B21F"], "swing": None}   # swing: {"axis": "x", "closed": 0, "open": -35, "hinge": [x, y, z]}
    def make(kit):                                   # stands on z = 0, faces -Y, metres
        return [the objects it made]

A part named wheel_* turns when the thing is rolled (its axle runs along X); parts named open_* swing with open."""
import importlib.util
import os
import re

import bpy
from mathutils import Matrix, Vector

from cast import FilmError

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = re.compile(r"[a-z][a-z0-9-]{1,30}")
HEX = re.compile(r"[0-9A-Fa-f]{6}")


def _file(name):
    return os.path.join(HERE, f"obj_{name}.py")


def exists(name):
    return isinstance(name, str) and bool(NAME.fullmatch(name)) and os.path.isfile(_file(name))


def _module(name):
    before = len(bpy.data.objects)
    spec = importlib.util.spec_from_file_location(f"obj_{name}", _file(name))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if len(bpy.data.objects) != before:
        raise FilmError(f"obj_{name}.py must not make anything when it is loaded: put it in make(kit).")
    if not callable(getattr(module, "make", None)) or not isinstance(getattr(module, "INFO", None), dict):
        raise FilmError(f"obj_{name}.py must define INFO and make(kit).")
    return module


def _about(name, info):
    """INFO, checked: the colours its main parts can take and how its open_ parts swing."""
    wrong = FilmError(f'obj_{name}.py: INFO is {{"colours": [up to 6 six-digit colours], "swing": None}} or "swing": {{"axis": "x", "closed": 0, "open": 40, "hinge": [x, y, z]}}.')
    colours, swing = info.get("colours", []), info.get("swing")
    if set(info) - {"colours", "swing"} or not isinstance(colours, list) or len(colours) > 6 or not all(isinstance(c, str) and HEX.fullmatch(c) for c in colours):
        raise wrong
    if swing is None:
        return colours, None
    if not isinstance(swing, dict) or set(swing) != {"axis", "closed", "open", "hinge"} or swing["axis"] not in ("x", "y", "z"):
        raise wrong
    hinge = swing["hinge"]
    if not isinstance(hinge, (list, tuple)) or len(hinge) != 3 or not all(isinstance(v, (int, float)) for v in (*hinge, swing["closed"], swing["open"])):
        raise wrong
    return colours, {"axis": swing["axis"], "closed": swing["closed"], "open": swing["open"], "hinge": list(hinge)}


def _plain(m):
    """The same colour and shine with nothing else: no glow, no see-through, no pattern. This is what a model file holds."""
    colour, rough, metal = tuple(m.diffuse_color[:3]), 0.5, 0.0
    nodes = m.node_tree.nodes if m.node_tree else []
    b = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if b:
        colour, rough, metal = tuple(b.inputs["Base Color"].default_value[:3]), b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value
    else:
        flat = next((n for n in nodes if n.type == "EMISSION"), None)
        if flat:
            colour = tuple(flat.inputs["Color"].default_value[:3])
    name = m.name.split(".")[0]
    m.name = "was"
    new = bpy.data.materials.new(name)
    b = next(n for n in new.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*colour, 1)
    b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = rough, metal
    return new


def load(kit, name):
    """Runs the object's file and gives (its parts, its catalogue entry).

    Each part becomes a mesh of its own with its turn and size worked into the points, keeping only its place, so that a
    wheel turns about its own centre and an open_ part swings about the hinge."""
    module = _module(name)
    before = set(bpy.data.objects)
    made = module.make(kit)
    parts = list(dict.fromkeys(made)) if isinstance(made, (list, tuple)) else []
    if not parts or not all(isinstance(o, bpy.types.Object) and o.type in ("MESH", "CURVE") for o in parts):
        raise FilmError(f"obj_{name}.py: make(kit) must return the list of objects it made with kit.box, cyl, ball, tube or from_bm.")
    for o in parts:
        if o.name not in kit.scene.collection.objects:
            kit.scene.collection.objects.link(o)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    ready, paints = [], {}
    for o in parts:  # every part is read before any is removed: one may be the parent of another
        mesh = bpy.data.meshes.new_from_object(o.evaluated_get(deps), preserve_all_data_layers=True, depsgraph=deps)
        for i, slot in enumerate(o.material_slots):
            if slot.material:
                if slot.material not in paints:
                    paints[slot.material] = _plain(slot.material)
                mesh.materials[i] = paints[slot.material]
        world = o.matrix_world.copy()
        shape = world.to_3x3().to_4x4()
        mesh.transform(shape)
        if shape.determinant() < 0:
            mesh.flip_normals()
        ready.append((re.sub(r"[^A-Za-z0-9_.-]", "_", o.name)[:50], mesh, world.translation.copy()))
    for o in [o for o in bpy.data.objects if o not in before]:  # also what make() made and did not return
        bpy.data.objects.remove(o)
    out = []
    for part, mesh, at in ready:
        if part.startswith("wheel") and at.length < 1e-6 and mesh.vertices:  # made from points: turn about its middle
            at = sum((v.co for v in mesh.vertices), Vector()) / len(mesh.vertices)
            mesh.transform(Matrix.Translation(-at))
        o = bpy.data.objects.new(part, mesh)
        kit.scene.collection.objects.link(o)
        o.location = at
        out.append(o)
    colours, swing = _about(name, module.INFO)
    opening = any(o.name.startswith("open_") for o in out)
    if opening != (swing is not None):
        raise FilmError(f'obj_{name}.py: parts named open_ and INFO "swing" go together; give both or neither.')
    corners = [Matrix.Translation(o.location) @ Vector(c) for o in out for c in o.bound_box]
    size = [round(max(c[i] for c in corners) - min(c[i] for c in corners), 2) for i in range(3)]
    entry = {"size": size, "colours": colours, "wheels": any(o.name.startswith("wheel") for o in out), "opens": swing is not None, "reaches": False, "swing": swing}
    return out, entry
