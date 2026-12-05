"""The cartoon world's places: ground, sky, light, weather and water. Written by the app, not by a film.

Everything that moves is worked out from the time alone; chance is only used while building, with a fixed seed.
The front edge of a place's ground is y = 0 and the camera looks from negative y."""
import math
import random

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise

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


# the lowest layer goes on this far past the cut, so a camera standing back never sees under the ground
BELOW = 30.0


# ---------------- the world ----------------
class World:
    def __init__(self, kit, name, light, around, size, cut):
        pick("place", name, list(PLACES))
        names = PLACE_LIGHTS[name]
        light = names[0] if light is None else light
        if light not in names:
            raise FilmError(f'"{light}" is not a light of {name}. Lights: {", ".join(names)}.')
        self.kit, self.light, self.size = kit, ALL_LIGHTS[light], size
        self.name, self.light_name, self.cut = name, light, cut
        self.root = bpy.data.objects.new(f"place_{name}", None)
        bpy.context.scene.collection.objects.link(self.root)
        self.root.location, self.root.scale = around, (size,) * 3
        self.moving, self.face, self.front = [], [], None
        self.top, self.sink = (lambda x: 0.0), 0.0  # the height of the open face's upper edge, and how far it goes down
        self.low, self.rain = 0.0, (-11, 11, -0.6)  # the level rain falls to, and where it falls: x from, x to, y from
        self.points, self.defaults = {}, {}  # named points of the place (point()), and what set() can change, with its values when not set
        PLACES[name](self)
        self.state = dict(self.defaults)
        if cut:
            self.ground()
        elif self.front:
            self._front(())
            self._apron()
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

    def set(self, t, **values):
        """What the film changes in the place at this moment; it holds for this frame only."""
        if not self.defaults:
            raise FilmError(f'"{self.name}" has nothing to set.')
        for k, v in values.items():
            if k not in self.defaults:
                raise FilmError(f'{self.name} sets {", ".join(self.defaults)}; not "{k}".')
            try:
                self.state[k] = place_rules.check_set(self.name, self.light_name, k, v)
            except ValueError as e:
                raise FilmError(str(e)) from None

    def point(self, name):
        """Where a named point of the place is, in the film's units: for labels and for what stands there. In space a
        city (or [latitude, longitude]) is a point too, None while it is on the far side of the Earth."""
        if self.name == "space" and not (isinstance(name, str) and name in self.points):  # [lat, lon] is a list: unhashable
            try:
                p = place_space.spot(self, name)
            except ValueError as e:
                raise FilmError(str(e)) from None
            return None if p is None else tuple(self.root.location[i] + self.size * p[i] for i in range(3))
        p = self.points[pick("point", name, list(self.points))]
        return tuple(self.root.location[i] + self.size * p[i] for i in range(3))

    def update(self, t):
        for m in self.moving:
            m.at(t)
        self.state = dict(self.defaults)

    # ---------------- the cut-open ground ----------------
    def _front(self, holes):
        """The first strip of the surface, left open where a hole reaches up to it."""
        back, material = self.front
        open_at = sorted((a, b) for a, b, _, top in holes if top > -0.05)
        x = -60.0
        for a, b in [*open_at, (60.0, 60.0)]:
            if a > x:
                self.face.append(self.land("front", steps(x, a, 0.2), steps(0, back, 0.2), material) if self.sink else slab(self, "front", x, a, 0, back, -0.12, 0, material))
            x = max(x, b)

    def _apron(self):
        """With no open ground the surface goes on towards the camera, so a low camera does not see under the place."""
        if not self.sink:
            slab(self, "apron", -60, 60, -40, 0, -0.12, 0, self.front[1])

    def land(self, name, xs, ys, material):
        """Ground that follows self.height."""
        n = len(xs)
        verts = [(x, y, float(self.height(x, y))) for y in ys for x in xs]
        return mesh(self, name, verts, [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(len(ys) - 1) for i in range(n - 1)], material, True)

    def ground(self, layers=None, holes=(), walls=True):
        """The open face at the front. layers: [(kind, metres thick), ...] from the top. holes: [(x0, x1, z0, z1), ...],
        rooms cut into it, such as a borehole or a tunnel. walls=False: the caller draws the rooms' walls."""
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
            return self.top(x) if k == 0 else self.top(x) + 0.15 * math.sin(x * 0.75 + k * 2.1) + 0.08 * math.sin(x * 1.9 + k) + 0.04 * math.sin(x * 4.3 + k * 1.7)
        depth, total = 0.0, sum(d for _, d in layers)
        if self.front:
            self._front(holes)
        for k, (kind, thick) in enumerate(layers):
            last = k == len(layers) - 1
            top, low = -depth, -(depth + thick) - (self.sink if last else 0)
            thick += 4.0 if last else 0.0  # stones go on a little way into the extra ground
            low -= 4.0 if last else 0.0
            c, vary, size, stretch, stones, stone_colours = LAYERS[kind]
            verts, faces = [], []
            floor = low - BELOW + 4.0 if last else low
            for a, b in zip(cuts, cuts[1:]):
                m = (a + b) / 2
                spans = [(floor + (0 if last else edge(m, k + 1)), top + edge(m, k))]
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
                z += self.top(x) if not last else 0.0
                if self.sink and z > top + edge(x, k) - 0.12:
                    continue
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
        for hx0, hx1, hz0, hz1 in holes if walls else ():  # the walls of a room in the ground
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
        s.world = self.sky_world = w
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
                name = f"{kind}_lit_{strength:g}"  # a second place with other light must not take this one's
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
        x0, x1, y0 = world.rain
        verts, faces = [], []
        for _ in range(1500):
            x, y, z, long = rnd.uniform(x0, x1), rnd.uniform(0.0, 11) + y0, rnd.uniform(0, self.HIGH), rnd.uniform(0.25, 0.5)
            for lift in (0.0, self.HIGH, 2 * self.HIGH, 3 * self.HIGH):
                n, w = len(verts), 0.0085
                verts += [(x - w, y, z + lift), (x + w, y, z + lift), (x + w + long * 0.13, y, z + lift + long), (x - w + long * 0.13, y, z + lift + long)]
                faces.append((n, n + 1, n + 2, n + 3))
        self.drops = mesh(world, "rain", verts, faces, self._water_streak(world.root.location.z + world.size * (world.low + 0.02)))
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
            o.location = (rnd.uniform(-5, 5), rnd.uniform(0.2, 7.5) + y0 + 0.6, 0.0)
            o.location.z = world.height(o.location.x, o.location.y) + 0.012
            if world.sink and o.location.z < SEA + 0.03:
                o.location.z = SEA + 0.03
            self.rings.append((o, rnd.random(), rnd.uniform(0.55, 0.9)))

    @staticmethod
    def _water_streak(ground):
        m = bpy.data.materials.new("rain")
        m.surface_render_method = "BLENDED"
        t = m.node_tree
        t.nodes.clear()
        N, link = t.nodes.new, t.links.new
        out, mix, clear, shine, geo, sep, above, part = N("ShaderNodeOutputMaterial"), N("ShaderNodeMixShader"), N("ShaderNodeBsdfTransparent"), N("ShaderNodeEmission"), N("ShaderNodeNewGeometry"), N("ShaderNodeSeparateXYZ"), N("ShaderNodeMath"), N("ShaderNodeMath")
        shine.inputs["Color"].default_value = (*lin("DCE8F2"), 1)
        link(geo.outputs["Position"], sep.inputs[0])
        above.operation, above.inputs[1].default_value = "GREATER_THAN", ground  # never in front of the open ground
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
        self.drops.location = (fallen * -0.13, 0, self.world.low - fallen)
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


