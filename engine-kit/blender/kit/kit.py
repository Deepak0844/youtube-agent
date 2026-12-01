"""The film kit: what film.py gets as `kit`. Written by the app, not by a film.

Scene helpers, the camera, and the captions. Captions are pictures the app drew (Blender's own text breaks Tamil): a film
only says where each text of TEXTS goes; the kit shows and hides it from its t0 and t1."""
import json
import math
import os

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
W, H, FPS = 1080, 1920, 24
LENS, SENSOR = 50, 36
CARD_DISTANCE = 2.0


class FilmError(Exception):
    """A mistake in film.py, in words its author can act on."""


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

    # ---------------- camera ----------------
    def look(self, position, target):
        self.camera.location = position
        self.camera.rotation_euler = (Vector(target) - Vector(position)).to_track_quat("-Z", "Y").to_euler()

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
            white = self.flat(f"KitLead_{text_id}", "FFFFFF")
            line = self.tube(f"KitLead_{text_id}", [(0, 0, 0), (0, 0, 0)], 0.0022, white)
            dot = self.ball(f"KitDot_{text_id}", (0, 0, 0), 0.006, white, None, 2)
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
                end = local * (CARD_DISTANCE / -local.z) if local.z < -1e-3 else Vector((cx, cy, -CARD_DISTANCE))
                start = (cx, cy + (h if end.y > cy else -h), -CARD_DISTANCE)
                self.set_pts(line, [start, tuple(end)])
                dot.location = end
