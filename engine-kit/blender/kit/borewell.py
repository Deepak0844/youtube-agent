"""A borewell cut open at the ground's front face, and what goes into it. Written by the app, not by a film.

Every part is held by something that can be seen (a cable, a pipe, a frame) and fits the hole. Everything is worked out
from what update asks for, never from the last frame."""
import math
import random

import bmesh
import bpy

from cast import FilmError
from world import BELOW, HOLE, LAYERS, colour, mesh

HOIST = 2.4  # how high the pump's hoist stands
STEP = 0.08  # the plug of undrilled ground is made of slices this tall
SEE_THROUGH = 0.55  # how solid water in a hole looks: less than 1, or it reads as a blue block
DAMP = 0.34  # how much the ground below the water level is darkened: its sand and stones stay in view


def _clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


class Borewell:
    def __init__(self, kit, x, deep, width, layers, well=None):
        if not kit._places or not kit._places[-1].cut:
            raise FilmError("kit.borewell needs a kit.place(..., cut=metres) before it.")
        w = kit._places[-1]
        if not 1.0 <= deep <= w.cut - 0.2:
            raise FilmError(f"kit.borewell: deep must be from 1 to {w.cut - 0.2:.1f} here (the cut shows {w.cut} m).")
        self.kit, self.x, self.deep, self.width = kit, x, deep, width
        self.y = width / 2  # the middle of what stands in the hole
        layers = list(layers or w.layers)
        if tuple(w.root.location) != (0.0, 0.0, 0.0) or w.size != 1:
            raise FilmError("kit.borewell works in a place with the default around and size.")
        if not 0.4 <= width <= 0.9:
            raise FilmError("kit.borewell: width must be from 0.4 to 0.9.")
        if sum(thick for _, thick in layers) < deep:
            raise FilmError("kit.borewell: the layers together must be at least as thick as deep.")
        a, b = x - width / 2, x + width / 2
        self._wide, self._dug = well if well else (width, 0.0)
        if well and not (width + 0.3 <= self._wide <= 2.4 and 0.3 <= self._dug <= min(3.5, deep - 0.2)):
            raise FilmError(f"kit.borewell: well is (wide, deep): wide from {width + 0.3:.1f} to 2.4, deep from 0.3 to {min(3.5, deep - 0.2):.1f}.")
        left, right = x - self._wide / 2, x + self._wide / 2
        self._edges = (left, a, b, right)
        if well:  # one room shaped like the dug well with the narrow hole under it
            w.ground(layers, [(left, a, -self._dug, 0.0), (a, b, -deep, 0.0), (b, right, -self._dug, 0.0)], walls=False)
            self._walls(w, [(left, 0.0), (left, -self._dug), (a, -self._dug), (a, -deep), (b, -deep), (b, -self._dug), (right, -self._dug), (right, 0.0)])
        else:
            w.ground(layers, [(a, b, -deep, 0.0)])
        self._plug(w, layers)
        water = kit.mat("well_water", "1F6F9C", rough=0.06, alpha=SEE_THROUGH, glow=0.03)
        shine = kit.mat("well_shine", "9FD8F2", rough=0.1, glow=0.15)
        # [the dug well's width, the narrow hole under it]: water and its surface line
        # in the narrow hole the water stays behind what stands in it, so the pump and its glow are never veiled
        self._water = [kit.box("well_water", p + 0.01, q - 0.01, y, HOLE - 0.02, -1, 0, water, bevel=0) for p, q, y in ((left, right, 0.03), (a, b, width * 0.97))]
        self._top = [kit.box("well_surface", p + 0.01, q - 0.01, 0.02, 0.06, -0.012, 0.012, shine, bevel=0) for p, q in ((left, right), (a, b))]
        self._build_damp(w)
        self._lining, self._mud = self._build_lining() if well else ([], [])
        self._at, self._wet, self._well = (0.0, None), None, None
        self._casings, self._used = {}, set()
        self._bucket, self._pump, self._chips = self._build_bucket(), self._build_pump(), self._build_chips()
        self.finish()

    def _plug(self, w, layers):
        """The ground not yet drilled: thin slices in the colour of the layer at that depth."""
        tops = {kind: colour(f"ground_{kind}", LAYERS[kind][0], 0.95) for kind, _ in layers}

        def edge(x, k):  # the same wavy line between layers as World.ground draws
            return 0.0 if k == 0 else 0.15 * math.sin(x * 0.75 + k * 2.1) + 0.08 * math.sin(x * 1.9 + k) + 0.04 * math.sin(x * 4.3 + k * 1.7)

        def kind_at(z, x):
            depth = 0.0
            for k, (kind, thick) in enumerate(layers):
                depth += thick
                if z > -depth + edge(x, k + 1):
                    return kind
            return layers[-1][0]

        left, a, b, right = self._edges
        self._slices, self._caps = [], []  # (column, its top below ground, object)
        columns = [(1, a, b, self.deep)] + ([(0, left, a, self._dug), (2, b, right, self._dug)] if self._dug else [])
        for column, p, q, deep in columns:
            n = math.ceil((q - p) / 0.1)  # strips narrow enough to follow the wavy lines between the layers
            xs = [p + (q - p) * j / n for j in range(n + 1)]
            for i in range(math.ceil(deep / STEP)):
                hi, lo = -i * STEP, -min(deep, (i + 1) * STEP)
                kinds = [kind_at((hi + lo) / 2, (u + v) / 2) for u, v in zip(xs, xs[1:])]
                used = sorted(set(kinds))
                verts = [(x, -0.002, z) for z in (lo, hi) for x in xs]
                o = mesh(w, "plug", verts, [(j, j + 1, n + 2 + j, n + 1 + j) for j in range(n)], tops[used[0]])
                for kind in used[1:]:
                    o.data.materials.append(tops[kind])
                for face, kind in zip(o.data.polygons, kinds):
                    face.material_index = used.index(kind)
                self._slices.append((column, -hi, o))
            self._caps.append((column, self.kit.box("well_cap_ground", p, q, 0.0, HOLE, -0.12, 0.001, w.front[1], bevel=0)))

    def _walls(self, w, outline):
        """The inside of the dug well and the hole under it: the back, and a face along every edge but the mouth."""
        n = len(outline)
        verts = [(x, y, z) for y in (0.0, HOLE) for x, z in outline]
        faces = [tuple(range(n, 2 * n))] + [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)]
        w.face.append(mesh(w, "hole", verts, faces, colour("hole_soil", "4A372A", 0.95)))

    def _build_lining(self):
        """Stones down both sides of the dug well and along its mouth, and the mud at its bottom."""
        rnd, kit = random.Random(31), self.kit
        stone = [kit.mat("lining_pale", "C9BFAE", rough=0.9), kit.mat("lining_dark", "A89C8B", rough=0.9)]
        left, _, _, right = self._edges
        lining = []  # (metres below ground, object)
        for p, q in ((left, left + 0.14), (right - 0.14, right)):
            z = 0.0
            while z < self._dug - 0.01:
                tall = min(rnd.uniform(0.17, 0.25), self._dug - z)
                lining.append((z, kit.box("well_stone", p, q, -0.01, 0.16, -z - tall + 0.012, -z, stone[len(lining) % 2], bevel=0.02)))
                z += tall
            for i in range(3):  # the rim at the mouth
                lining.append((0.0, kit.ball("well_rim", ((p + q) / 2 + (i - 1) * 0.13, 0.05 + 0.07 * i, 0.04), (0.1, 0.09, 0.06), stone[(i + 1) % 2], sub=2)))
        wet = kit.mat("well_mud", "8A5A2C", rough=0.2)
        mud = [kit.ball("well_mud", (rnd.uniform(left + 0.25, right - 0.25), rnd.uniform(0.15, 0.7), 0), (rnd.uniform(0.2, 0.34), 0.2, 0.1), wet, sub=2) for _ in range(9)]
        return lining, mud

    def _build_damp(self, w):
        """The darkening of the ground below the water level, and the level's line: five spans across the cut, so that
        neither runs over an open hole."""
        damp = self.kit.mat("damp_ground", "14222E", rough=0.9, alpha=DAMP)
        line = self.kit.mat("water_level", "CDEFFB", rough=0.2, glow=0.5)
        self._floor, self._half = -(w.cut + BELOW), w.half
        self._damp = [self.kit.box("damp", -0.5, 0.5, -0.084, -0.08, -0.5, 0.5, damp, bevel=0) for _ in range(5)]
        self._level = [self.kit.box("water_level", -0.5, 0.5, -0.095, -0.088, -0.012, 0.012, line, bevel=0) for _ in range(5)]
        for o in self._damp:
            o.visible_shadow = False

    def set(self, depth, water=None):
        """depth: metres drilled so far (0 is untouched ground). water: how far below ground the water stands, or None."""
        self._at = (_clamp(depth, 0.0, self.deep), water)

    def well(self, depth, water=None, mud=0.0, lined=True):
        """The dug well at this moment (needs kit.borewell(..., well=(wide, deep))): depth metres dug, water how far
        below ground it stands, mud 0 to 1 at the bottom, lined=False for a bare scoop in the ground."""
        if not self._dug:
            raise FilmError("hole.well needs kit.borewell(..., well=(wide, deep)).")
        self._well = (_clamp(depth, 0.0, self._dug), water, _clamp(mud), lined)

    def groundwater(self, level):
        """The water in the ground itself: below level metres the sand and stones are damp and darker, under a level line."""
        self._wet = max(0.0, level)

    def _lay(self):
        """Draw what set, well and groundwater asked for. Done once all of them are known, whatever their order."""
        depth, water = self._at
        dug, well_water, mud, lined = self._well or (0.0, None, 0.0, False)
        opened = (dug, max(depth, dug), dug)  # how far each column is open: left of the hole, the hole, right of it
        for column, top, o in self._slices:
            o.hide_render = top + STEP / 2 < opened[column]
        for column, cap in self._caps:
            cap.hide_render = opened[column] > 0.02
        if well_water is None or well_water >= dug - 0.02:
            well_water = None
        else:
            well_water = max(0.0, well_water)
        if water is None or water >= depth - 0.02:
            water = None
        else:
            water = max(0.0, water)
        # under the dug well the narrow hole holds its own water
        low = None if water is None or (dug and depth <= dug + 0.02) else max(water, dug)
        spans = ((well_water, dug, well_water), (low, depth, water if low is not None and (not dug or water > dug) else None))
        for box, line, (hi, lo, surface) in zip(self._water, self._top, spans):
            box.hide_render = hi is None or lo - hi < 0.02
            line.hide_render = box.hide_render or surface is None
            if not box.hide_render:
                box.location.z, box.scale.z = -(hi + lo) / 2, lo - hi
                line.location.z = -hi
        for z, o in self._lining:
            o.hide_render = not (lined and dug > z + 0.05)
        for i, o in enumerate(self._mud):
            o.hide_render = not (mud > 0.02 and dug > 0.3)
            o.location.z, o.scale.z = -dug, 0.2 * mud * (0.6 + 0.4 * (i % 3) / 2)
        self._lay_damp(depth, dug)

    def _lay_damp(self, depth, dug):
        left, a, b, right = self._edges
        half = self._half
        spans = ((-half, left, 0.0), (left, a, dug), (a, b, max(depth, dug)), (b, right, dug), (right, half, 0.0))
        for box, line, (p, q, open_to) in zip(self._damp, self._level, spans):
            level = self._wet
            top = 0.0 if level is None else -max(level, open_to)
            box.hide_render = level is None or q - p < 0.01
            line.hide_render = box.hide_render or level < open_to
            if not box.hide_render:
                box.location, box.scale = ((p + q) / 2, box.location.y, (top + self._floor) / 2), (q - p, 1.0, top - self._floor)
                line.location.x, line.location.z, line.scale.x = (p + q) / 2, top, q - p

    def finish(self):
        """Run by the kit after every update: a part the film did not ask for at this moment is not there. (Without this
        a part would keep the pose of whichever frame was drawn before.)"""
        self._lay()
        self._wet, self._well = None, None  # asked for again on every frame, like the parts below
        parts = {"bucket": self._bucket["all"], "pump": self._pump["all"], "chips": self._chips["all"]}
        parts.update({key: c["all"] for key, c in self._casings.items()})
        for key, objects in parts.items():
            if key not in self._used:
                self.kit.visible(objects, False)
        self._used = set()

    def _hoist(self, name, tall):
        """Two legs and a beam with a pulley over the mouth: what a cable hangs from."""
        kit, x, y = self.kit, self.x, self.y
        wood = kit.mat(f"{name}_wood", "8A5A33", rough=0.8)
        half = self.width / 2 + 0.22
        parts = [kit.box(f"{name}_leg", x + s * half - 0.05, x + s * half + 0.05, y - 0.05 + 0.2, y + 0.05 + 0.2, 0.0, tall, wood) for s in (-1, 1)]
        parts.append(kit.box(f"{name}_beam", x - half - 0.09, x + half + 0.09, y - 0.05 + 0.2, y + 0.25, tall - 0.04, tall + 0.08, wood))
        parts.append(kit.cyl(f"{name}_pulley", (x, y + 0.05, tall - 0.1), 0.1, 0.05, kit.mat(f"{name}_wheel", "AEB9C2", rough=0.3, metal=0.6), rot=(math.pi / 2, 0, 0)))
        return parts

    # ---------------- what goes in ----------------
    def _shell(self, name, r, z0, z1, material, group, half=True, thick=0.03):
        """A pipe standing at the hole's middle, cut open towards the camera (half=False: whole)."""
        bm = bmesh.new()
        n = 24
        angles = [math.pi * i / n for i in range(n + 1)] if half else [2 * math.pi * i / n for i in range(n + 1)]
        rings = [[bm.verts.new((self.x + rad * math.cos(a), self.y + rad * math.sin(a), z)) for a in angles] for z, rad in ((z0, r), (z1, r), (z1, r - thick), (z0, r - thick))]
        for j in range(4):
            lo, hi = rings[j], rings[(j + 1) % 4]
            for i in range(n):
                bm.faces.new((lo[i], lo[i + 1], hi[i + 1], hi[i]))
        if half:  # the two cut edges
            for i in (0, n):
                bm.faces.new([ring[i] for ring in rings])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return self.kit.from_bm(name, bm, material, group)

    def _empty(self, name):
        o = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(o)
        return o

    @staticmethod
    def _under(parent, group):
        for o in group:
            o.parent = parent

    def casing(self, length, amount=1.0, show=True):
        """The casing pipe, length metres, lowered on a cable from a hoist: amount 0 it hangs above the mouth, 1 it is in."""
        length = round(max(0.5, min(length, self.deep)), 2)
        key = f"casing_{length}"
        if key not in self._casings:
            self._casings[key] = self._build_casing(length)
        c = self._casings[key]
        self._used.add(key)
        a = _clamp(amount)
        c["top"].location.z = (1 - a) * (length + 0.15)  # its bottom starts at the mouth
        end = (1 - a) * (length + 0.15)
        self.kit.set_pts(c["cable"], [(self.x, self.y + 0.05, end + 0.35), (self.x, self.y + 0.05, c["tall"] - 0.1)])
        self.kit.visible(c["pipe"], show)
        self.kit.visible([c["cable"], *c["slings"], *c["hoist"]], show and a < 0.999)

    def _build_casing(self, length):
        kit, group = self.kit, []
        top = self._empty("casing")
        r = self.width * 0.46
        grey, rim = kit.mat("casing", "C3CDD4", rough=0.45), kit.mat("casing_rim", "8D9AA5", rough=0.45)
        self._shell("casing", r, -length, 0.0, grey, group)
        z = 0.0
        while z >= -length + 0.05:
            self._shell("casing_collar", r + 0.025, z - 0.07, z, rim, group, thick=0.04)
            z -= 0.9
        dark = kit.mat("cable", "2A2D31", rough=0.5)
        slings = [kit.tube("casing_sling", [(self.x + s * (r - 0.02), self.y + 0.05, 0.0), (self.x, self.y + 0.05, 0.35)], 0.014, dark) for s in (-1, 1)]
        self._under(top, group + slings)
        tall = length + 0.75
        cable = kit.tube("casing_cable", [(self.x, self.y, 0.35), (self.x, self.y, tall)], 0.014, dark)
        hoist = self._hoist("casing_hoist", tall)
        return {"top": top, "pipe": group, "slings": slings, "cable": cable, "hoist": hoist, "tall": tall, "all": group + slings + [cable] + hoist}

    def pump(self, depth, t=0.0, running=False, flow=None, valve=False, hot=0.0, show=True):
        """The submersible pump, its bottom depth metres down, hung on its riser pipe. running: impellers turn (give t).
        flow: how far below ground the water in the riser reaches (None: empty; 0: at the mouth). valve: the one-way
        flap shows, shut when not running. hot: 0 to 1, the motor glows red."""
        p = self._pump
        self._used.add("pump")
        depth = _clamp(depth, 0.2, self.deep - 0.05)
        base = -depth
        p["top"].location.z = base
        self.kit.visible(p["body"], show)
        for i, o in enumerate(p["spin"]):
            o.rotation_euler.z = (t * 14 + i) if running else float(i)
        neck = base + p["tall"]
        mouth = 0.18
        r = p["r"]
        for o, dx in ((p["riser_l"], -r * 0.42), (p["riser_r"], r * 0.42)):
            self.kit.set_pts(o, [(self.x + dx, self.y, neck), (self.x + dx, self.y, max(neck, mouth))])
            o.hide_render = not show
        self.kit.set_pts(p["cable"], [(self.x + r * 0.95, self.y - 0.02, base + 0.35), (self.x + r * 0.95, self.y - 0.02, max(neck, mouth))])
        p["cable"].hide_render = not show
        lowering = show and neck < 0.15  # until it is out of sight below ground, the hoist holds its pipe
        self.kit.set_pts(p["hang"], [(self.x, self.y + 0.05, mouth), (self.x, self.y + 0.05, HOIST - 0.1)])
        self.kit.visible([p["hang"], *p["hoist"]], show and (neck > -1.5 or lowering and depth < self.deep * 0.9))
        up = None if flow is None else -max(0.0, flow)
        filled = show and up is not None and up > neck + 0.02
        p["column"].hide_render = not filled
        if filled:
            p["column"].location = (self.x, self.y + 0.02, (neck + up) / 2)
            p["column"].scale.z = up - neck
        for i, o in enumerate(p["bands"]):  # lighter bands that travel up while it pumps
            z = neck + ((t * 1.6 + i * 0.7) % 4.9)
            o.location = (self.x, self.y + 0.02, z)
            o.hide_render = not (filled and running and z < up - 0.05)
        self.kit.visible(p["flap"], show and valve)
        for o in p["flap"]:
            if o.name.startswith("valve_leaf"):
                o.rotation_euler.y = -1.1 if running else 0.0
        red = _clamp(hot)
        p["skin"].inputs["Base Color"].default_value = (0.09 + 0.7 * red, 0.11 * (1 - red) + 0.03, 0.13 * (1 - red) + 0.01, 1)
        p["skin"].inputs["Emission Color"].default_value = (1.0, 0.12, 0.02, 1)
        p["skin"].inputs["Emission Strength"].default_value = 0.8 * red

    def _build_pump(self):
        kit, x, y = self.kit, self.x, self.y
        r = self.width * 0.32
        steel = kit.mat("pump_steel", "AEB9C2", rough=0.3, metal=0.6)
        motor = kit.mat("pump_motor", "56606A", rough=0.35, metal=0.4)
        brass = kit.mat("pump_wheel", "F2A91F", rough=0.35, metal=0.3)
        top = self._empty("pump")
        body, wheels, flap = [], [], []
        kit.cyl("motor", (x, y, 0.27), r, 0.5, motor, body)
        for z in (0.03, 0.52):
            kit.cyl("motor_ring", (x, y, z), r * 1.06, 0.06, steel, body)
        for a in range(5):  # the strainer where water goes in
            ang = math.pi * (0.1 + 0.2 * a)
            kit.cyl("strainer", (x + r * 0.9 * math.cos(ang), y + r * 0.9 * math.sin(ang), 0.64), 0.018, 0.2, steel, body)
            kit.cyl("strainer", (x + r * 0.9 * math.cos(ang), y - r * 0.9 * math.sin(ang), 0.64), 0.012, 0.2, steel, body)
        self._shell("pump_case", r, 0.74, 1.34, steel, body, thick=0.025)
        kit.cyl("shaft", (x, y, 0.8), 0.025, 1.1, steel, body)
        for i in range(4):
            wheel = self._empty("impeller")
            wheel.location = (x, y, 0.82 + i * 0.14)
            parts = []
            kit.cyl("impeller_disc", (0, 0, 0), r * 0.82, 0.035, brass, parts)
            for k in range(5):
                a = 2 * math.pi * k / 5
                blade = kit.box("impeller_blade", -r * 0.34, r * 0.34, -0.012, 0.012, 0.0, 0.07, brass, parts, bevel=0)
                blade.location = (r * 0.42 * math.cos(a), r * 0.42 * math.sin(a), 0.045)
                blade.rotation_euler.z = a + 0.7
            for o in parts:
                o.parent = wheel
            wheels.append(wheel)
            body += parts
            wheel.parent = top
        kit.cyl("pump_head", (x, y, 1.39), r * 1.02, 0.1, steel, body)
        for o in body:
            if o.parent is None:
                o.parent = top
        leaf = kit.box("valve_leaf", -r * 0.36, r * 0.36, -0.06, 0.06, -0.018, 0.018, kit.mat("valve_red", "E8472F", rough=0.4), flap, bevel=0)
        leaf.location, leaf.parent = (x, y - 0.03, 1.52), top
        pipe = kit.mat("riser", "6F7C87", rough=0.3, metal=0.5)
        riser_l = kit.tube("riser", [(x, y, 0), (x, y, 1)], 0.022, pipe)
        riser_r = kit.tube("riser", [(x, y, 0), (x, y, 1)], 0.022, pipe)
        column = kit.box("riser_water", -r * 0.34, r * 0.34, -0.03, 0.03, -0.5, 0.5, kit.mat("riser_water", "35B4F0", rough=0.15, glow=0.25), bevel=0)
        bands = [kit.box("riser_band", -r * 0.34, r * 0.34, -0.034, -0.03, -0.09, 0.09, kit.mat("riser_band", "A8E4FB", rough=0.2, glow=0.35), bevel=0) for _ in range(7)]
        cable = kit.tube("pump_cable", [(x, y, 0), (x, y, 1)], 0.012, kit.mat("pump_cable", "F2C62F", rough=0.5))
        hang = kit.tube("pump_hang", [(x, y, 0), (x, y, 1)], 0.014, kit.mat("cable", "2A2D31", rough=0.5))
        skin = next(n for n in motor.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        hoist = self._hoist("pump_hoist", HOIST)
        everything = body + flap + bands + [riser_l, riser_r, column, cable, hang] + hoist
        return {"top": top, "all": everything, "hoist": hoist, "body": body, "flap": flap, "riser_l": riser_l, "riser_r": riser_r,
                "column": column, "bands": bands, "cable": cable, "hang": hang, "skin": skin, "tall": 1.44, "r": r, "spin": wheels}

    def bucket(self, down, show=True):
        """A bucket on a rope over a pulley frame above the hole: down is how far below ground the bucket's base is."""
        p = self._bucket
        self._used.add("bucket")
        base = -_clamp(down, -0.75, self.deep - 0.05)
        scale = p["pail"].scale
        p["pail"].set(at=(self.x, self.y, base), show=show)
        self.kit.set_pts(p["drop"], [(self.x, self.y, 1.4), (self.x, self.y, base + 0.45 * scale)])
        p["drop"].hide_render = not show
        self.kit.visible(p["frame"], show)

    def _build_bucket(self):
        kit, x, y = self.kit, self.x, self.y
        wood = kit.mat("frame_wood", "8A5A33", rough=0.8)
        half = self._wide / 2 + 0.22
        frame = [kit.box("post", x + s * half - 0.05, x + s * half + 0.05, y - 0.05, y + 0.05, 0.0, 1.5, wood) for s in (-1, 1)]
        frame.append(kit.box("beam", x - half - 0.09, x + half + 0.09, y - 0.05, y + 0.05, 1.46, 1.58, wood))
        frame.append(kit.cyl("pulley", (x, y - 0.07, 1.4), 0.1, 0.05, kit.mat("pulley", "AEB9C2", rough=0.3, metal=0.6), rot=(math.pi / 2, 0, 0)))
        rope = kit.mat("rope", "E4CF9A", rough=0.9)
        drop = kit.tube("rope_down", [(x, y, 0), (x, y, 1)], 0.014, rope)
        frame.append(kit.tube("rope_tied", [(x, y - 0.07, 1.5), (x + half, y - 0.07, 0.75)], 0.014, rope))
        pail = kit.add("bucket", at=(x, y, 0.0), scale=min(1.0, (self.width - 0.08) / 0.34))
        return {"frame": frame, "drop": drop, "pail": pail, "all": frame + [drop] + list(pail.parts)}

    def chips(self, t, depth, on=True):
        """Rock broken by the drill, blown up the hole to a heap at the mouth. depth: where the bit is now."""
        self._used.add("chips")
        bits, heap = self._chips["bits"], self._chips["heap"]
        depth = _clamp(depth, 0.0, self.deep)
        for o, phase, side, across in bits:
            u = (t * 0.9 + phase) % 1.0
            o.location = (self.x + side * self.width * across * (0.75 + 0.2 * math.sin(9 * u + phase * 7)), 0.01, -depth * (1 - u))
            o.hide_render = not (on and depth > 0.15)
        grow = _clamp(depth / self.deep * 1.6)
        for i, o in enumerate(heap):
            o.hide_render = grow <= 0.05
            o.scale = tuple(s * max(0.05, grow) for s in (0.17 - 0.04 * i, 0.12, 0.09 - 0.02 * i))

    def _build_chips(self):
        rnd, kit = random.Random(21), self.kit
        stone = [kit.mat("chip_dark", "5E5850", rough=0.95), kit.mat("chip_pale", "C9BFB0", rough=0.95)]
        bits = []
        for i in range(40):
            o = kit.ball("chip", (0, 0, 0), rnd.uniform(0.035, 0.065), stone[i % 2], sub=1)
            for p in o.data.polygons:
                p.use_smooth = False
            bits.append((o, rnd.random(), rnd.choice((-1, 1)), rnd.uniform(0.28, 0.46)))
        heap = [kit.ball("heap", (self.x - self.width / 2 - 0.1 - 0.1 * i, 0.08, 0.02), (0.17 - 0.04 * i, 0.12, 0.09 - 0.02 * i), stone[1], sub=2) for i in range(3)]
        return {"bits": bits, "heap": heap, "all": [b[0] for b in bits] + heap}
