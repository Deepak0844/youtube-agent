"""The cartoon world's places: ground, sky, light, weather and water. Written by the app, not by a film.

Everything that moves is worked out from the time alone; chance is only used while building, with a fixed seed.
The front edge of a place's ground is y = 0 and the camera looks from negative y."""
import math
import random

import bmesh
import bpy
from mathutils import Vector, noise

from cast import FilmError, dress, lin, pick

V = Vector

LIGHTS = {
    "sunny": {"sun": (4.2, "FFF1D8", 50, -38, 1.2), "fill": ("C6DDF2", 0.92), "sky": ("DCEFF8", "8FC9F0", "2F86D8"), "clouds": (0.50, 0.68, "FFFFFF"), "glow": 0.0, "wet": 0.0},
    "rain": {"sun": (1.0, "DDE6F0", 35, -25, 25), "fill": ("A9B8C8", 0.85), "sky": ("A9B4BF", "8491A0", "5C6978"), "clouds": (0.30, 0.75, "6A7685"), "glow": 0.5, "wet": 1.0},
    "evening": {"sun": (3.4, "FFB871", 70, -52, 2.0), "fill": ("CDB6D0", 0.74), "sky": ("FFD9A0", "F59B74", "5C6FB5"), "clouds": (0.46, 0.66, "FFC9A8"), "glow": 0.8, "wet": 0.0},
    "night": {"sun": (1.25, "AFC4FF", 48, -34, 2.5), "fill": ("5A74B0", 0.85), "sky": ("2A3B6B", "1A2750", "0B1230"), "clouds": (0.52, 0.80, "33457A"), "glow": 2.6, "wet": 0.0},
}
HOLE = 1.1  # metres a hole goes back into the ground
LAYERS = {  # colour, lighter or darker patches, size of the pattern, how it is stretched, stones for each square metre, their colours
    "soil": ("6E452B", 0.30, 3.0, (1, 1, 1), 1.5, ("B79C7C", "D8C7A8")),
    "sand": ("CE9552", 0.20, 2.4, (0.6, 1, 1.6), 2.6, ("E6DAC3", "B7A58A", "9C9488")),
    "clay": ("A9583A", 0.18, 1.8, (0.4, 1, 2.2), 0.6, ("C98A68", "8C4930")),
    "gravel": ("9A8F80", 0.25, 6.0, (1, 1, 1), 22.0, ("C9C0B0", "8B8377", "AFA596", "DDD6C8")),
    "rock": ("8B857C", 0.22, 1.6, (0.4, 1, 2.0), 1.2, ("A8A198", "6F6A63")),
    "wetrock": ("4C5460", 0.28, 1.6, (0.5, 1, 1.8), 1.0, ("6D7784", "39404A")),
}


# ---------------- small makers ----------------
def mesh(world, name, verts, faces, material, smooth=False):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    for p in me.polygons:
        p.use_smooth = smooth
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.parent = world.root
    return o