class Cracks:
    """Water held in rock: one connected web of thin cracks on the cut face, filled from the bottom up."""

    def __init__(self, kit, x0, x1, z0, z1, gap):
        rnd = random.Random(f"{x0:.2f} {z0:.2f}")  # its own pattern for each place, so two patches never look copied
        self.z0, self.z1, self.wet = z0, z1, []
        rim, water = kit.mat("crack_rim", "262C35", rough=0.95), kit.mat("crack_water", "3A9FD0", rough=0.2, glow=0.08)
        nx, nz = max(2, round((x1 - x0) / gap) + 1), max(2, round((z1 - z0) / gap) + 1)
        sx, sz = (x1 - x0) / (nx - 1), (z1 - z0) / (nz - 1)
        node = {(i, k): (x0 + i * sx + rnd.uniform(-0.38, 0.38) * sx, z0 + k * sz + rnd.uniform(-0.38, 0.38) * sz) for i in range(nx) for k in range(nz)}

        def crack(a, b, r):
            """A jagged line from a to b, thick in places and thin in others, with a dark edge round the water."""
            points, widths = [a], [rnd.uniform(0.7, 1.0)]
            for f in (0.25, 0.5, 0.75):
                points.append((a[0] + (b[0] - a[0]) * f + rnd.uniform(-0.13, 0.13) * sx, a[1] + (b[1] - a[1]) * f + rnd.uniform(-0.13, 0.13) * sz))
                widths.append(rnd.uniform(0.35, 1.5))
            points.append(b)
            widths.append(rnd.uniform(0.7, 1.0))
            out = []
            for name, y, thick, material in (("crack_rim", 0.0, r * 1.7, rim), ("crack_water", -r * 1.3, r, water)):
                o = kit.tube(name, [(x, y, z) for x, z in points], thick, material)
                for p, w in zip(o.data.splines[0].points, widths):
                    p.radius = w
                out.append(o)
            self.wet.append((max(z for _, z in points), out[1]))

        for (i, k), (x, z) in node.items():
            # every node joins one below it or beside it, so no piece of water hangs alone; some join a second
            to = [j for j in ((i + 1, k), (i, k + 1), (i + 1, k + 1), (i - 1, k + 1)) if j in node]
            rnd.shuffle(to)
            r = rnd.uniform(0.012, 0.028) * min(gap, 0.4) / 0.4
            for j in to[:2 if rnd.random() < 0.3 else 1]:
                crack((x, z), node[j], r)
            if rnd.random() < 0.5:  # a short dead end, as rock breaks
                crack((x, z), (x + rnd.uniform(-0.6, 0.6) * sx, z + rnd.uniform(-0.6, 0.6) * sz), r * 0.5)
            if rnd.random() < 0.35:  # a pocket where cracks meet
                wide, tall = r * rnd.uniform(2.0, 3.5), r * rnd.uniform(1.2, 2.0)
                kit.ball("crack_rim", (x, 0.0, z), (wide * 1.35, r, tall * 1.45), rim)
                self.wet.append((z, kit.ball("crack_water", (x, -r * 1.3, z), (wide, r * 0.6, tall), water)))

    def set(self, t, amount=1.0):
        """amount 0 to 1: the water stands this far up the rock."""
        level = self.z0 + (self.z1 - self.z0 + 0.5) * amount
        for top, o in self.wet:
            o.hide_render = amount <= 0 or top > level


