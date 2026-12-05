"""The film kit: what film.py gets as `kit`. Written by the app, not by a film.

Scene helpers, the camera, and the captions. Captions are pictures the app drew (Blender's own text breaks Tamil): a film
only says where each text of TEXTS goes; the kit shows and hides it from its t0 and t1."""
import json
import math
import os

import bmesh
import bpy
from mathutils import Vector

import animal
import animal_rules
import borewell
import cast
import objects
import overlay
import piece_computer
import piece_engine
import piece_water
import place_rules
import world
from cast import FilmError

HERE = os.path.dirname(os.path.abspath(__file__))
W, H, FPS = 1080, 1920, 24
LENS, SENSOR = 50, 36
WORD_Y = 0.60  # where the app's own word captions sit
WORD_Y_UP = 0.84  # where they go when a face is there


class Card:
    def __init__(self, text, file, x, y, half_h, point):
        self.text, self.file, self.x, self.y, self.half_h, self.point = text, file, x, y, half_h, point

    def point_at(self, point):
        """Moves what the pointer line shows; call it in update for something that moves."""
        self.point = Vector(point)

    @property
    def lead(self):
        return None if self.point is None else (None, None, self.point)  # films made before point_at move the third item


def drawn():
    """The objects the view layer draws, read afresh."""
    bpy.context.view_layer.update()
    return [o for o in bpy.context.view_layer.objects if o is not None]


