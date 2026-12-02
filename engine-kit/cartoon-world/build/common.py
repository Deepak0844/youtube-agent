"""Shared parts of the scripts that make the cartoon world's models. Run by us (npm run cartoon-world -- build), never by
a film. Units are metres, Z is up, everything faces -Y."""
import math
import os

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models")


def lin(h):
    return tuple((v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)))


_mats = {}


def mat(name, colour, rough=0.65, metal=0.0):
    """One material for each name and colour. A film may recolour an object's "main" material."""
    if (name, colour) not in _mats:
        m = bpy.data.materials.new(name)
        b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        b.inputs["Base Color"].default_value = (*lin(colour), 1)
        b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = rough, metal
        _mats[name, colour] = m
    return _mats[name, colour]


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 24
    _mats.clear()


def finish(name, bm, material, smooth=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def add_ball(bm, at, size, turn=None, sub=3):
    size = size if isinstance(size, tuple) else (size,) * 3
    new = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1)["verts"]
    for v in new:
        c = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
        v.co = (turn @ c if turn else c) + Vector(at)
    return new


def add_loft(bm, points, radii, seg=20, across=(1, 0, 0), square=2.0):
    """A closed tube through `points`. Each radius is a number or (across, deep). square > 2 makes the section boxier."""
    pts = [Vector(p) for p in points]
    rings = []
    for i, p in enumerate(pts):
        along = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        a = Vector(across) - along * along.dot(Vector(across))
        a = a.normalized() if a.length > 1e-4 else along.orthogonal().normalized()
        b = along.cross(a)
        ra, rb = radii[i] if isinstance(radii[i], tuple) else (radii[i],) * 2
        ring = []
        for k in range(seg):
            c, s = math.cos(math.tau * k / seg), math.sin(math.tau * k / seg)
            ring.append(bm.verts.new(p + a * ra * math.copysign(abs(c) ** (2 / square), c) + b * rb * math.copysign(abs(s) ** (2 / square), s)))
        rings.append(ring)
    for r, q in zip(rings, rings[1:]):
        for k in range(seg):
            bm.faces.new((r[k], r[(k + 1) % seg], q[(k + 1) % seg], q[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    return [v for r in rings for v in r]


def add_capsule(bm, points, radii, seg=14, across=(1, 0, 0)):
    """A loft with round ends."""
    pts = [Vector(p) for p in points]
    radii = [r if isinstance(r, (int, float)) else max(r) for r in radii]
    add_loft(bm, pts, radii, seg, across)
    add_ball(bm, pts[0], radii[0], sub=2)
    add_ball(bm, pts[-1], radii[-1], sub=2)


def melt(o, voxel, smooth=4, faces=None):
    """Joins overlapping solids into one soft skin, then thins it to about `faces` triangles."""
    r = o.modifiers.new("melt", "REMESH")
    r.mode, r.voxel_size, r.use_smooth_shade = "VOXEL", voxel, True
    if smooth:
        s = o.modifiers.new("soft", "SMOOTH")
        s.factor, s.iterations = 0.5, smooth
    bake_modifiers(o)
    if faces and len(o.data.polygons) * 2 > faces:
        d = o.modifiers.new("thin", "DECIMATE")
        d.ratio = faces / (len(o.data.polygons) * 2)
        bake_modifiers(o)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def bake_modifiers(o):
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(deps))
    old = o.data
    o.modifiers.clear()
    o.data = me
    bpy.data.meshes.remove(old)


def tree_of(o):
    return BVHTree.FromObject(o, bpy.context.evaluated_depsgraph_get())


def front(tree, x, z, out=0.0):
    """The point on a surface straight behind (x, z) as seen from the front, moved out by `out`."""
    hit, normal, _, _ = tree.ray_cast(Vector((x, -2, z)), Vector((0, 1, 0)))
    return hit + normal * out


def save(name, animated=False):
    os.makedirs(MODELS, exist_ok=True)
    path = os.path.join(MODELS, f"{name}.glb")
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", export_apply=not animated, export_yup=True, export_texcoords=bool(bpy.data.images), export_cameras=False, export_lights=False,
        export_animations=animated, export_animation_mode="ACTIONS", export_force_sampling=True, export_optimize_animation_size=True, export_optimize_animation_keep_anim_armature=False, export_frame_range=False, export_anim_slide_to_zero=True,
    )
    print(f"made {name}.glb {os.path.getsize(path) // 1024} KB", flush=True)