class Dig:
    """The ground where somebody digs: a pit that opens, a heap that grows, and earth thrown with every scoop of the
    "dig" move (1.75 s a scoop). at and turn are the digger's."""

    ROUND = 1.75

    def __init__(self, kit, at, turn, scale):
        rnd = random.Random(9)
        self.scale, spin = scale, Matrix.Rotation(math.radians(turn), 3, "Z")
        place = lambda x, y, z=0.0: Vector(at) + spin @ Vector((x, y, z)) * scale
        self.pit, self.heap, self.scoop = place(0.12, -0.84), place(0.84, -0.36), place(0.1, -0.84, 0.12)
        dark, earth = kit.mat("pit_soil", "241710", rough=1.0), kit.mat("dug_soil", "8A5A36", rough=1.0)
        lump = lambda name, r, material: kit.ball(name, (0, 0, 0), (r * rnd.uniform(0.8, 1.3), r * rnd.uniform(0.8, 1.3), r * rnd.uniform(0.55, 0.9)), material, sub=1)
        self.mouth = kit.ball("pit", self.pit + Vector((0, 0, 0.004)), (1, 1, 0.012), dark)
        self.rim = [(k * math.tau / 18 + rnd.uniform(-0.12, 0.12), rnd.uniform(0.9, 1.15), lump("pit_rim", 0.075 * scale, earth)) for k in range(18)]
        self.mound = kit.ball("heap_core", self.heap, (1, 1, 1), earth)
        self.pile = []
        for k in range(70):  # laid from the middle and bottom outwards, so the heap grows as it fills
            r, a = math.sqrt(k / 70) * 0.34, rnd.uniform(0, math.tau)
            o = lump("heap", rnd.uniform(0.07, 0.11) * scale, earth)
            self.pile.append((Vector((r * math.cos(a), r * math.sin(a), max(0.0, 0.43 - r * 1.25) * rnd.uniform(0.75, 1.0) + 0.03)) * scale, o))
        rnd.shuffle(self.pile)
        self.pile.sort(key=lambda p: p[0].z)
        self.flying = [(Vector((rnd.uniform(-0.12, 0.12), rnd.uniform(-0.12, 0.12), rnd.uniform(-0.06, 0.1))), rnd.uniform(0, 0.07), lump("clod", rnd.uniform(0.03, 0.065) * scale, earth)) for _ in range(14)]

    def set(self, t, start=0.0, stop=None, scoops=6, show=True):
        """start and stop are the seconds of the "dig" move; after `scoops` scoops the pit is full size."""
        end = t if stop is None else min(t, stop)
        done = max(0.0, (end - start) / self.ROUND - 0.55)  # earth lands a little after the blade lifts
        part = min(1.0, done / scoops)
        wide = (0.16 + 0.26 * math.sqrt(part)) * self.scale
        self.mouth.scale = (wide, wide * 0.8, 0.012)
        self.mouth.hide_render = not (show and done > 0)
        for a, out, o in self.rim:
            o.location = self.pit + Vector((math.cos(a) * wide * out, math.sin(a) * wide * 0.8 * out, 0.025 * self.scale))
            o.hide_render = self.mouth.hide_render
        grow = math.sqrt(part) * self.scale
        self.mound.scale = (0.3 * grow, 0.3 * grow, 0.36 * grow)
        self.mound.hide_render = not (show and part > 0)
        for k, (offset, o) in enumerate(self.pile):
            o.location = self.heap + offset
            o.hide_render = not (show and k < part * len(self.pile))
        u = ((t - start) / self.ROUND) % 1.0
        busy = show and t >= start and (stop is None or t < stop)
        for spread, late, o in self.flying:
            k = (u - 0.56 - late) / 0.26
            o.hide_render = not (busy and 0.0 <= k <= 1.0)
            if not o.hide_render:
                a, b = self.scoop + spread * self.scale, self.heap + spread * 2.0 * self.scale
                o.location = a.lerp(b, k) + Vector((0, 0, (0.35 + 0.75 * math.sin(math.pi * k)) * self.scale * (1 - k * k * 0.5)))
                o.rotation_euler = (7 * k + spread.x * 20, 5 * k, spread.y * 30)


class Pour:
    """Water falling from a spout: a stream, drops and a splash that spreads where it lands."""

    def __init__(self, kit, at, floor, forward):
        rnd = random.Random(13)
        self.at, self.floor = Vector(at), floor
        self.out = Vector((forward[0], forward[1], 0)).normalized() * 0.16
        water = kit.mat("pour_water", "7FCBEA", rough=0.08, glow=0.12)
        self.stream = kit.tube("pour", [tuple(self.at)] * 10, 0.028, water)
        self.drops = [(rnd.random(), rnd.uniform(0, math.tau), rnd.uniform(0.03, 0.11), kit.ball("drop", at, (0.016, 0.016, 0.022), water, sub=1)) for _ in range(18)]
        self.pool = kit.ball("splash", (0, 0, 0), (1, 1, 0.012), water)
        self.set(0.0, 0.0)

    def set(self, t, amount=1.0):
        """amount 0 to 1: how strongly it runs."""
        high = self.at.z - self.floor

        def fall(k):
            return self.at + self.out * k + Vector((0, 0, -high * k * k))

        on = amount > 0.03
        for i, p in enumerate(self.stream.data.splines[0].points):
            k = i / 9
            w = 0.006 * math.sin(t * 21 - k * 13)
            p.co = (*(fall(k) + Vector((w, -w, 0))), 1)
            p.radius = amount * (1.0 - 0.45 * k) * (1 + 0.18 * math.sin(t * 17 - k * 19))
        self.stream.hide_render = self.pool.hide_render = not on
        land = fall(1.0)
        for phase, a, far, o in self.drops:
            k = (t * 2.2 + phase) % 1.0
            o.location = land + Vector((math.cos(a) * far * k, math.sin(a) * far * k, 0.1 * math.sin(math.pi * k) * amount))
            o.hide_render = not on
        self.pool.location = land + Vector((0, 0, 0.005))
        wide = 0.04 + 0.05 * amount * (1 + 0.08 * math.sin(t * 9))
        self.pool.scale = (wide, wide, 0.012)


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
def steps(a, b, step):
    n = max(1, math.ceil((b - a) / step))
    return [a + (b - a) * i / n for i in range(n + 1)]


def hills(w, y, tint="79B552", low=7.0, seed=0, only=range(13)):
    m = colour("hill_grass", tint, 0.95)
    for i in only:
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