def slab(world, name, x0, x1, y0, y1, z0, z1, material):
    v = [(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    return mesh(world, name, v, [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], material)


def colour(name, hex_colour, rough=0.85, metal=0.0):
    """A material; the last word of its name says which surface it has (cast.dress)."""
    m = bpy.data.materials.new(name)
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*lin(hex_colour), 1)
    b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = rough, metal
    return dress(m)


# ---------------- the world ----------------
class World:
    def __init__(self, kit, name, light, around, size, cut):
        pick("place", name, list(PLACES))
        self.kit, self.light, self.size = kit, LIGHTS[pick("light", light, list(LIGHTS))], size
        self.name, self.light_name, self.cut = name, light, cut
        self.root = bpy.data.objects.new(f"place_{name}", None)
        bpy.context.scene.collection.objects.link(self.root)
        self.root.location, self.root.scale = around, (size,) * 3
        self.moving, self.face, self.front = [], [], None
        PLACES[name](self)
        if cut:
            self.ground()
        elif self.front:
            self._front(())
        if self.light["wet"]:
            self.moving.append(Rain(self))

    def put(self, name, x, y, turn=0.0, scale=1.0, z=0.0, paint=None, flip=False):
        """A library object as part of the place."""
        parts = self.kit.library.copy(self.kit.library.catalog["objects"][name]["file"], paint)
        top = bpy.data.objects.new(f"set_{name}", None)
        bpy.context.scene.collection.objects.link(top)
        top.parent, top.location, top.rotation_euler = self.root, (x, y, z), (0, 0, math.radians(turn))
        top.scale = (-scale if flip else scale, scale, scale)
        for o in parts:
            if o.parent is None:
                o.parent = top
        glow(parts, self.light["glow"])
        return top

    def update(self, t):
        for m in self.moving:
            m.at(t)

    # ---------------- the cut-open ground ----------------
    def _front(self, holes):
        """The first strip of the surface, left open where a hole reaches up to it."""
        back, material = self.front
        open_at = sorted((a, b) for a, b, _, top in holes if top > -0.05)
        x = -60.0
        for a, b in [*open_at, (60.0, 60.0)]:
            if a > x:
                self.face.append(slab(self, "front", x, a, 0, back, -0.12, 0, material))
            x = max(x, b)

    def ground(self, layers=None, holes=()):
        """The open face at the front. layers: [(kind, metres thick), ...] from the top. holes: [(x0, x1, z0, z1), ...],
        rooms cut into it, such as a borehole or a tunnel."""
        for o in self.face:
            bpy.data.objects.remove(o)
        self.face = []
        layers = list(layers or self.layers)
        for kind, _ in layers:
            pick("ground layer", kind, list(LAYERS))
        rnd = random.Random(11)
        x0, x1, step = -self.half, self.half, 0.2
        cuts = sorted({round(x0 + i * step, 4) for i in range(int((x1 - x0) / step) + 1)} | {h[0] for h in holes} | {h[1] for h in holes})
        def edge(x, k):
            return 0.0 if k == 0 else 0.15 * math.sin(x * 0.75 + k * 2.1) + 0.08 * math.sin(x * 1.9 + k) + 0.04 * math.sin(x * 4.3 + k * 1.7)
        depth, total = 0.0, sum(d for _, d in layers)
        if self.front:
            self._front(holes)
        for k, (kind, thick) in enumerate(layers):
            top, low, last = -depth, -(depth + thick), k == len(layers) - 1
            c, vary, size, stretch, stones, stone_colours = LAYERS[kind]
            verts, faces = [], []
            for a, b in zip(cuts, cuts[1:]):
                m = (a + b) / 2
                spans = [(low + (0 if last else edge(m, k + 1)), top + edge(m, k))]
                for hx0, hx1, hz0, hz1 in holes:
                    if hx0 <= m <= hx1:
                        spans = [s for lo, hi in spans for s in ((lo, min(hi, hz0)), (max(lo, hz1), hi)) if s[1] - s[0] > 1e-3]
                for lo, hi in spans:
                    # at a layer's own edge the height follows the wave at both sides of the strip
                    za, zb = (top + edge(a, k), top + edge(b, k)) if abs(hi - (top + edge(m, k))) < 1e-6 else (hi, hi)
                    ya, yb = (low + edge(a, k + 1), low + edge(b, k + 1)) if not last and abs(lo - (low + edge(m, k + 1))) < 1e-6 else (lo, lo)
                    n = len(verts)
                    verts += [(a, 0, ya), (b, 0, yb), (b, 0, zb), (a, 0, za)]
                    faces.append((n, n + 1, n + 2, n + 3))
            m = colour(f"ground_{kind}", c, 0.95)
            self.face.append(mesh(self, f"face_{kind}", verts, faces, m))
            # stones pressed into it
            count = int(stones * (x1 - x0) * thick)
            made = {s: bmesh.new() for s in stone_colours}
            for _ in range(count):
                x, z = rnd.uniform(x0, x1), rnd.uniform(low + 0.1, top - 0.12)
                r = rnd.uniform(0.025, 0.085) * (1.4 if kind in ("rock", "wetrock") else 1.0)
                if any(hx0 - r < x < hx1 + r and hz0 - r < z < hz1 + r for hx0, hx1, hz0, hz1 in holes):
                    continue
                bm = made[rnd.choice(stone_colours)]
                flat, wide = rnd.uniform(0.6, 0.9), rnd.uniform(1.0, 1.4)
                for v in bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r)["verts"]:
                    v.co = V((v.co.x * wide, v.co.y * 0.55, v.co.z * flat)) * (1 + 0.25 * noise.noise(v.co / r * 1.3 + V((x, 0, z)) * 7)) + V((x, 0.005, z))
            for s, bm in made.items():
                me = bpy.data.meshes.new("stones")
                bm.to_mesh(me)
                bm.free()
                for p in me.polygons:
                    p.use_smooth = True
                me.materials.append(colour("stones", s, 0.8))
                o = bpy.data.objects.new("stones", me)
                bpy.context.scene.collection.objects.link(o)
                o.parent = self.root
                self.face.append(o)
            depth += thick
        for hx0, hx1, hz0, hz1 in holes:  # the walls of a room in the ground
            inside, d = colour("hole_soil", "4A372A", 0.95), HOLE
            v = [(hx0, 0, hz0), (hx1, 0, hz0), (hx1, 0, hz1), (hx0, 0, hz1), (hx0, d, hz0), (hx1, d, hz0), (hx1, d, hz1), (hx0, d, hz1)]
            self.face.append(mesh(self, "hole", v, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (0, 4, 7, 3)] + ([(3, 7, 6, 2)] if hz1 < -0.05 else []), inside))
        if self.lip:  # grass hanging over the edge
            bm = bmesh.new()
            x = x0
            while x < x1:
                r = rnd.uniform(0.09, 0.15)
                if not any(hx0 - 0.05 < x < hx1 + 0.05 and hz1 > -0.05 for hx0, hx1, _, hz1 in holes):
                    for v in bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r)["verts"]:
                        v.co = V((v.co.x * 1.5, v.co.y * 0.6, v.co.z * 0.62)) * (1 + 0.5 * noise.noise(v.co / r * 2.0 + V((x * 5, 0, 0)))) + V((x, 0.03, -0.015))
                x += r * 1.25
            me = bpy.data.meshes.new("lip")
            bm.to_mesh(me)
            bm.free()
            for p in me.polygons:
                p.use_smooth = True
            me.materials.append(colour("lip_grass", self.lip, 0.9))
            o = bpy.data.objects.new("lip", me)
            bpy.context.scene.collection.objects.link(o)
            o.parent = self.root
            self.face.append(o)
        self.deep = total

    # ---------------- sky and light ----------------
    def sky(self):
        """The sky the camera sees, the even light everything gets, and one sun (or moon)."""
        L, s = self.light, bpy.context.scene
        w = bpy.data.worlds.new("sky")
        s.world = w
        t = w.node_tree
        t.nodes.clear()
        N, link = t.nodes.new, t.links.new
        out, seen, even, mix, path = N("ShaderNodeOutputWorld"), N("ShaderNodeBackground"), N("ShaderNodeBackground"), N("ShaderNodeMixShader"), N("ShaderNodeLightPath")
        even.inputs["Color"].default_value, even.inputs["Strength"].default_value = (*lin(L["fill"][0]), 1), L["fill"][1]
        link(path.outputs["Is Camera Ray"], mix.inputs[0])
        link(even.outputs[0], mix.inputs[1])
        link(seen.outputs[0], mix.inputs[2])
        link(mix.outputs[0], out.inputs["Surface"])
        co, sep, ramp = N("ShaderNodeTexCoord"), N("ShaderNodeSeparateXYZ"), N("ShaderNodeValToRGB")
        link(co.outputs["Generated"], sep.inputs[0])
        link(sep.outputs["Z"], ramp.inputs[0])
        e = ramp.color_ramp.elements
        e[0].position, e[0].color = 0.0, (*lin(L["sky"][0]), 1)
        e[1].position, e[1].color = 0.55, (*lin(L["sky"][2]), 1)
        e.new(0.17).color = (*lin(L["sky"][1]), 1)
        # clouds lie flat overhead: the view direction is laid on a ceiling, so they get smaller towards the horizon
        div, up = N("ShaderNodeVectorMath"), N("ShaderNodeMath")
        up.operation, up.inputs[1].default_value = "ADD", 0.16
        link(sep.outputs["Z"], up.inputs[0])
        div.operation = "DIVIDE"
        comb = N("ShaderNodeCombineXYZ")
        for i in range(3):
            link(up.outputs[0], comb.inputs[i])
        link(co.outputs["Generated"], div.inputs[0])
        link(comb.outputs[0], div.inputs[1])
        place, puff, shape, over = N("ShaderNodeMapping"), N("ShaderNodeTexNoise"), N("ShaderNodeValToRGB"), N("ShaderNodeMix")
        link(div.outputs[0], place.inputs["Vector"])
        place.inputs["Scale"].default_value = (0.75, 1.0, 0.0)
        link(place.outputs[0], puff.inputs["Vector"])
        puff.inputs["Scale"].default_value, puff.inputs["Detail"].default_value, puff.inputs["Roughness"].default_value = 1.15, 5, 0.52
        link(puff.outputs[0], shape.inputs[0])
        c = shape.color_ramp.elements
        c[0].position, c[0].color, c[1].position, c[1].color = L["clouds"][0], (0, 0, 0, 1), L["clouds"][1], (1, 1, 1, 1)
        over.data_type = "RGBA"
        link(shape.outputs[0], over.inputs["Factor"])
        link(ramp.outputs[0], over.inputs["A"])
        over.inputs["B"].default_value = (*lin(L["clouds"][2]), 1)
        last = over.outputs["Result"]
        if self.light_name == "night":
            stars, few, add = N("ShaderNodeTexVoronoi"), N("ShaderNodeMath"), N("ShaderNodeMix")
            link(co.outputs["Generated"], stars.inputs["Vector"])
            stars.inputs["Scale"].default_value = 70
            few.operation, few.inputs[1].default_value = "LESS_THAN", 0.055
            link(stars.outputs["Distance"], few.inputs[0])
            add.data_type = "RGBA"
            link(few.outputs[0], add.inputs["Factor"])
            link(last, add.inputs["A"])
            add.inputs["B"].default_value = (*lin("E8EEFF"), 1)
            last = add.outputs["Result"]
        link(last, seen.inputs["Color"])
        self.moving.append(Clouds(place))
        power, tint, high, side, soft = L["sun"]
        sun = bpy.data.lights.new("sun", "SUN")
        sun.energy, sun.color, sun.angle = power, lin(tint), math.radians(soft)
        o = bpy.data.objects.new("sun", sun)
        s.collection.objects.link(o)
        o.rotation_euler = (math.radians(high), math.radians(6), math.radians(side))

    def lamp(self, at, reach=7.0):
        """The light of a street lamp, when it is dark enough for one."""
        if self.light["glow"] < 0.7:
            return
        l = bpy.data.lights.new("lamp", "SPOT")
        l.energy, l.color, l.spot_size, l.spot_blend, l.shadow_soft_size = 190 * self.light["glow"] * self.size ** 2, lin("FFD59A"), math.radians(125), 0.8, 0.12 * self.size
        o = bpy.data.objects.new("lamp", l)
        bpy.context.scene.collection.objects.link(o)
        o.parent, o.location = self.root, at


