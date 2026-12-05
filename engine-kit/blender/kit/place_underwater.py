"""Under the sea: sand, rocks, coral and kelp, seen through the water. The seabed in front is at z = 0.

Two lights: "shallow" (bright water, rays of sun from the surface) and "deep" (dark blue, with a cable lying on the
seabed along x at y 3). The browser side is engine-kit/mango-world/kit/places/underwater.js."""
import math
import random

import bmesh
import bpy
from mathutils import Vector, noise

import place_rules as R
from cast import lin

LIGHTS = {
    "shallow": {"sun": (4.2, "FFF6E0", 72, -20, 6.0), "fill": ("6CCFDC", 0.7), "sky": ("2A93AE", "3FB4C9", "B5EEF3"), "clouds": (1.0, 1.0, "FFFFFF"), "glow": 0.0, "wet": 0.0, "fog": ("2A93AE", 0.028)},
    "deep": {"sun": (1.8, "7FB0E8", 72, -20, 10.0), "fill": ("2A5E92", 1.0), "sky": ("0A2643", "103A60", "2A6596"), "clouds": (1.0, 1.0, "FFFFFF"), "glow": 0.6, "wet": 0.0, "fog": ("0E3050", 0.05)},
}
CABLE = 0.08  # the cable's radius


def fog(w):
    """The water itself, a box of it round the place: everything fades into its colour with distance. Not the whole
    world: the sun's light would never get through that."""
    import world as W
    colour, density = w.light["fog"]
    m = bpy.data.materials.new("water_volume")
    t = m.node_tree
    t.nodes.clear()
    out, v = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeVolumePrincipled")
    v.inputs["Color"].default_value = (*lin(colour), 1)
    v.inputs["Density"].default_value = density
    t.links.new(v.outputs[0], out.inputs["Volume"])
    o = W.slab(w, "water_volume", -45, 45, -25, 70, -1.0, R.SURFACE, m)
    o.visible_shadow = False
    w.moving.append(Leave([o]))