def road(w, y0, y1, far=60, line_at=None):
    dark = colour("road_asphalt", "4B4E55", 0.9)
    if w.light["wet"]:
        next(n for n in dark.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Roughness"].default_value = 0.22
    slab(w, "road", -far, far, y0, y1, -0.12, 0.02, dark)
    line, mid = colour("paint", "F4F2EA", 0.8), line_at or (y0 + y1) / 2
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


def home(w):
    """A room seen from its open side: living room on the left, kitchen on the right, a table in the middle. The table's
    top is at z = 0, so a small subject stands on it; the floor is at z = -0.75."""
    Z, back, side, high, glow_now = -0.75, 2.6, 4.2, 2.25, w.light["glow"]
    w.height, w.low, w.rain = (lambda x, y: -1.0), -1.0, (-7, 7, back + 0.4)
    w.sky()
    plain, cream = colour("wall_plaster", "F0CF95", 0.9), colour("trim", "FFF8EA", 0.55)
    shell = [slab(w, "floor", -side, side, -14, back, Z - 0.1, Z, colour("floor_paving", "C9805A", 0.45)),
             slab(w, "ceiling", -side, side, -14, back, high, high + 0.1, colour("ceiling_plaster", "FBF3E2", 0.9)),
             slab(w, "side", -side - 0.12, -side, -14, back, Z, high, colour("side_plaster", "EBC07F", 0.9)),
             slab(w, "side", side, side + 0.12, -14, back, Z, high, colour("side_plaster", "EBC07F", 0.9))]
    windows = ((-1.0, 0.3, 0.20, 1.50), (2.35, 3.65, 0.42, 1.72))
    at = -side
    for x0, x1, z0, z1 in windows:  # the back wall, round its two windows
        shell += [slab(w, "back", at, x0, back, back + 0.12, Z, high, plain), slab(w, "back", x0, x1, back, back + 0.12, Z, z0, plain), slab(w, "back", x0, x1, back, back + 0.12, z1, high, plain)]
        at = x1
        w.put("window-frame", (x0 + x1) / 2, back + 0.02, z=z0, paint="FFF8EA")
    shell.append(slab(w, "back", at, side, back, back + 0.12, Z, high, plain))
    for o in shell:  # the sun comes in from the open side; the room itself must not stand in its way
        o.visible_shadow = False
    b = next(n for n in shell[1].data.materials[0].node_tree.nodes if n.type == "BSDF_PRINCIPLED")  # light from the floor, which is not worked out
    b.inputs["Emission Color"].default_value, b.inputs["Emission Strength"].default_value = (*lin("FFE9C8"), 1), {"sunny": 0.38, "evening": 0.16}.get(w.light_name, 0.10)
    line = colour("floor_line", "A9623F", 0.6)
    for i in range(14):
        slab(w, "joint", -side + i * 0.6 + 0.19, -side + i * 0.6 + 0.202, -8, back, Z, Z + 0.002, line)
    for i in range(17):
        slab(w, "joint", -side, side, back - 0.3 - i * 0.6, back - 0.288 - i * 0.6, Z, Z + 0.002, line)
    slab(w, "cornice", -side, side, back - 0.08, back, high - 0.10, high, cream)
    slab(w, "skirting", -side, 1.55, back - 0.03, back, Z, Z + 0.12, cream)
    # what is seen through the windows
    slab(w, "garden", -60, 60, back + 0.2, 80, -1.1, -1.0, colour("field_grass", "6FB044", 0.95))
    w.put("neem", -2.4, 9.5, 30, 1.0, z=-1.0)
    w.put("house-b", 1.6, 16.0, paint="55B3AC", z=-1.0)
    w.put("house-a", -7.0, 17.0, paint="F2A65A", z=-1.0)
    w.put("coconut", 3.9, 9.0, 120, 0.8, z=-1.0)
    w.put("bush", 2.6, 5.4, 10, 0.9, z=-1.0)
    w.put("bush", -0.2, 6.2, 70, 1.0, z=-1.0)
    hills(w, 66)
    # curtains in soft folds
    cloth = colour("curtain", "D9523A", 0.9)
    for x0, x1 in ((-1.42, -0.94), (0.24, 0.62)):
        n, verts = 40, []
        for i in range(n + 1):
            u = i / n
            verts += [(x0 + (x1 - x0) * u, back - 0.11 + 0.035 * math.cos(u * 11 * math.pi), z) for z in (-0.35, 1.66)]
        mesh(w, "curtain", verts, [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(n)], cloth, True)
    slab(w, "rail", -1.55, 0.75, back - 0.13, back - 0.10, 1.65, 1.69, colour("rail", "6B4226", 0.4))
    # living room
    slab(w, "rug", -3.5, -0.9, 0.35, 1.75, Z, Z + 0.015, colour("rug_paving", "3E6F95", 0.95))
    slab(w, "rug", -3.38, -1.02, 0.47, 1.63, Z, Z + 0.019, colour("rug_paving", "E9D3A6", 0.95))
    w.put("sofa", -2.4, 2.02, z=Z)
    w.put("lamp", -3.75, 2.1, z=Z)
    w.put("shelf", 1.14, 2.38, z=Z)
    w.put("chair", -3.5, 0.3, 70, z=Z, paint="F2B21F")
    wood = colour("frame", "6B4226", 0.5)
    for x, z, ww, hh, sky, land in ((-2.75, 0.62, 0.62, 0.46, "8FC9F0", "5FA83C"), (-1.98, 0.70, 0.40, 0.52, "F7C58A", "3E7FA8")):
        slab(w, "picture", x - ww / 2, x + ww / 2, back - 0.03, back, z, z + hh, wood)
        slab(w, "picture", x - ww / 2 + 0.04, x + ww / 2 - 0.04, back - 0.035, back - 0.01, z + 0.04, z + hh - 0.04, colour("picture_sky", sky, 0.6))
        slab(w, "picture", x - ww / 2 + 0.04, x + ww / 2 - 0.04, back - 0.04, back - 0.01, z + 0.04, z + hh * 0.42, colour("picture_land", land, 0.6))
    # kitchen
    front, top = 2.0, colour("counter", "34383C", 0.2)
    slab(w, "counter", 1.72, side, front + 0.04, back, Z, 0.07, colour("cabinet", "2F8F86", 0.5))
    slab(w, "counter", 1.70, side, front, back, 0.07, 0.11, top)
    door, knob = colour("cabinet_door", "3BA398", 0.45), colour("cabinet_knob", "D9A93A", 0.3, 0.8)
    for i in range(4):
        x = 1.76 + i * 0.61
        slab(w, "door", x, x + 0.56, front + 0.015, front + 0.05, Z + 0.10, 0.03, door)
        slab(w, "knob", x + 0.46, x + 0.50, front - 0.01, front + 0.02, -0.16, -0.06, knob)
    tile = [colour("tile", c, 0.25) for c in ("FFFFFF", "CFE6E2")]
    for i in range(16):
        for k in range(2):
            x = 1.72 + i * 0.155
            slab(w, "tile", x + 0.004, x + 0.151, back - 0.012, back, 0.114 + k * 0.155, 0.261 + k * 0.155, tile[(i + k) % 2])
    slab(w, "cupboard", 1.74, 2.22, back - 0.34, back, 0.80, 1.66, door)
    slab(w, "knob", 2.12, 2.16, back - 0.36, back - 0.34, 0.90, 1.02, knob)
    w.put("stove", 2.15, 2.28, z=0.11)
    w.put("pot", 1.965, 2.30, z=0.158, scale=0.62, paint="C9CED3")
    w.put("pot", 3.0, 2.34, z=0.11, scale=0.7, paint="DBA445")
    w.put("fridge", 3.80, 1.45, -90, z=Z)
    # the middle
    w.put("table", 0, 0, z=Z)
    w.put("chair", 0.34, 0.80, 8, z=Z)
    w.put("chair", -1.10, 0.30, 80, z=Z)
    w.moving.append(Fan(w.put("ceiling-fan", -0.6, 1.3, z=high)))
    if glow_now >= 0.5:  # the room's own lamps, when it is dark outside
        for x, y, z, power in ((-0.6, 0.4, 1.7, 62), (2.6, 1.2, 1.75, 34), (-3.6, 1.75, 0.65, 16)):
            l = bpy.data.lights.new("room", "POINT")
            l.energy, l.color, l.shadow_soft_size = power * min(1.6, glow_now + 0.2) * w.size ** 2, lin("FFD9A0"), 0.25 * w.size
            o = bpy.data.objects.new("room", l)
            bpy.context.scene.collection.objects.link(o)
            o.parent, o.location = w.root, (x, y, z)
        l = bpy.data.lights.new("front", "SPOT")  # for faces; narrow enough to leave the ceiling alone
        l.energy, l.color, l.spot_size, l.spot_blend, l.shadow_soft_size = 230 * min(1.6, glow_now + 0.2) * w.size ** 2, lin("FFD9A0"), math.radians(62), 0.9, 0.3 * w.size
        o = bpy.data.objects.new("front", l)
        bpy.context.scene.collection.objects.link(o)
        o.parent, o.location = w.root, (0.8, -5.0, 2.0)
        o.rotation_euler = (V((0.3, 0.8, -0.2)) - V((0.8, -5.0, 2.0))).to_track_quat("-Z", "Y").to_euler()


class Fan:
    def __init__(self, top):
        self.top = top

    def at(self, t):
        self.top.rotation_euler.z = math.tau * 0.9 * t


class Pond:
    """Still water inside a bank of earth, with small rings of waves."""

    def __init__(self, w, x, y, rx, ry):
        n, m = 48, 10
        self.n, self.m, self.rx, self.ry = n, m, rx, ry
        water = colour("pond_water", "3E93B5", 0.06)
        faces = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(m) for i in range(n)]
        u, a = np.meshgrid(np.linspace(0.02, 1, m + 1), np.linspace(0, math.tau, n, endpoint=False), indexing="ij")
        self.x, self.y = (rx * u * np.cos(a)).ravel(), (ry * u * np.sin(a)).ravel()
        self.o = mesh(w, "pond", list(zip(self.x, self.y, 0 * self.x)), faces, water, True)
        self.o.location = (x, y, 0.09)
        bank, k = [], 10
        for i in range(n * 2):
            a = math.tau * i / (n * 2)
            wide = 0.30 + 0.07 * math.sin(a * 5 + 1) + 0.04 * math.sin(a * 11)
            for j in range(k + 1):
                d = -0.12 + (wide + 0.40) * j / k
                bank.append(((rx + d) * math.cos(a), (ry + d) * math.sin(a), 0.19 * math.sin(math.pi * min(1, (j + 1) / (k + 1))) - 0.02))
        q = k + 1
        b = mesh(w, "bank", bank, [(i * q + j, i * q + j + 1, (i + 1) % (n * 2) * q + j + 1, (i + 1) % (n * 2) * q + j) for i in range(n * 2) for j in range(k)], colour("bank_earth", "A9764A", 0.95), True)
        b.location = (x, y, 0.0)

    def at(self, t):
        z = 0.010 * np.sin(5.1 * self.x + 1.9 * t) + 0.008 * np.sin(6.7 * self.y - 2.6 * t + 2.1 * self.x)
        self.o.data.vertices.foreach_set("co", np.stack([self.x, self.y, z], 1).ravel())
        self.o.data.update()