def glow(objects, strength):
    """Windows and lamps shine when it is dark."""
    if strength <= 0:
        return
    for o in objects:
        for s in getattr(o, "material_slots", []):
            kind = s.material.name.split(".")[0] if s.material else ""
            if kind in ("glass", "lamp", "headlight"):
                name = f"{kind}_lit"
                m = bpy.data.materials.get(name)
                if m is None:
                    m = s.material.copy()
                    m.name = name
                    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                    b.inputs["Emission Color"].default_value = (*lin("FFC877" if kind == "glass" else "FFF0C8"), 1)
                    b.inputs["Emission Strength"].default_value = strength * (0.42 if kind == "glass" else 1.6)
                s.link = "OBJECT"
                s.material = m


# ---------------- what moves by itself ----------------
class Clouds:
    def __init__(self, node):
        self.node = node

    def at(self, t):
        self.node.inputs["Location"].default_value = (4.3 + 0.012 * t, 1.7, 0)


class Rain:
    """Streaks that fall for ever, and rings where drops land. Both repeat, so any moment can be drawn."""
    HIGH, SPEED = 6.0, 11.0

    def __init__(self, world):
        rnd = random.Random(5)
        self.world = world
        verts, faces = [], []
        for _ in range(1500):
            x, y, z, long = rnd.uniform(-11, 11), rnd.uniform(0.0, 11) ** 1.0 - 0.6, rnd.uniform(0, self.HIGH), rnd.uniform(0.25, 0.5)
            for lift in (0.0, self.HIGH, 2 * self.HIGH, 3 * self.HIGH):
                n, w = len(verts), 0.0085
                verts += [(x - w, y, z + lift), (x + w, y, z + lift), (x + w + long * 0.13, y, z + lift + long), (x - w + long * 0.13, y, z + lift + long)]
                faces.append((n, n + 1, n + 2, n + 3))
        self.drops = mesh(world, "rain", verts, faces, self._water_streak())
        self.drops.visible_shadow = False
        ring = colour("splash", "E4EEF6", 0.2)
        self.rings = []
        for i in range(70):
            bm = bmesh.new()
            bmesh.ops.create_circle(bm, segments=14, radius=1.0)
            rim = bm.edges[:]
            made = bmesh.ops.extrude_edge_only(bm, edges=rim)["geom"]
            for v in [g for g in made if isinstance(g, bmesh.types.BMVert)]:
                v.co *= 0.86
            me = bpy.data.meshes.new("ring")
            bm.to_mesh(me)
            bm.free()
            me.materials.append(ring)
            o = bpy.data.objects.new("ring", me)
            bpy.context.scene.collection.objects.link(o)
            o.parent, o.visible_shadow = world.root, False
            o.location = (rnd.uniform(-5, 5), rnd.uniform(0.2, 7.5), 0.0)
            o.location.z = world.height(o.location.x, o.location.y) + 0.012
            self.rings.append((o, rnd.random(), rnd.uniform(0.55, 0.9)))

    @staticmethod
    def _water_streak():
        m = bpy.data.materials.new("rain")
        m.surface_render_method = "BLENDED"
        t = m.node_tree
        t.nodes.clear()
        N, link = t.nodes.new, t.links.new
        out, mix, clear, shine, geo, sep, above, part = N("ShaderNodeOutputMaterial"), N("ShaderNodeMixShader"), N("ShaderNodeBsdfTransparent"), N("ShaderNodeEmission"), N("ShaderNodeNewGeometry"), N("ShaderNodeSeparateXYZ"), N("ShaderNodeMath"), N("ShaderNodeMath")
        shine.inputs["Color"].default_value = (*lin("DCE8F2"), 1)
        link(geo.outputs["Position"], sep.inputs[0])
        above.operation, above.inputs[1].default_value = "GREATER_THAN", 0.02  # never in front of the open ground
        link(sep.outputs["Z"], above.inputs[0])
        part.operation, part.inputs[1].default_value = "MULTIPLY", 0.5
        link(above.outputs[0], part.inputs[0])
        link(part.outputs[0], mix.inputs[0])
        link(clear.outputs[0], mix.inputs[1])
        link(shine.outputs[0], mix.inputs[2])
        link(mix.outputs[0], out.inputs["Surface"])
        return m

    def at(self, t):
        fallen = self.SPEED * t % self.HIGH
        self.drops.location = (fallen * -0.13, 0, -fallen)
        for o, start, every in self.rings:
            age = (t / every + start) % 1
            r = 0.015 + 0.085 * age
            o.scale = (r, r, r)
            o.hide_render = age > 0.75


