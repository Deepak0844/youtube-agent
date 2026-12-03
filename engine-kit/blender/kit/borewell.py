"""A borewell cut open at the ground's front face, and what goes into it. Written by the app, not by a film.

Every part is held by something that can be seen (a cable, a pipe, a frame) and fits the hole. Everything is worked out
from what update asks for, never from the last frame."""
import math
import random

import bmesh
import bpy
from mathutils import Vector

from cast import FilmError
from world import HOLE, LAYERS, colour, mesh

HOIST = 2.4  # how high the pump's hoist stands
STEP = 0.08  # the plug of undrilled ground is made of slices this tall


def _clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


class Borewell:
    def __init__(self, kit, x, deep, width, layers):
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
        w.ground(layers, [(x - width / 2, x + width / 2, -deep, 0.0)])
        self._plug(w, layers)
        self._water = kit.box("well_water", x - width / 2 + 0.01, x + width / 2 - 0.01, width * 0.97, HOLE - 0.02, -1, 0, kit.mat("well_water", "2388C4", rough=0.15, glow=0.08), bevel=0)
        self._top = kit.box("well_surface", x - width / 2 + 0.01, x + width / 2 - 0.01, 0.02, 0.06, -0.015, 0.015, kit.mat("well_shine", "9BE0FA", rough=0.1, glow=0.2), bevel=0)
        self._casings, self._used = {}, set()
        self._bucket, self._pump, self._chips = self._build_bucket(), self._build_pump(), self._build_chips()
        self.set(0.0)
        self.finish()

    def _plug(self, w, layers):
        """The ground not yet drilled: thin slices in the colour of the layer at that depth."""
        a, b = self.x - self.width / 2, self.x + self.width / 2
        tops = {kind: colour(f"ground_{kind}", LAYERS[kind][0], 0.95) for kind, _ in layers}

        def edge(x, k):  # the same wavy line between layers as World.ground draws
            return 0.0 if k == 0 else 0.15 * math.sin(x * 0.75 + k * 2.1) + 0.08 * math.sin(x * 1.9 + k) + 0.04 * math.sin(x * 4.3 + k * 1.7)

        def kind_at(z):
            depth = 0.0
            for k, (kind, thick) in enumerate(layers):
                depth += thick
                if z > -depth + edge(self.x, k + 1):
                    return kind
            return layers[-1][0]

        self._slices = []
        n = math.ceil(self.deep / STEP)
        for i in range(n):
            hi, lo = -i * STEP, -min(self.deep, (i + 1) * STEP)
            o = mesh(w, "plug", [(a, -0.002, lo), (b, -0.002, lo), (b, -0.002, hi), (a, -0.002, hi)], [(0, 1, 2, 3)], tops[kind_at((hi + lo) / 2)])
            self._slices.append((-hi, o))
        self._cap = self.kit.box("well_cap_ground", a, b, 0.0, HOLE, -0.12, 0.001, w.front[1], bevel=0)

    def set(self, depth, water=None):
        """depth: metres drilled so far (0 is untouched ground). water: how far below ground the water stands, or None."""
        depth = _clamp(depth, 0.0, self.deep)
        for top, o in self._slices:
            o.hide_render = top + STEP / 2 < depth
        self._cap.hide_render = depth > 0.02
        wet = water is not None and water < depth - 0.02
        self._water.hide_render = self._top.hide_render = not wet
        if wet:
            water = max(0.0, water)
            self._water.location.z = -(water + depth) / 2
            self._water.scale.z = depth - water
            self._top.location.z = -water

    def finish(self):
        """Run by the kit after every update: a part the film did not ask for at this moment is not there. (Without this
        a part would keep the pose of whichever frame was drawn before.)"""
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
        half = self.width / 2 + 0.22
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