def village(w):
    """Earth at the front, a mud road, a tiled house, a well and a pond, then fields, palms and hills."""
    w.half, w.lip, w.layers = 17.0, "69A93B", [("soil", 1.3), ("clay", 1.4), ("sand", 1.2), ("rock", max(1.0, w.cut - 3.9))]
    w.height = lambda x, y: 0.02
    w.sky()
    earth = colour("path_earth", "BE8A54", 0.95)
    w.front = (HOLE, earth)
    slab(w, "path", -60, 60, HOLE, 1.7, -0.12, 0, earth)
    mud = colour("road_earth", "A8713F", 0.7 if w.light["wet"] else 0.95)
    slab(w, "road", -60, 60, 1.7, 4.6, -0.12, 0.005, mud)
    for y in (2.35, 3.75):
        slab(w, "rut", -60, 60, y, y + 0.24, -0.1, 0.009, colour("rut_earth", "8C5C33", 0.5 if w.light["wet"] else 0.95))
    slab(w, "grass", -90, 90, 4.6, 90, -0.1, 0.02, colour("field_grass", "74B347", 0.95))
    slab(w, "yard", -7.4, 2.9, 4.6, 7.4, -0.1, 0.028, earth)
    w.put("house-village", -2.7, 7.3)
    w.put("well", 2.15, 6.3, 20, z=0.02)
    w.moving.append(Pond(w, 6.3, 7.7, 2.1, 1.15))
    for i, (x, y) in enumerate(((4.0, 8.6), (5.4, 9.2), (7.6, 9.1), (8.7, 7.6), (4.3, 6.5), (8.2, 6.4))):
        w.put("grass-patch", x, y, i * 55, 1.1)
    for j in range(11):  # the field
        for i in range(8):
            w.put("crop-row", 3.6 + i * 3.0 - (j % 2) * 0.3, 11.6 + j * 0.95, 0, 1.0)
    for j in range(8):
        for i in range(6):
            w.put("crop-row", -10.5 - i * 3.0, 10.5 + j * 0.95)
    slab(w, "field", 1.9, 28, 11.0, 21.8, -0.1, 0.03, colour("field_earth", "94633D", 0.95))
    slab(w, "field", -28, -8.9, 9.9, 17.8, -0.1, 0.03, colour("field_earth", "94633D", 0.95))
    for x, y, paint in ((9.5, 25.0, "C98A55"), (-13.5, 22.0, "D9C29A")):
        w.put("hut", x, y, paint=paint)
    w.put("house-village", 2.6, 27.0, paint="BFD9C6")
    for x, y, s, turn in ((3.2, 10.0, 1.0, 20), (-7.9, 9.5, 1.06, 160), (10.3, 9.8, 1.05, 60), (-5.0, 17.5, 1.1, 210), (-0.6, 19.0, 1.15, 330), (6.2, 23.5, 1.15, 100), (13.5, 23.5, 1.1, 10), (-10.0, 20.0, 1.1, 80)):
        w.put("coconut", x, y, turn, s)
    for x, y, s in ((-9.8, 7.4, 1.1), (12.5, 10.6, 1.1), (-3.4, 24.0, 1.3), (17.0, 25.0, 1.4), (-18.0, 20.0, 1.3)):
        w.put("neem", x, y, x * 40, s)
    for i, (x, y) in enumerate(((-7.3, 7.0), (1.9, 8.9), (-8.4, 5.9), (11.0, 7.4))):
        w.put("bush", x, y, i * 70, 0.9)
    w.put("banana", 1.55, 9.9, 30)
    for i in range(16):
        w.put("grass-patch", -15 + i * 2.1 + 0.4 * math.sin(i * 5), 4.75 + 0.12 * math.sin(i * 3), i * 47, 0.55)
    hills(w, 66)


