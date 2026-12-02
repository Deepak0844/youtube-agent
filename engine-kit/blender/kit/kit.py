"""The film kit: what film.py gets as `kit`. Written by the app, not by a film.

Scene helpers, the camera, and the captions. Captions are pictures the app drew (Blender's own text breaks Tamil): a film
only says where each text of TEXTS goes; the kit shows and hides it from its t0 and t1."""
import json
import math
import os

import bmesh
import bpy
from mathutils import Vector

import cast
from cast import FilmError

HERE = os.path.dirname(os.path.abspath(__file__))
W, H, FPS = 1080, 1920, 24
LENS, SENSOR = 50, 36
CARD_DISTANCE = 2.0


class Card:
    def __init__(self, text, objs):
        self.text, self.objs = text, objs
        self.lead = None

    def show(self, on):
        for o in self.objs:
            o.hide_render = not on


class Kit:
    W, H, FPS = W, H, FPS

    def __init__(self, texts):
        self.texts = {t["id"]: t for t in texts}
        self.cards = {}
        self.scene = bpy.context.scene
        data = bpy.data.cameras.new("KitCamera")
        data.lens, data.sensor_fit, data.sensor_height = LENS, "VERTICAL", SENSOR
        data.clip_start = 0.1
        self.camera = bpy.data.objects.new("KitCamera", data)
        self.scene.collection.objects.link(self.camera)
        self.scene.camera = self.camera
        self.half_h = CARD_DISTANCE * (SENSOR / 2) / LENS
        self.half_w = self.half_h * W / H
        self._index = None
        self._library = None
        self._lead = "FFFFFF"  # pointer lines; dark on the light paper (set by stage)

    # ---------------- small maths ----------------
    @staticmethod
    def clamp(x):
        return max(0.0, min(1.0, x))

    @staticmethod
    def ease(x):
        x = Kit.clamp(x)
        return x * x * (3 - 2 * x)

    @staticmethod
    def lin(hex_colour):
        """"RRGGBB" as the linear colour Blender wants."""
        return tuple((v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in (int(hex_colour[i:i + 2], 16) / 255 for i in (0, 2, 4)))

    # ---------------- materials ----------------
    def mat(self, name, colour, rough=0.5, metal=0.0, alpha=1.0, glow=0.0):
        m = bpy.data.materials.new(name)
        b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        b.inputs["Base Color"].default_value = (*self.lin(colour), 1)
        b.inputs["Roughness"].default_value = rough
        b.inputs["Metallic"].default_value = metal
        b.inputs["Alpha"].default_value = alpha
        b.inputs["Emission Color"].default_value = (*self.lin(colour), 1)
        b.inputs["Emission Strength"].default_value = glow
        if alpha < 1:
            m.surface_render_method = "BLENDED"
        return m

    def flat(self, name, colour):
        """A colour that no light changes: diagrams, backgrounds, lines."""
        m = bpy.data.materials.new(name)
        t = m.node_tree
        out = next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL")
        em = t.nodes.new("ShaderNodeEmission")
        em.inputs["Color"].default_value = (*self.lin(colour), 1)
        t.links.new(em.outputs[0], out.inputs["Surface"])
        return m

    # ---------------- shapes ----------------
    def link(self, o, group=None):
        self.scene.collection.objects.link(o)
        if group is not None:
            group.append(o)
        return o

    def from_bm(self, name, bm, material, group=None, smooth=False):
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        if smooth:
            for p in me.polygons:
                p.use_smooth = True
        me.materials.append(material)
        return self.link(bpy.data.objects.new(name, me), group)

    def box(self, name, x0, x1, y0, y1, z0, z1, material, group=None, bevel=0.03):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, verts=bm.verts, vec=(x1 - x0, y1 - y0, z1 - z0))
        o = self.from_bm(name, bm, material, group)
        o.location = ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
        if bevel:
            md = o.modifiers.new("bevel", "BEVEL")
            md.width, md.segments = bevel, 3
        return o

    def ball(self, name, loc, scale, material, group=None, sub=3):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1)
        o = self.from_bm(name, bm, material, group, smooth=True)
        o.location, o.scale = loc, scale if isinstance(scale, tuple) else (scale,) * 3
        return o

    def cyl(self, name, loc, r, h, material, group=None, r2=None, seg=48, rot=(0, 0, 0), cap=True):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=cap, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
        o = self.from_bm(name, bm, material, group)
        o.location, o.rotation_euler = loc, rot
        md = o.modifiers.new("bevel", "BEVEL")
        md.width, md.segments, md.limit_method = min(0.02, h / 4), 2, "ANGLE"
        return o

    def tube(self, name, points, radius, material, group=None):
        cu = bpy.data.curves.new(name, "CURVE")
        cu.dimensions, cu.bevel_depth, cu.use_fill_caps = "3D", radius, True
        sp = cu.splines.new("POLY")
        sp.points.add(len(points) - 1)
        for p, v in zip(sp.points, points):
            p.co = (*v, 1)
        cu.materials.append(material)
        return self.link(bpy.data.objects.new(name, cu), group)

    @staticmethod
    def set_pts(tube, points):
        for p, v in zip(tube.data.splines[0].points, points):
            p.co = (*v, 1)

    @staticmethod
    def visible(objects, on):
        for o in objects:
            o.hide_render = not on

    # ---------------- people and objects ----------------
    @property
    def library(self):
        if self._library is None:
            self._library = cast.Library()
        return self._library

    def person(self, name, outfit="everyday", at=(0, 0, 0), turn=0.0, scale=1.0):
        """Somebody from the library. turn is in degrees; 0 faces the front (-Y). Move them with .set(t, ...) in update."""
        return cast.Person(self.library, name, outfit, at, turn, scale)

    def add(self, name, at=(0, 0, 0), turn=0.0, scale=1.0, colour=None):
        """An object from the library. Move it with .set(at=..., turn=..., rolled=..., show=...) in update."""
        return cast.Thing(self.library, name, at, turn, scale, colour)

    # ---------------- camera ----------------
    def look(self, position, target):
        self.camera.location = position
        self.camera.rotation_euler = (Vector(target) - Vector(position)).to_track_quat("-Z", "Y").to_euler()

    # ---------------- background and light ----------------
    def stage(self, look="paper", floor=0.0, target=(0.0, 0.0, 1.0), size=1.0):
        """The film's background and its lights, in one of two tested looks.

        "paper": a squared-paper page behind everything, from any camera angle; no floor or walls.
        "workshop": a wooden bench with its top at z = floor and a pegboard wall behind (+Y) the target.
        target is the middle of what is shown; size scales the lights and the room for a larger or smaller subject.
        Call it once for each place in the film where a subject stands."""
        if look not in ("paper", "workshop"):
            raise FilmError('kit.stage takes "paper" or "workshop".')
        at = Vector(target)
        if look == "paper":
            self._world(self._squared("F3E9D2", "DCCBA4", 9), "FFF4E0", 0.5)
            power, tint = 0.38, (1.0, 0.93, 0.82)
            self._lead = "1B2330"
        else:
            self._world(self._plain("33261D"), "FFE2C0", 0.28)
            self._workshop(at, floor, size)
            power, tint = 0.62, (1.0, 0.82, 0.62)
            self._lead = "FFFFFF"
        for name, offset, energy, spread, colour in (
            ("key", (-5.5, -7.5, 6.0), 750, 4.0, (1.0, 0.95, 0.88)), ("fill", (6.5, -7.0, 1.0), 260, 5.0, tint), ("rim", (2.5, 3.5, 4.5), 800, 2.5, tint),
        ):
            light = bpy.data.lights.new(f"KitLight_{name}", "AREA")
            light.energy, light.size, light.color = energy * power * size * size, spread * size, colour
            o = self.link(bpy.data.objects.new(f"KitLight_{name}", light))
            o.location = at + Vector(offset) * size
            o.rotation_euler = (at - o.location).to_track_quat("-Z", "Y").to_euler()

    def _world(self, colour_of, ambient, strength):
        """The camera sees the background colour laid on the screen; objects are lit by a quiet even light instead."""
        w = bpy.data.worlds.new("KitStage")
        self.scene.world = w
        t = w.node_tree
        t.nodes.clear()
        out, seen, light, mix, path = (t.nodes.new(n) for n in ("ShaderNodeOutputWorld", "ShaderNodeBackground", "ShaderNodeBackground", "ShaderNodeMixShader", "ShaderNodeLightPath"))
        light.inputs["Color"].default_value = (*self.lin(ambient), 1)
        light.inputs["Strength"].default_value = strength
        colour_of(t, seen.inputs["Color"])
        t.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
        t.links.new(light.outputs[0], mix.inputs[1])
        t.links.new(seen.outputs[0], mix.inputs[2])
        t.links.new(mix.outputs[0], out.inputs["Surface"])

    def _plain(self, colour):
        def make(_tree, socket):
            socket.default_value = (*self.lin(colour), 1)
        return make

    def _squared(self, paper, line, cells):
        def make(t, socket):
            coords, split = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeSeparateXYZ")
            t.links.new(coords.outputs["Window"], split.inputs[0])

            def op(kind, a, b):
                n = t.nodes.new("ShaderNodeMath")
                n.operation = kind
                for i, v in enumerate((a, b)):
                    if isinstance(v, (int, float)):
                        n.inputs[i].default_value = v
                    else:
                        t.links.new(v, n.inputs[i])
                return n.outputs[0]

            across = op("LESS_THAN", op("FRACT", op("MULTIPLY", split.outputs["X"], cells), 0), 0.035)
            up = op("LESS_THAN", op("FRACT", op("MULTIPLY", split.outputs["Y"], cells * H / W), 0), 0.035)
            mix = t.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            t.links.new(op("MAXIMUM", across, up), mix.inputs["Factor"])
            mix.inputs["A"].default_value = (*self.lin(paper), 1)
            mix.inputs["B"].default_value = (*self.lin(line), 1)
            t.links.new(mix.outputs["Result"], socket)
        return make

    def _wood(self, dark, light):
        m = bpy.data.materials.new("KitWood")
        t = m.node_tree
        b = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
        coords, mapping, noise, ramp = (t.nodes.new(n) for n in ("ShaderNodeTexCoord", "ShaderNodeMapping", "ShaderNodeTexNoise", "ShaderNodeValToRGB"))
        t.links.new(coords.outputs["Object"], mapping.inputs["Vector"])
        mapping.inputs["Scale"].default_value = (0.18, 3.2, 3.2)
        t.links.new(mapping.outputs[0], noise.inputs["Vector"])
        noise.inputs["Scale"].default_value, noise.inputs["Detail"].default_value = 1.4, 7
        t.links.new(noise.outputs["Fac"], ramp.inputs[0])
        stops = ramp.color_ramp.elements
        stops[0].position, stops[0].color = 0.40, (*self.lin(dark), 1)
        stops[1].position, stops[1].color = 0.62, (*self.lin(light), 1)
        t.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
        b.inputs["Roughness"].default_value = 0.55
        return m

    def _workshop(self, at, floor, size):
        s = size
        x, wall = at.x, at.y + 6.2 * s
        self.box("KitBench", x - 14 * s, x + 14 * s, at.y - 12 * s, wall, floor - 0.5 * s, floor, self._wood("7A4A24", "B57A42"), bevel=0.08 * s)
        board = self.mat("KitPegboard", "B9905F", rough=0.85)
        dark = self.mat("KitPegHole", "3A2A1B", rough=1.0)
        self.box("KitWall", x - 10 * s, x + 10 * s, wall, wall + 0.3 * s, floor - 0.5 * s, floor + 15 * s, board, bevel=0)
        first = None
        for i in range(-20, 21):
            for k in range(1, 28):
                spot = (x + i * 0.45 * s, wall - 0.01 * s, floor + k * 0.45 * s)
                scale = (0.055 * s, 0.012 * s, 0.055 * s)
                if first is None:
                    first = self.ball("KitHole", spot, scale, dark, None, 1)
                else:
                    o = self.link(bpy.data.objects.new("KitHole", first.data))
                    o.location, o.scale = spot, scale
        steel = self.mat("KitToolSteel", "9AA3AB", rough=0.35, metal=0.8)
        grip = self.mat("KitToolGrip", "A8342A", rough=0.4)
        for dx, dz in ((-3.4, 5.4), (-2.7, 5.0), (4.0, 4.6)):  # a few tools, high and to the sides
            self.cyl("KitGrip", (x + dx * s, wall - 0.25 * s, floor + (dz + 0.55) * s), 0.19 * s, 1.0 * s, grip)
            self.cyl("KitShaft", (x + dx * s, wall - 0.25 * s, floor + (dz - 0.45) * s), 0.065 * s, 1.1 * s, steel)

    # ---------------- captions ----------------
    def _picture(self, text_id):
        if self._index is None:
            with open(os.path.join(HERE, "captions3d", "index.json"), encoding="utf-8") as f:
                self._index = json.load(f)
        return self._index[text_id]

    def _card(self, text_id, x, y):
        if text_id not in self.texts:
            raise FilmError(f'"{text_id}" is not in TEXTS: list every text there.')
        if text_id in self.cards:
            raise FilmError(f'"{text_id}" is placed twice: place each text once in build().')
        info = self._picture(text_id)
        ppu = W / (2 * self.half_w)  # picture pixels per scene unit, so a card keeps the size it was drawn at
        w, h = info["w"] / ppu / 2, info["h"] / ppu / 2
        cx, cy = x * self.half_w, y * self.half_h
        if w > self.half_w * 0.94 or abs(cx) + w > self.half_w * 0.97 or abs(cy) + h > self.half_h * 0.97:
            raise FilmError(f'"{text_id}" does not fit the picture there: shorten it or move it towards the middle.')
        bm = bmesh.new()
        face = bm.faces.new([bm.verts.new(v) for v in ((-w, -h, 0), (w, -h, 0), (w, h, 0), (-w, h, 0))])
        uv = bm.loops.layers.uv.new("UVMap")
        for loop, c in zip(face.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[uv].uv = c
        m = bpy.data.materials.new(f"KitCard_{text_id}")
        m.surface_render_method = "BLENDED"
        t = m.node_tree
        t.nodes.clear()
        tex = t.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(os.path.join(HERE, "captions3d", info["file"]))
        tex.extension = "CLIP"
        em, clear, mix, out = (t.nodes.new(k) for k in ("ShaderNodeEmission", "ShaderNodeBsdfTransparent", "ShaderNodeMixShader", "ShaderNodeOutputMaterial"))
        t.links.new(tex.outputs["Color"], em.inputs["Color"])
        t.links.new(tex.outputs["Alpha"], mix.inputs[0])
        t.links.new(clear.outputs[0], mix.inputs[1])
        t.links.new(em.outputs[0], mix.inputs[2])
        t.links.new(mix.outputs[0], out.inputs["Surface"])
        o = self.from_bm(f"KitCard_{text_id}", bm, m)
        o.parent, o.location, o.visible_shadow = self.camera, (cx, cy, -CARD_DISTANCE), False
        card = Card(self.texts[text_id], [o])
        self.cards[text_id] = card
        return card, (cx, cy), h

    def caption(self, text_id, y=0.66):
        """The big caption, centred; y is from -1 (bottom) to 1 (top)."""
        return self._card(text_id, 0.0, y)[0]

    def label(self, text_id, x, y, point=None):
        """A small label at a fixed place on screen; with `point` (a 3D position), a line goes from it to that point."""
        card, (cx, cy), h = self._card(text_id, x, y)
        if point is not None:
            ink = self.flat(f"KitLead_{text_id}", self._lead)
            line = self.tube(f"KitLead_{text_id}", [(0, 0, 0), (0, 0, 0)], 0.0022, ink)
            dot = self.ball(f"KitDot_{text_id}", (0, 0, 0), 0.006, ink, None, 2)
            for o in (line, dot):
                o.parent, o.visible_shadow = self.camera, False
            card.objs += [line, dot]
            card.lead = (line, dot, Vector(point), cx, cy, h)
        return card

    def check_all_placed(self):
        missing = [i for i in self.texts if i not in self.cards]
        if missing:
            raise FilmError(f"These TEXTS are never placed with kit.caption or kit.label: {', '.join(missing[:8])}.")

    def after_update(self, t):
        """Called after the film's update(t): shows the texts of this moment and draws their pointer lines."""
        bpy.context.view_layer.update()
        for card in self.cards.values():
            on = card.text["t0"] <= t < card.text["t1"]
            card.show(on)
            if on and card.lead:
                line, dot, point, cx, cy, h = card.lead
                local = self.camera.matrix_world.inverted() @ point
                end = local * (CARD_DISTANCE / -local.z) if local.z < -1e-3 else None
                if end is None or abs(end.x) > self.half_w or abs(end.y) > self.half_h:
                    line.hide_render = dot.hide_render = True  # the point is out of view: no line to nowhere
                    continue
                start = (cx, cy + (h if end.y > cy else -h), -CARD_DISTANCE)
                self.set_pts(line, [start, tuple(end)])
                dot.location = end