class Water:
    """Open water with moving waves. Its front side (at y0) can be seen where the ground is cut open."""

    def __init__(self, kit, x0, x1, y0, y1, z, waves, deep, tint="2C9FD6"):
        self.box, self.z, self.waves, self.deep = (x0, x1, y0, y1), z, waves, deep
        self.nx, self.ny = min(140, max(12, int((x1 - x0) / 0.12))), min(90, max(6, int((y1 - y0) / 0.12)))
        me = bpy.data.meshes.new("water")
        n, m = self.nx, self.ny
        verts = [(0, 0, 0)] * ((n + 1) * (m + 1) + 2 * (n + 1))
        faces = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(m) for i in range(n)]
        k = (n + 1) * (m + 1)
        faces += [(k + i, k + i + 1, k + n + 1 + i + 1, k + n + 1 + i) for i in range(n)]
        me.from_pydata(verts, [], faces)
        for p in me.polygons:
            p.use_smooth = p.index < n * m
        self.surface = colour("water", tint, 0.07)
        b = next(q for q in self.surface.node_tree.nodes if q.type == "BSDF_PRINCIPLED")
        b.inputs["Alpha"].default_value = 0.6
        self.surface.surface_render_method = "BLENDED"
        me.materials.append(self.surface)
        self.o = bpy.data.objects.new("water", me)
        bpy.context.scene.collection.objects.link(self.o)
        self.set(0.0)

    def height(self, x, y, t):
        a = self.waves
        return a * (0.50 * math.sin(1.3 * x + 1.6 * t) + 0.28 * math.sin(2.3 * x - 1.1 * y + 2.3 * t + 1.0) + 0.16 * math.sin(3.9 * y + 1.7 * x - 2.9 * t) + 0.08 * math.sin(7.1 * x + 5.3 * y + 4.1 * t))

    def set(self, t, amount=1.0, rise=0.0):
        """amount 0 to 1 is how rough it is; rise lifts the water by so many metres."""
        x0, x1, y0, y1 = self.box
        n, m, out = self.nx, self.ny, []
        for j in range(m + 1):
            y = y0 + (y1 - y0) * j / m
            for i in range(n + 1):
                x = x0 + (x1 - x0) * i / n
                out += (x, y, self.z + rise + amount * self.height(x, y, t))
        low = [c for i in range(n + 1) for c in (x0 + (x1 - x0) * i / n, y0, self.z - self.deep)]
        self.o.data.vertices.foreach_set("co", out + low + out[:3 * (n + 1)])
        self.o.data.update()