# ---------------- the sea ----------------
SEA = -0.25  # its level; the dry sand at the front is at 0


def shore(y):
    """How far along x the dry sand goes: the coast turns away to the left, so the sea fills the view behind."""
    return 1.8 - 0.02 * np.maximum(y, 0.0) ** 1.6


def sand_height(x, y):
    d = np.maximum(x - shore(y) + 2.2, 0.0)
    dune = 0.5 * np.clip((shore(y) - x - 7.0) / 8.0, 0.0, 1.0) ** 2
    return dune - 3.0 * (1 - np.exp(-(d / 4.5) ** 1.6))


class Sea:
    """Waves that roll to the sand, with foam where they break and where they end. All of it comes from t."""

    def __init__(self, w):
        grow = lambda a, step, k, end: np.cumsum([a] + [step * k ** i for i in range(1, 200) if step * (k ** (i + 1) - 1) / (k - 1) < end])
        right, left = grow(13.0, 0.16, 1.16, 320), grow(6.0, 0.16, 1.16, 110)
        xs = np.concatenate([-left[:0:-1], np.arange(-6.0, 13.0, 0.15), right])
        far = grow(13.0, 0.16, 1.12, 330)
        near = np.arange(0.0 if w.cut else -10.0, 13.0, 0.15)
        ys = np.concatenate([near, far] if w.cut else [[-40.0, -25.0, -15.0], near, far])
        self.n, self.X, self.Y = len(xs), *np.meshgrid(xs, ys)
        self.G = sand_height(self.X, self.Y)
        self.S = self.X - shore(self.Y) + 1.2  # metres out from the edge of the water
        self.still = np.maximum(SEA - self.G, 0.0)
        self.calm = np.exp(-(np.maximum(self.Y, 0) / 26) ** 2) * np.exp(-(np.maximum(self.X, 0) / 26) ** 2)
        n, m = len(xs), len(ys)
        faces = [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(m - 1) for i in range(n - 1)]
        self.material = self._material(0.93)
        self.o = mesh(w, "sea", np.stack([self.X.ravel(), self.Y.ravel(), 0 * self.X.ravel()], 1), faces, self.material, True)
        self.o.visible_shadow = False
        self.paint = self.o.data.color_attributes.new("sea", "FLOAT_COLOR", "POINT")
        self.side = None
        if w.cut:
            keep = np.abs(xs) <= w.half
            self.k, self.sx = keep, xs[keep]
            c = len(self.sx)
            self.side = mesh(w, "sea_side", [(x, 0, 0) for x in self.sx] * 4, [(r * c + i, r * c + c + i, r * c + c + i + 1, r * c + i + 1) for r in (0, 2) for i in range(c - 1)], self._material(0.80))
            self.side.visible_shadow = False
            self.side_paint = self.side.data.color_attributes.new("sea", "FLOAT_COLOR", "POINT")

    def _material(self, most):
        m = colour("sea", "2C9FD6", 0.1)
        m.surface_render_method = "BLENDED"
        t = m.node_tree
        N, link = t.nodes.new, t.links.new
        b = next(q for q in t.nodes if q.type == "BSDF_PRINCIPLED")
        paint, split, water, white, puff, place, co, torn, clear, solid, bump = (N(k) for k in ("ShaderNodeVertexColor", "ShaderNodeSeparateColor", "ShaderNodeValToRGB", "ShaderNodeMix", "ShaderNodeTexNoise", "ShaderNodeMapping", "ShaderNodeTexCoord", "ShaderNodeMath", "ShaderNodeMapRange", "ShaderNodeMath", "ShaderNodeBump"))
        b.inputs["Specular IOR Level"].default_value = 0.04  # the pale sky must not wash out the far water
        paint.layer_name = "sea"
        link(paint.outputs["Color"], split.inputs[0])
        e = water.color_ramp.elements
        e[0].position, e[0].color, e[1].position, e[1].color = 0.0, (*lin("45D3CF"), 1), 1.0, (*lin("0B5AA6"), 1)
        e.new(0.35).color = (*lin("1B9FD0"), 1)
        link(split.outputs["Green"], water.inputs[0])
        link(co.outputs["Object"], place.inputs["Vector"])
        link(place.outputs[0], puff.inputs["Vector"])
        puff.inputs["Scale"].default_value, puff.inputs["Detail"].default_value = 2.6, 4
        # foam is torn by the pattern: full foam stays whole, thin foam becomes flecks
        torn.operation, torn.use_clamp = "MULTIPLY_ADD", True
        less = N("ShaderNodeMath")
        less.operation, less.inputs[1].default_value = "SUBTRACT", 0.78
        link(puff.outputs[0], less.inputs[0])
        spread = N("ShaderNodeMath")
        spread.operation, spread.inputs[1].default_value = "MULTIPLY_ADD", 2.2
        link(split.outputs["Red"], spread.inputs[0])
        link(less.outputs[0], spread.inputs[2])
        link(spread.outputs[0], torn.inputs[0])
        torn.inputs[1].default_value, torn.inputs[2].default_value = 3.0, -0.15
        white.data_type = "RGBA"
        link(torn.outputs[0], white.inputs["Factor"])
        link(water.outputs["Color"], white.inputs["A"])
        white.inputs["B"].default_value = (*lin("FFFFFF"), 1)
        link(white.outputs["Result"], b.inputs["Base Color"])
        clear.inputs["From Max"].default_value, clear.inputs["To Min"].default_value, clear.inputs["To Max"].default_value = 0.42, 0.50, most
        link(split.outputs["Green"], clear.inputs["Value"])
        solid.operation = "MAXIMUM"
        link(clear.outputs[0], solid.inputs[0])
        link(torn.outputs[0], solid.inputs[1])
        link(solid.outputs[0], b.inputs["Alpha"])
        bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = 0.35, 0.06
        link(puff.outputs[0], bump.inputs["Height"])
        link(bump.outputs[0], b.inputs["Normal"])
        self.drift = [*getattr(self, "drift", []), place]
        return m

    def level(self, x, y, t):
        """The height of the water at one place, for what floats on it."""
        s = x - shore(y) + 1.2
        return float(self._wave(s, y, max(SEA - sand_height(x, y), 0.0), math.exp(-(max(y, 0) / 26) ** 2) * math.exp(-(max(x, 0) / 26) ** 2), t)[0])

    @staticmethod
    def _wave(s, y, still, calm, t):
        turn = 1.6 * s + 1.7 * t + 0.5 * np.sin(0.22 * y) + 0.25 * np.sin(0.61 * y + 0.4 * t)
        crest = (0.5 + 0.5 * np.sin(turn)) ** 3  # sharp tops, long flat valleys
        tall = 0.26 * np.clip(still / 0.5, 0.0, 1.0) * calm
        swash = 0.055 * np.sin(1.5 * t + 0.5 * np.sin(0.22 * y) - 0.6) * np.exp(-(np.maximum(s, 0) / 2.0))
        small = 0.018 * calm * np.sin(2.7 * y + 1.9 * t + 1.1 * s)
        return SEA + tall * (crest - 0.31) + swash + small, crest

    def at(self, t):
        z, crest = self._wave(self.S, self.Y, self.still, self.calm, t)
        deep = z - self.G
        edge = np.clip(1 - deep / 0.075, 0, 1) * (deep > -0.05)
        breaking = np.clip((crest - 0.62) / 0.3, 0, 1) * np.clip(self.still / 0.15, 0, 1) * np.clip((1.9 - self.still) / 0.8, 0, 1) * self.calm
        caps = 0.42 * np.clip((crest - 0.80) / 0.2, 0, 1) * np.clip(self.still, 0, 1) * self.calm
        foam = np.clip(np.maximum(np.maximum(edge, 0.85 * breaking), caps), 0, 1)
        self.o.data.vertices.foreach_set("co", np.stack([self.X, self.Y, z], -1).ravel())
        self.paint.data.foreach_set("color", np.stack([foam, np.clip(deep / 1.9, 0, 1), 0 * z, 0 * z + 1], -1).ravel())
        self.o.data.update()
        for p in self.drift:
            p.inputs["Location"].default_value = (0.25 * t, 0.10 * t, 0)
        if self.side:
            top, low = z[0][self.k], self.G[0][self.k]
            top = np.maximum(top, low)
            rim = np.maximum(top - 0.04, low)  # a bright line where the water's surface is cut
            c = np.zeros((4, len(low), 4))
            c[:2, :, 0], c[2, :, 1], c[3, :, 1] = 1.0, np.clip((top - low) / 3, 0.0, 0.40), np.clip((top - low) / 2.2, 0, 1)
            self.side.data.vertices.foreach_set("co", np.concatenate([np.stack([self.sx, 0 * low - 0.005, h], 1) for h in (top, rim, rim, low)]).ravel())
            self.side_paint.data.foreach_set("color", c.ravel())
            self.side.data.update()