def blob(w, name, at, r, squash, material, seed, rough=0.45, subdivisions=2):
    """A rounded lump: a rock, a sponge, a brain coral."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=r)
    for v in bm.verts:
        n = noise.noise(v.co / r * 1.3 + Vector((seed * 3.1, seed, 0)))
        v.co = Vector((v.co.x, v.co.y, v.co.z * squash)) * (1 + rough * n)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.parent, o.location = w.root, at
    return o


def ribbon(w, name, x, y, high, width, sway, material, seed):
    """A blade of kelp: a strip standing up from the seabed, waving a little along its height."""
    import world as W
    n, verts = 14, []
    z0 = R.seabed_height(x, y) - 0.05
    for i in range(n + 1):
        u = i / n
        dx = sway * math.sin(u * 2.6 + seed) * u
        half = width * (0.5 - 0.35 * u)
        verts += [(x + dx - half, y + 0.02 * math.sin(seed + u * 5), z0 + high * u), (x + dx + half, y + 0.02 * math.sin(seed + u * 5), z0 + high * u)]
    return W.mesh(w, name, verts, [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(n)], material, True)


def make(w):
    import world as W
    deep = w.light_name == "deep"
    w.height, w.low, w.rain = R.seabed_height, 0.0, (-10, 10, 0.0)
    w.points = {"rock": (-2.6, 4.2, 0.6), "plants": (2.4, 5.0, 1.2), "cable": (0.0, 3.0, 0.15)}
    w.sky()
    fog(w)
    sand = W.colour("seabed_sand", "E2CB92", 0.9)
    w.land("seabed", W.steps(-30, 30, 0.5), W.steps(-12, 45, 0.5), sand)
    # the surface, seen from below
    W.slab(w, "surface", -60, 60, -30, 80, R.SURFACE, R.SURFACE + 0.05, W.colour("surface_water", "CFF6FA", 0.1))
    rnd = random.Random(7)
    rock = W.colour("boulder_rock", "7D7468", 0.8)
    dark = W.colour("dark_rock", "5E5850", 0.85)
    for i in range(16):
        x, y = rnd.uniform(-9, 9), rnd.uniform(2.6, 16)
        r = rnd.uniform(0.3, 1.1)
        blob(w, "rock", (x, y, R.seabed_height(x, y) + 0.1 * r), r, 0.7, rock if i % 3 else dark, i)
    blob(w, "rock", (-2.6, 4.2, R.seabed_height(-2.6, 4.2)), 0.9, 0.75, rock, 99)  # the one the film can name
    # coral: branches, brains and tubes, in bright colours
    colours = ("F07A6A", "F2B84B", "B86BD6", "FF9E7A", "E95C8C")
    near = [(-1.9, 3.0), (2.3, 2.8), (-3.3, 3.5)]  # three clumps close to the camera, one of each kind
    for i in range(24):
        x, y = near[i] if i < 3 else (rnd.uniform(-8, 8), rnd.uniform(2.6, 12))
        if i >= 3 and abs(x) < 1.5 and y < 4:
            continue
        z = R.seabed_height(x, y)
        c = W.colour(f"coral_{i}", colours[i % len(colours)], 0.6)
        kind = i % 3
        if kind == 0:  # a branching coral
            for k in range(6):
                a, tilt = rnd.uniform(0, math.tau), rnd.uniform(0.2, 0.6)
                h = rnd.uniform(0.35, 0.8)
                top = (x + math.cos(a) * h * tilt, y + math.sin(a) * h * tilt, z + h)
                bm = bmesh.new()
                bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.05, radius2=0.03, depth=1.0)
                me = bpy.data.meshes.new("coral")
                bm.to_mesh(me)
                bm.free()
                me.materials.append(c)
                o = bpy.data.objects.new("coral", me)
                bpy.context.scene.collection.objects.link(o)
                o.parent = w.root
                base = Vector((x, y, z))
                d = Vector(top) - base
                o.location, o.scale = base + d / 2, (1, 1, d.length)
                o.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
                blob(w, "coral_tip", top, 0.06, 1.0, c, i * 7 + k, 0.1, 1)
        elif kind == 1:  # a brain coral
            blob(w, "coral_brain", (x, y, z + 0.1), rnd.uniform(0.25, 0.45), 0.6, c, i, 0.25)
        else:  # tube sponges
            for k in range(4):
                ox, oy, h = rnd.uniform(-0.2, 0.2), rnd.uniform(-0.2, 0.2), rnd.uniform(0.3, 0.7)
                bm = bmesh.new()
                bmesh.ops.create_cone(bm, cap_ends=False, segments=10, radius1=0.07, radius2=0.09, depth=h)
                me = bpy.data.meshes.new("sponge")
                bm.to_mesh(me)
                bm.free()
                me.materials.append(c)
                o = bpy.data.objects.new("sponge", me)
                bpy.context.scene.collection.objects.link(o)
                o.parent, o.location = w.root, (x + ox, y + oy, z + h / 2)
    # kelp, tall at the back and in a clump at the right
    greens = [W.colour("kelp", g, 0.7) for g in ("3E8E4E", "6BAA3C", "2F7A55")]
    for i in range(30):
        x, y = (rnd.uniform(1.6, 3.4), rnd.uniform(4.2, 6.0)) if i < 10 else (rnd.uniform(-12, 12), rnd.uniform(7, 18))
        ribbon(w, "kelp", x, y, rnd.uniform(1.4, 3.6), rnd.uniform(0.18, 0.3), rnd.uniform(0.2, 0.5), greens[i % 3], i)
    if deep:
        cable(w)
    else:
        rays(w)


def cable(w):
    """The undersea cable, a thick dark line along the seabed."""
    import world as W
    pts = [Vector(p) for p in R.cable_points()]
    sides, verts, faces = 12, [], []
    for i, p in enumerate(pts):
        for k in range(sides):
            a = math.tau * k / sides
            verts.append(p + Vector((0, math.cos(a) * CABLE, math.sin(a) * CABLE)))
    for i in range(len(pts) - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    W.mesh(w, "cable", verts, faces, W.colour("cable_rubber", "2B2E33", 0.5), True)


def rays(w):
    """Shafts of sunlight from the surface, fading towards the seabed."""
    import world as W
    m = bpy.data.materials.new("ray")
    t = m.node_tree
    t.nodes.clear()
    out, mix, clear, glow, co, sep, ramp = (t.nodes.new(n) for n in ("ShaderNodeOutputMaterial", "ShaderNodeMixShader", "ShaderNodeBsdfTransparent", "ShaderNodeEmission", "ShaderNodeTexCoord", "ShaderNodeSeparateXYZ", "ShaderNodeMapRange"))
    glow.inputs["Color"].default_value, glow.inputs["Strength"].default_value = (*lin("DFFBFF"), 1), 1.0
    t.links.new(co.outputs["Generated"], sep.inputs[0])
    t.links.new(sep.outputs["Z"], ramp.inputs[0])
    ramp.inputs["To Min"].default_value, ramp.inputs["To Max"].default_value = 0.0, 0.12  # none at the seabed, most at the surface
    t.links.new(ramp.outputs[0], mix.inputs[0])
    t.links.new(clear.outputs[0], mix.inputs[1])
    t.links.new(glow.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], out.inputs["Surface"])
    m.surface_render_method = "BLENDED"
    shafts = []
    for q in R.ray_quads():
        o = W.mesh(w, "ray", q, [(0, 1, 2, 3)], m)
        o.visible_shadow = False
        shafts.append(o)
    w.moving.append(Leave(shafts))


class Leave:
    """Still; named so that the exporter leaves these out: the browser makes its own (fog, light rays)."""

    def __init__(self, objects):
        self.objects = objects

    def at(self, t):
        pass