class Smoke:
    """Soft puffs that rise and fade from a point."""

    def __init__(self, kit, at, tint, size):
        rnd, self.from_, self.size = random.Random(8), V(at), size
        self.puffs = []
        for i in range(16):
            m = colour("puff", tint, 1.0)
            m.surface_render_method = "BLENDED"
            o = kit.ball("puff", at, 0.1, m, None, 3)
            o.visible_shadow = False
            self.puffs.append((o, next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Alpha"], i / 16, rnd.uniform(-1, 1), rnd.uniform(-1, 1)))
        self.set(0.0)

    def set(self, t, amount=1.0):
        for o, alpha, start, a, b in self.puffs:
            age = (t * 0.42 + start) % 1
            s = self.size
            o.location = self.from_ + V((s * (0.28 * a * age + 0.30 * age * age), s * 0.15 * b * age, s * 1.9 * age))
            o.scale = (s * (0.09 + 0.30 * age),) * 3
            alpha.default_value = 0.75 * amount * min(1, age * 8) * (1 - age) ** 1.2
            o.hide_render = amount <= 0.01


# ---------------- the places ----------------
def hills(w, y, tint="79B552", low=7.0, seed=0):
    m = colour("hill_grass", tint, 0.95)
    for i in range(13):
        r = low * (1 + 0.35 * math.sin(i * 2.4 + seed))
        bm = bmesh.new()
        for v in bmesh.ops.create_icosphere(bm, subdivisions=4, radius=1.0)["verts"]:
            v.co = V((v.co.x * r * 1.7, v.co.y * r, v.co.z * r * 0.8)) * (1 + 0.10 * noise.noise(v.co * 1.6 + V((i, seed, 0))))
        me = bpy.data.meshes.new("hill")
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        me.materials.append(m)
        o = bpy.data.objects.new("hill", me)
        bpy.context.scene.collection.objects.link(o)
        o.parent, o.location = w.root, (-54 + i * 9, y + 5 * math.sin(i * 1.7), -1.5)


def road(w, y0, y1, far=60):
    dark = colour("road_asphalt", "4B4E55", 0.9)
    if w.light["wet"]:
        next(n for n in dark.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Roughness"].default_value = 0.22
    slab(w, "road", -far, far, y0, y1, -0.12, 0.02, dark)
    line, mid = colour("paint", "F4F2EA", 0.8), (y0 + y1) / 2
    for i in range(-20, 21):
        slab(w, "line", i * 3 - 0.7, i * 3 + 0.7, mid - 0.06, mid + 0.06, 0.02, 0.026, line)


def kerb(w, y, far=24):
    for k, c in enumerate(("F2C230", "2A2B2E")):
        m = colour("kerb_concrete", c, 0.8)
        for i in range(-int(far / 0.6), int(far / 0.6)):
            if i % 2 == k:
                slab(w, "kerb", i * 0.6 + 0.008, i * 0.6 + 0.592, y, y + 0.2, 0, 0.16, m)


def street(w):
    """A footpath at the front, a road, a second footpath, then houses, palms and hills."""
    w.half, w.lip, w.layers = 17.0, "69A93B", [("soil", 1.0), ("sand", 1.9), ("rock", 2.0), ("wetrock", max(1.0, w.cut - 4.9))]
    w.height = lambda x, y: 0.02 if 2.1 < y < 5.6 else 0.1 if 5.8 < y < 7.2 else 0.0
    w.sky()
    earth = colour("path_earth", "C99660", 0.95)
    w.front = (HOLE, earth)
    slab(w, "path", -60, 60, HOLE, 2.1, -0.12, 0, earth)
    road(w, 2.1, 5.6)
    kerb(w, 5.6)
    slab(w, "walk", -60, 60, 5.8, 7.2, -0.1, 0.10, colour("walk_paving", "CDC3B1", 0.9))
    slab(w, "grass", -90, 90, 7.2, 90, -0.1, 0.05, colour("field_grass", "6FB044", 0.95))
    for i, (name, x, y, paint, flip) in enumerate((("house-a", -3.4, 8.9, "F2A65A", False), ("house-b", 4.4, 9.1, "55B3AC", False), ("house-b", -11.0, 9.0, "E88080", True), ("house-a", 12.2, 8.8, "F0CE57", True),
                                                   ("house-a", -18.6, 9.2, "8FBF8A", False), ("house-b", 20.0, 9.0, "B59AD6", False))):
        w.put(name, x, y, paint=paint, flip=flip)
    for x, y, paint in ((-7.4, 19.5, "E9D8B4"), (0.6, 21.0, "E3A28C"), (8.6, 19.8, "A9C9DD"), (16.5, 21.5, "EAD27A"), (-15.5, 21.0, "B7D3A8")):
        w.put("house-b" if x > 0 else "house-a", x, y, paint=paint)
    for x in (-5.0, -1.2, 1.9, 6.6, -8.9, -12.4, 9.6, 14.2):
        w.put("wall", x, 7.35)
    for x, y, s, turn in ((0.55, 8.5, 1.0, 0), (-7.5, 10.5, 1.06, 160), (8.3, 11.5, 1.1, 35), (-14.8, 9.5, 1.0, 200), (16.2, 9.6, 1.05, 60), (3.0, 17.5, 1.2, 100)):
        w.put("coconut", x, y, turn, s)
    for x, y, s in ((8.2, 8.0, 0.98), (-7.2, 8.1, 0.92), (-15.0, 8.0, 1.05), (17.2, 8.2, 1.0), (-2.0, 17.0, 1.1), (12.0, 17.0, 1.15)):
        w.put("neem", x, y, x * 40, s)
    for i, x in enumerate((-6.1, -0.45, 1.35, 7.1, -9.9, 10.5)):
        w.put("bush", x, 8.25, i * 70, 0.9 + 0.1 * (i % 3))
    for x in (-9.6, 2.6, 15.4):
        w.put("light-pole", x, 6.6)
        w.lamp((x, 5.3, 5.85))
    hills(w, 66)


PLACES = {
    "street": street,
}


def make(kit, name, light, around, size, cut):
    if size <= 0 or cut < 0:
        raise FilmError("kit.place needs a size above 0 and a cut of 0 or more.")
    return World(kit, name, light, around, size, cut)