class Afloat:
    def __init__(self, sea, top, x, y, turn):
        self.sea, self.top, self.x, self.y, self.turn = sea, top, x, y, math.radians(turn)

    def at(self, t):
        z = self.sea.level(self.x, self.y, t)
        self.top.location = (self.x, self.y, z - 0.22)
        self.top.rotation_euler = (0.04 * math.sin(1.1 * t), 0.06 * math.sin(1.5 * t + 1), self.turn)


def beach(w):
    """Sand on the left that slopes into the sea on the right. The open ground shows the sand, the sea bed and the water."""
    w.half, w.lip, w.layers = 17.0, None, [("sand", 1.5), ("gravel", 0.9), ("rock", 1.6), ("wetrock", max(1.0, w.cut - 4.0))]
    w.height, w.top, w.sink, w.low = (lambda x, y: float(sand_height(x, y))), (lambda x: float(sand_height(x, 0.0))), 3.0, SEA
    w.sky()
    sand = colour("beach_earth", "E8C68C", 0.95)
    w.front = (HOLE, sand)
    xs = [*steps(-70, -16, 3.0), *steps(-16, 16, 0.25)[1:], *steps(16, 70, 4.0)[1:]]
    ys = [*steps(HOLE, 24, 0.4), *steps(24, 110, 3.0)[1:]]
    w.land("sand", xs, ys, sand)
    if not w.cut:
        w.land("sand", xs, steps(-40, 0, 1.0), sand)
    sea = Sea(w)
    w.moving.append(sea)
    for x, y, s, turn in ((-3.5, 8.2, 1.0, 0), (-6.6, 11.5, 1.08, 160), (-9.8, 8.0, 1.0, 200), (-6.0, 17.5, 1.1, 20), (-11.5, 15.0, 1.15, 110), (-15.0, 22.0, 1.2, 40), (-12.6, 27.0, 1.15, 330)):
        w.put("coconut", x, y, turn, s, z=w.height(x, y) - 0.03)
    for x, y, paint in ((-8.2, 14.2, "C98A55"), (-13.8, 18.0, "D9C29A")):
        w.put("hut", x, y, 20, paint=paint, z=w.height(x, y) - 0.02)
    for i, (x, y) in enumerate(((-5.1, 9.4), (-7.6, 9.8), (-10.6, 11.2), (-4.4, 14.0))):
        w.put("palm-small", x, y, i * 80, 0.8, z=w.height(x, y) - 0.03)
        w.put("grass-patch", x + 0.9, y - 0.7, i * 50, 0.9, z=w.height(x, y) - 0.03)
    w.put("boat", -2.9, 6.2, 62, paint="D8432F", z=w.height(-2.9, 6.2) - 0.04)
    for out, y, s, turn in ((-0.4, 6.8, 1.7, 30), (-0.3, 12.5, 1.6, 140), (3.4, 4.4, 1.0, 250)):  # metres past the dry sand
        x = float(shore(y)) + out
        w.put("rock", x, y, turn, s, z=w.height(x, y) + 0.03)
    for x, y, turn, paint in ((3.6, 17.0, 70, "2E7DB5"), (-4.5, 34.0, 110, "F2B21F")):
        w.moving.append(Afloat(sea, w.put("boat", x, y, turn, paint=paint), x, y, turn))
    hills(w, 78, low=6.0, only=range(0, 3))