class Kit:
    W, H, FPS = W, H, FPS

    def __init__(self, texts):
        self.texts = {t["id"]: t for t in texts}
        self.cards = {}
        self._words = []  # the app's word captions: not the film's to place, and not counted among its TEXTS
        path = os.path.join(HERE, "words3d.json")
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as f:
                self._words = json.load(f)
        self.scene = bpy.context.scene
        data = bpy.data.cameras.new("KitCamera")
        data.lens, data.sensor_fit, data.sensor_height = LENS, "VERTICAL", SENSOR
        data.clip_start = 0.1
        self.camera = bpy.data.objects.new("KitCamera", data)
        self.scene.collection.objects.link(self.camera)
        self.scene.camera = self.camera
        self._index = None
        self._shown = []
        self._library = None
        self._places = []
        self._marks, self._go, self._rooms, self._shown_place = [], None, None, 0  # two places: what each brought, which shows
        self._wells = []
        self._pieces, self._ground_by = [], None  # ready cut-open pieces; who drew the ground: "ground", "borewell" or "water"
        self._people = []
        self._animals = []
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
        self._people.append(cast.Person(self.library, name, outfit, at, turn, scale))
        self._people[-1].place_index = len(self._places) - 1 if self._places else None  # the place they belong to
        return self._people[-1]

    def animal(self, name, coat=None, at=(0, 0, 0), turn=0.0, scale=1.0):
        """An animal from the library, in the last place. turn is in degrees; 0 faces the front (-Y).
        Move it with .set(t, at=, turn=, path=, moves=, mood=, look=, show=) in update, like a person."""
        cast.pick("animal", name, list(self.library.catalog["animals"]))
        if not self._places:
            raise FilmError("kit.animal needs a kit.place(...) before it.")
        try:
            animal_rules.animal_place(name, self._places[-1].name)
        except ValueError as e:
            raise FilmError(str(e)) from None
        self._animals.append(animal.Animal(self.library, name, coat, at, turn, scale))
        return self._animals[-1]

    def borewell(self, x=-0.7, deep=6.0, width=0.6, layers=None, well=None):
        """A borewell cut open at the front of the last place's ground (call after kit.place; it draws the ground, so
        do not call kit.ground). Its parts: .set(depth, water=), .casing(), .pump(), .bucket(), .chips(), .groundwater().
        well=(wide, deep) leaves room for a wide dug well at the same place: .well()."""
        self._take_ground("borewell")
        self._wells.append(borewell.Borewell(self, x, deep, width, layers, well))
        return self._wells[-1]

    def add(self, name, at=(0, 0, 0), turn=0.0, scale=1.0, colour=None):
        """An object from the library. Move it with .set(at=..., turn=..., rolled=..., show=...) in update; some also
        open (0 to 1) or reach (metres). To put it in somebody's hands: person.set(t, ..., hold=thing).
        A name the library does not have is built from the film's obj_<name>.py."""
        if name not in self.library.catalog["objects"] and objects.exists(name):
            self.library.adopt(name, *objects.load(self, name))
        return cast.Thing(self.library, name, at, turn, scale, colour)

    def travel(self, path, t):
        """Where something on this path is at t: (place, metres gone, heading in degrees). For vehicles:
        at, rolled, turn = kit.travel(path, t), then thing.set(at=at, rolled=rolled, turn=turn)."""
        place, metres, _, heading = cast.along(path, t)
        if heading is None:  # standing: it keeps facing the way it came, or the way it will go
            ways = [(b, Vector(q) - Vector(p)) for (_, p), (b, q) in zip(path, path[1:]) if (Vector(q) - Vector(p)).length >= 0.02]
            d = next((d for b, d in reversed(ways) if b <= t), ways[0][1] if ways else Vector((0, -1, 0)))
            heading = math.degrees(math.atan2(d.x, -d.y))
        return place, metres, heading

    # ---------------- places ----------------
    def place(self, name, light=None, around=(0, 0, 0), size=1.0, cut=0.0):
        """Builds a place from the library round a point, with its sky and light. size is how many of your units one metre
        of the place takes; cut is how many metres of open ground show below the front edge (y = around's y). light=None is
        the place's first light. It returns the place: place.point(name) and, where the place has some, place.set(t, ...)."""
        if len(self._places) >= 2:
            raise FilmError("A film has at most two places.")
        before = {o.as_pointer() for o in drawn()}
        self._lead = "FFFFFF"
        self.camera.data.clip_end = max(self.camera.data.clip_end, 400 * size)
        w = world.make(self, name, light, around, size, cut)
        self._marks.append(before)  # only once the place is made: a refused place leaves no mark behind
        self._places.append(w)
        return w

    def go(self, place):
        """With two places: show this one (what kit.place returned) in this frame. Call it in update; without it the
        first place shows."""
        i = next((i for i, w in enumerate(self._places) if w is place), None)
        if i is None:
            raise FilmError("kit.go takes a place that kit.place returned.")
        self._go = i

    def after_build(self):
        """Called after the film's build: with two places, each place's things go into a collection of their own."""
        if len(self._places) < 2:
            return
        scene = bpy.context.scene
        self._rooms = []
        for i in range(2):
            c = bpy.data.collections.new(f"place_{i}")
            scene.collection.children.link(c)
            self._rooms.append(c)
        before_first, before_second = self._marks
        # the library's master copies are in no collection, so not in the view layer: they stay out
        for o in drawn():
            p = o.as_pointer()
            if p in before_first or any(c.hide_render for c in o.users_collection):
                continue  # made before any place: seen in both; or never drawn, like the importer's bone shapes
            room = self._rooms[0 if p in before_second else 1]
            for c in list(o.users_collection):  # people come in through the importer, into its own collection
                c.objects.unlink(o)
            room.objects.link(o)

    def ground(self, layers=None, holes=()):
        """Other layers for the open ground of the last place, from the top: [("soil", 0.9), ("sand", 2.0), ...] in metres,
        and holes in it: [(x0, x1, z0, z1), ...], for a borehole, a pipe or a tunnel."""
        if not self._places or not self._places[-1].cut:
            raise FilmError("kit.ground needs a kit.place(..., cut=metres) before it.")
        self._take_ground("ground")
        self._places[-1].ground(layers, holes)

    def _take_ground(self, who):
        """Home water draws the ground itself: it cannot share it with kit.ground or kit.borewell, in either order."""
        if "water" in (who, self._ground_by) and self._ground_by not in (None, who):
            raise FilmError("kit.water_home draws the ground itself: use no kit.borewell or kit.ground with it.")
        if who == "water" and self._ground_by == "water":
            raise FilmError("kit.water_home is in a film once.")
        self._ground_by = who

    # ---------------- ready cut-open pieces ----------------
    def water_home(self, x=0.0):
        """Home water, cut open, standing at x on the front of a place with cut=2 or more; it draws the ground itself.
        Call .set(t, sump=, tank=, pump=, tap=, ...) in update; .point(part) for labels; read ref/guides/pieces/water-home.md."""
        self._pieces.append(piece_water.WaterHome(self, x))
        return self._pieces[-1]

    def computer(self, form="desktop", at=(0, 0, 0), scale=1.0):
        """A computer cut open: form "desktop" (side cover off) or "server" (slides out of its rack). Call
        .set(t, open=, power=, spun=, data=, heat=, out=, mark=) in update; read ref/guides/pieces/computer.md."""
        self._pieces.append(piece_computer.Computer(self, form, at, scale))
        return self._pieces[-1]

    def engine(self, cylinders=1, at=(0, 0, 0), scale=1.0):
        """A petrol engine cut open, 1 or 4 cylinders. Call .set(t, angle=, fuel=True, mark=) in update; .phase(angle,
        cylinder=1) says the stroke. Read ref/guides/pieces/engine.md."""
        self._pieces.append(piece_engine.Engine(self, cylinders, at, scale))
        return self._pieces[-1]

    def water(self, x0, x1, y0, y1, z, waves=0.1, deep=1.0):
        """Open water with waves; its front side shows down to z - deep. Call .set(t, amount=1.0, rise=0.0) in update."""
        return world.Water(self, x0, x1, y0, y1, z, waves, deep)

    def cracks(self, x0, x1, z0, z1, gap=0.4):
        """Water in rock, on the cut face: a connected web of cracks. gap is metres between joins.
        Call .set(t, amount=1.0) in update; amount 0 is dry rock."""
        return world.Cracks(self, x0, x1, z0, z1, gap)

    def digging(self, at=(0, 0, 0), turn=0, scale=1.0):
        """The pit, heap and thrown earth where a person plays "dig": give the person's own at, turn and scale.
        Call .set(t, start=0.0, stop=None) in update, with the seconds the move starts and stops."""
        return world.Dig(self, at, turn, scale)

    def pour(self, at, floor=0.0, forward=(0, -1)):
        """Water falling from at (a thing's .spout()) to the height floor, leaving it towards forward.
        Call .set(t, amount=1.0) in update; amount 0 stops it."""
        return world.Pour(self, at, floor, forward)

    @staticmethod
    def stroke(t, start=0.0):
        """A hand pump's handle at t, 1 up and 0 down, in step with the "pump" move that begins at start."""
        return 0.5 + 0.5 * math.cos(math.tau * max(0.0, t - start) / 1.5)

    def smoke(self, at, colour="FFFFFF", size=1.0):
        """Puffs that rise from a point. Call .set(t, amount=1.0) in update."""
        return world.Smoke(self, at, colour, size)

    # ---------------- camera ----------------
    def look(self, position, target, blur=0.0):
        """blur, 0 to 1, softens what lies behind the target: for small things close to the camera."""
        far = (Vector(target) - Vector(position)).length
        dof = self.camera.data.dof
        dof.use_dof = blur > 0.01
        if dof.use_dof:
            dof.focus_distance, dof.aperture_fstop = far, 3.2 / (blur * far)
        self.camera.location = position
        self.camera.rotation_euler = (Vector(target) - Vector(position)).to_track_quat("-Z", "Y").to_euler()

    # ---------------- background and light ----------------
    def stage(self, look="paper", floor=0.0, target=(0.0, 0.0, 1.0), size=1.0):
        """The film's background and its lights, in one of two tested looks.

        "paper": a squared-paper page behind everything, from any camera angle; no floor or walls.
        "workshop": a wooden bench with its top at z = floor and a pegboard wall behind (+Y) the target.
        target is the middle of what is shown; size scales the lights and the room for a larger or smaller subject.
        Call it once for each place in the film where a subject stands.
        Kept only for films made before the cartoon world (kit.place); new films are not told about it."""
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

    def _card(self, text_id, x, y, point=None):
        if text_id not in self.texts:
            raise FilmError(f'"{text_id}" is not in TEXTS: list every text there.')
        if text_id in self.cards:
            raise FilmError(f'"{text_id}" is placed twice: place each text once in build().')
        info = self._picture(text_id)
        w, h = info["w"] / W, info["h"] / H  # half sizes, where the whole picture is -1 to 1
        if w > 0.94 or abs(x) + w > 0.97 or abs(y) + h > 0.97:
            raise FilmError(f'"{text_id}" does not fit the picture there: shorten it or move it towards the middle.')
        card = Card(self.texts[text_id], os.path.join(HERE, "captions3d", info["file"]), x, y, h, None if point is None else Vector(point))
        self.cards[text_id] = card
        return card

    def caption(self, text_id, y=0.66):
        """The big caption, centred; y is from -1 (bottom) to 1 (top)."""
        return self._card(text_id, 0.0, y)

    def label(self, text_id, x, y, point=None):
        """A small label at a fixed place on screen; with `point` (a 3D position), a line goes from it to that point."""
        return self._card(text_id, x, y, point)

    def check_all_placed(self):
        missing = [i for i in self.texts if i not in self.cards]
        if missing:
            raise FilmError(f"These TEXTS are never placed with kit.caption or kit.label: {', '.join(missing[:8])}.")

    def after_update(self, t):
        """Called after the film's update(t): moves the places, and notes the texts of this moment and where they point."""
        for w in self._places:
            w.update(t)
        if self._rooms:
            shown = self._shown_place = place_rules.shown_place(self._go, [w.name for w in self._places])
            for i, c in enumerate(self._rooms):
                c.hide_render = i != shown
            bpy.context.scene.world = self._places[shown].sky_world
        self._go = None  # a choice holds for one frame
        for well in self._wells:
            well.finish()
        for p in self._pieces:
            p.finish()
        bpy.context.view_layer.update()
        if any(p.held for p in self._people):
            for p in self._people:
                p.hand_over()
            bpy.context.view_layer.update()
        for p in self._people:
            p.reach_hands()
        self._shown = []
        tall = SENSOR / 2 / LENS  # half the picture's height at distance 1
        for card in self.cards.values():
            if not card.text["t0"] <= t < card.text["t1"]:
                continue
            end = None
            if card.point is not None:
                local = self.camera.matrix_world.inverted() @ card.point
                if local.z < -1e-3:
                    x, y = local.x / -local.z / (tall * W / H), local.y / -local.z / tall
                    end = (x, y) if abs(x) <= 1 and abs(y) <= 1 else None  # out of view: no line to nowhere
            self._shown.append((card, end))
        for word in self._words:
            if word["t0"] <= t < word["t1"]:
                info = self._picture(word["id"])
                y = WORD_Y_UP if self._face_at(info["w"] / W, info["h"] / H, WORD_Y) else WORD_Y
                self._shown.append((Card(word, os.path.join(HERE, "captions3d", info["file"]), 0.0, y, info["h"] / H, None), None))

    def _face_at(self, w, h, y):
        """True when the face of a person or the head of an animal is behind a card of these half sizes in the middle of
        the picture at height y."""
        tall = SENSOR / 2 / LENS
        heads = []
        for p in self._people:
            if self._rooms and p.place_index is not None and p.place_index != self._shown_place:
                continue  # in the place not shown
            if all(o.hide_render for o in p.root.children_recursive if o.type == "MESH"):
                continue
            at, size = p.root.matrix_world.translation, p.root.matrix_world.to_scale().z  # the root carries the person's scale
            heads.append((at + Vector((0, 0, 1.55 * size)), 0.22 * size))
        for a in self._animals:  # the head bone, so it follows the head down when the animal eats or rests
            if not all(o.hide_render for o in a.shown):
                heads.append(a.head())
        for point, half in heads:
            local = self.camera.matrix_world.inverted() @ point
            if local.z >= -1e-3:
                continue
            fx, fy = local.x / -local.z / (tall * W / H), local.y / -local.z / tall
            reach = half / -local.z / tall  # half a head, as a part of half the picture
            if abs(fx) < w + reach * H / W and abs(fy - y) < h + reach:
                return True
        return False

    def draw_cards(self, path):
        """Lays the texts of this moment over the drawn picture, so no blur, light or object of the scene touches them."""
        if self._shown:
            overlay.lay(path, [(c.file, c.x, c.y, c.half_h, end) for c, end in self._shown], self._lead, W)