class Traffic:
    """Cars that cross far away, one after the other, for ever."""

    def __init__(self, w, y, z, names, speed, flip):
        self.y, self.z, self.speed, self.flip = y, z, speed, flip
        self.tops = [w.put(n, 0, y, 90 if speed > 0 else -90, paint=p, z=z) for n, p in names]

    def at(self, t):
        far = 84.0
        for i, o in enumerate(self.tops):
            o.location.x = (self.flip + i * far / len(self.tops) + 3.7 * (i % 2) + self.speed * t) % far - far / 2


def city(w):
    """A footpath at the front, a wide road, shops with a bus stop, apartments and office towers, and a flyover far away."""
    w.half, w.lip, w.layers = 17.0, None, [("gravel", 0.5), ("soil", 1.3), ("clay", 1.6), ("rock", max(1.0, w.cut - 3.4))]
    w.height = lambda x, y: 0.02 if 2.3 < y < 9.3 else 0.1 if 9.5 < y < 12.2 else 0.0
    w.sky()
    paving = colour("walk_paving", "CBC3B5", 0.9)
    w.front = (HOLE, paving)
    slab(w, "walk", -60, 60, HOLE, 2.1, -0.12, 0, paving)
    if w.cut:
        w.edge = slab(w, "edge", -60, 60, -0.03, 0.02, -0.14, 0.004, colour("edge_concrete", "A9A294", 0.9))
    kerb(w, 2.1)
    road(w, 2.3, 9.3)
    white = colour("stripe", "F4F2EA", 0.8)
    for i in range(7):  # a crossing
        slab(w, "stripe", 3.0, 5.2, 2.65 + i * 0.95, 3.15 + i * 0.95, 0.02, 0.028, white)
    kerb(w, 9.3)
    slab(w, "walk", -60, 60, 9.5, 12.6, -0.1, 0.10, paving)
    slab(w, "ground", -90, 90, 12.6, 95, -0.1, 0.05, colour("yard_concrete", "B9B4A8", 0.95))
    shops = ("57B0A0", "E88F6A", "8AA7D6", "F0CE57")
    for i in range(9):
        w.put("shop", -17.9 + i * 4.2 + 0.4, 13.1, paint=shops[i % 4])
    w.put("bus-stop", -2.6, 11.0, z=0.10)
    w.put("traffic-light", 2.55, 9.95, z=0.10)
    w.put("traffic-light", 5.75, 1.75, 180)
    for x, y, paint in ((-9.4, 19.5, "F2C879"), (11.4, 20.0, "E3A79A"), (23.5, 19.5, "A9C7B0"), (-21.5, 20.0, "A9C7D6")):
        w.put("apartment", x, y, paint=paint)
    for x, y, s, paint in ((-3.4, 44.0, 0.8, "8FB4CC"), (-14.5, 48.0, 1.15, "E3C9A0"), (8.6, 50.0, 0.62, "E3C9A0"), (17.5, 46.0, 1.1, "C7CDD2"), (25.0, 50.0, 1.2, "8FB4CC"), (-28.0, 46.0, 1.0, "C7CDD2")):
        w.put("tower", x, y, scale=s, paint=paint)
    # the flyover
    grey, y = colour("flyover_concrete", "B5B0A6", 0.9), 35.0
    slab(w, "deck", -70, 70, y - 2.8, y + 2.8, 7.2, 8.0, grey)
    for k in (-2.8, 2.6):
        slab(w, "rail", -70, 70, y + k, y + k + 0.2, 8.0, 8.75, colour("rail_concrete", "D6D0C3", 0.9))
    for i in range(-6, 7):
        slab(w, "pier", i * 11 - 0.7, i * 11 + 0.7, y - 0.8, y + 0.8, 0, 6.6, grey)
        slab(w, "pier", i * 11 - 1.3, i * 11 + 1.3, y - 2.5, y + 2.5, 6.6, 7.2, grey)
    w.moving.append(Traffic(w, y - 1.3, 8.0, [("car", "D8432F"), ("lorry", "2E8B57"), ("car", "F4F1EA"), ("bus", "D8432F"), ("car", "3E8EC4")], 7.0, 5))
    for x, y, s in ((-5.4, 11.6, 0.85), (1.1, 11.7, 0.8), (7.6, 11.6, 0.9), (-11.8, 11.6, 0.9), (14.0, 11.6, 0.85)):
        w.put("neem", x, y, x * 40, s, z=0.08)
    for x in (-8.6, 0.2, 9.4):
        w.put("light-pole", x, 9.9, z=0.08)
        w.lamp((x, 8.6, 5.9))


import place_datacentre  # noqa: E402  (it uses the makers above)
import place_underwater  # noqa: E402
import place_space  # noqa: E402
import place_rules  # noqa: E402

PLACES = {
    "street": street,
    "home": home,
    "village": village,
    "beach": beach,
    "city": city,
    "datacentre": place_datacentre.make,
    "underwater": place_underwater.make,
    "space": place_space.make,
}
SURFACE = tuple(LIGHTS)
GROUNDED = ("street", "village", "beach", "city")  # the places with open ground to cut
# each place's lights; the first is the one a film gets when it names none
PLACE_LIGHTS = {
    "street": SURFACE,
    "home": SURFACE,
    "village": SURFACE,
    "beach": SURFACE,
    "city": SURFACE,
    "datacentre": ("bright", "dim"),
    "underwater": ("shallow", "deep"),
    "space": ("space",),
}
ALL_LIGHTS = {**LIGHTS, **place_datacentre.LIGHTS, **place_underwater.LIGHTS, **place_space.LIGHTS}


def make(kit, name, light, around, size, cut):
    if name == "home" and cut:
        raise FilmError('"home" is a room and has no open ground: leave out cut, or use street, village, beach or city.')
    if cut and name in PLACES and name not in GROUNDED:
        raise FilmError(f'"{name}" has no open ground: leave out cut, or use street, village, beach or city.')
    if size <= 0 or cut < 0:
        raise FilmError("kit.place needs a size above 0 and a cut of 0 or more.")
    return World(kit, name, light, around, size, cut)
