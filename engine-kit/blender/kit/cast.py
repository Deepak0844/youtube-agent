"""The cartoon world's people and objects, loaded from the model library. Written by the app, not by a film.

Everything is worked out from the time asked for, never from the frame drawn before: frames are drawn in any order."""
import json
import math
import os

import bpy
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
WORLD = os.path.join(HERE, "world")
MOVE_FPS = 24
FADE = 0.25                                     # seconds from one movement into the next
LOOPS = {"stand", "walk", "run", "wave", "think", "carry", "dig", "hammer", "pump", "climb", "swim", "float"}
IN_WATER = {"swim", "float"}  # on a path these keep their own legs: a swimmer does not walk
STRIDE = {"walk": 1.2, "run": 2.4}              # metres for one round of the movement
RUN_FROM = 2.2                                  # metres a second: faster than this is running
UPPER = ("spine", "chest", "neck", "head", "shoulder", "upperarm", "forearm", "hand")
PALM = 0.6  # how far along the hand bone the middle of the palm is


class FilmError(Exception):
    """A mistake in film.py, in words its author can act on."""


# What a material's last word gives it: size of the pattern, how far it goes lighter and darker, bumps, stretch.
SURFACES = {
    "leaves": (3.4, 0.45, 0.8, (1, 1, 1)), "bark": (5.0, 0.28, 0.6, (1, 1, 0.25)), "plaster": (1.2, 0.06, 0.05, (1, 1, 1)), "concrete": (4.0, 0.09, 0.12, (1, 1, 1)), "wood": (2.4, 0.22, 0.15, (6, 6, 0.6)),
    "earth": (2.2, 0.14, 0.30, (1, 1, 1)), "grass": (1.6, 0.18, 0.35, (1, 1, 1)), "asphalt": (9.0, 0.13, 0.20, (1, 1, 1)), "paving": (5.0, 0.10, 0.15, (1, 1, 1)),
    "soil": (3.0, 0.30, 0.9, (1, 1, 1)), "sand": (2.4, 0.20, 0.8, (0.6, 1, 1.6)), "clay": (1.8, 0.18, 0.7, (0.4, 1, 2.2)), "gravel": (6.0, 0.25, 1.0, (1, 1, 1)), "rock": (1.6, 0.22, 1.0, (0.4, 1, 2.0)), "wetrock": (1.6, 0.28, 1.0, (0.5, 1, 1.8)),
    "water": (0.9, 0.16, 0.0, (1, 1.6, 1)),
}


def lin(h):
    return tuple((v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)))


def dress(m):
    """Gives a plain coloured material the surface its name asks for. Asking twice changes nothing."""
    kind = m.name.split(".")[0].split("_")[-1]
    if kind not in SURFACES or "dressed" in m:
        return m
    m["dressed"] = True
    size, vary, bumps, stretch = SURFACES[kind]
    t = m.node_tree
    b = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
    c = b.inputs["Base Color"].default_value[:3]
    co, place, puff, spread, mix = (t.nodes.new(n) for n in ("ShaderNodeTexCoord", "ShaderNodeMapping", "ShaderNodeTexNoise", "ShaderNodeMapRange", "ShaderNodeMix"))
    t.links.new(co.outputs["Object"], place.inputs["Vector"])
    place.inputs["Scale"].default_value = stretch
    t.links.new(place.outputs[0], puff.inputs["Vector"])
    puff.inputs["Scale"].default_value, puff.inputs["Detail"].default_value = size, 5
    t.links.new(puff.outputs[0], spread.inputs["Value"])
    spread.inputs["From Min"].default_value, spread.inputs["From Max"].default_value = 0.34, 0.66
    mix.data_type = "RGBA"
    t.links.new(spread.outputs[0], mix.inputs["Factor"])
    mix.inputs["A"].default_value, mix.inputs["B"].default_value = (*(v * (1 - vary) for v in c), 1), (*(min(1.0, v * (1 + vary)) for v in c), 1)
    t.links.new(mix.outputs["Result"], b.inputs["Base Color"])
    if bumps:
        n = t.nodes.new("ShaderNodeBump")
        n.inputs["Strength"].default_value, n.inputs["Distance"].default_value = bumps, 0.05
        t.links.new(puff.outputs[0], n.inputs["Height"])
        t.links.new(n.outputs[0], b.inputs["Normal"])
    return m


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def pick(what, name, names):
    if name not in names:
        raise FilmError(f'There is no {what} "{name}". {what.capitalize()}s: {", ".join(names)}.')
    return name


class Library:
    def __init__(self):
        with open(os.path.join(WORLD, "catalog.json"), encoding="utf-8") as f:
            self.catalog = json.load(f)
        # The owner's kept objects, when this film has some. Ours wins on a name clash.
        mine = os.path.join(WORLD, "mine", "catalog.json")
        if os.path.isfile(mine):
            with open(mine, encoding="utf-8") as f:
                for name, entry in json.load(f).items():
                    self.catalog["objects"].setdefault(name, entry)
        self._moves = None
        self._animal_moves = {}
        self._once = {}

    def adopt(self, name, parts, entry):
        """Takes in an object the film built itself: from now on it is copied like one of the library's."""
        file = f"built:{name}"
        for o in parts:
            for c in o.users_collection:
                c.objects.unlink(o)
        self._once[file] = parts
        self.catalog["objects"][name] = {**entry, "group": "built", "file": file}

    def load(self, file):
        """The new objects a model file brings, with its actions removed again."""
        before = set(bpy.data.objects)
        bpy.ops.object.select_all(action="DESELECT")
        bpy.ops.import_scene.gltf(filepath=os.path.join(WORLD, "models", file), bone_heuristic="BLENDER")
        new = [o for o in bpy.data.objects if o not in before]
        for o in new:  # shapes the importer makes to draw bones with
            if o.type == "MESH" and not o.users_scene:
                bpy.data.objects.remove(o)
        return [o for o in bpy.data.objects if o not in before and o.users_scene]

    def copy(self, file, paint=None):
        """The parts of a model (without bones), sharing one stored copy; `paint` recolours its main material."""
        if file not in self._once:
            parts = [o for o in self.load(file) if o.type == "MESH"]
            for o in parts:
                o.matrix_world = o.matrix_world.copy()
                o.parent = None
                for c in o.users_collection:
                    c.objects.unlink(o)
            self._once[file] = parts
        if (file, paint) not in self._once:
            mats = {}
            for o in self._once[file]:
                for s in o.material_slots:
                    m = s.material
                    if m and m not in mats:
                        if paint and m.name.startswith("main"):
                            mats[m] = m.copy()
                            mats[m].name = m.name.split(".")[0]
                            next(n for n in mats[m].node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (*lin(paint), 1)
                        else:
                            mats[m] = m
            # dressed only now, so a painted copy starts from a plain colour
            self._once[file, paint] = {m: dress(c.copy() if c is m else c) for m, c in mats.items()}
        out = []
        for o in self._once[file]:
            n = o.copy()
            bpy.context.scene.collection.objects.link(n)
            for s in n.material_slots:
                if s.material:
                    m = self._once[file, paint][s.material]
                    s.link = "OBJECT"
                    s.material = m
            out.append(n)
        return out

    def moves(self):
        """{move: {bone: [(turn, shift), ...] for each 1/24 s}}, read once from the hero's file."""
        if self._moves is None:
            had = set(bpy.data.actions)
            objs = self.load(self.catalog["people"]["hero"]["file"])
            found = {}
            for act in [a for a in bpy.data.actions if a not in had]:
                name = next((m for m in self.catalog["moves"] if act.name == m or act.name.startswith((m + "_", m + "."))), None)
                if name:
                    found[name] = self._read(act)
                bpy.data.actions.remove(act)
            for o in objs:
                bpy.data.objects.remove(o)
            self._moves = found
        return self._moves

    def animal_moves(self, name):
        """{move or "mood-<m>": {bone: [(turn, shift), ...]}}, read once per animal from its own file."""
        if name not in self._animal_moves:
            had = set(bpy.data.actions)
            objs = self.load(self.catalog["animals"][name]["file"])
            found = {}
            for act in [a for a in bpy.data.actions if a not in had]:
                found[act.name.split(".")[0]] = self._read(act)
                bpy.data.actions.remove(act)
            for o in objs:
                bpy.data.objects.remove(o)
            self._animal_moves[name] = found
        return self._animal_moves[name]

    @staticmethod
    def _read(act):
        curves = [c for layer in act.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]
        end = round(max(k.co.x for c in curves for k in c.keyframe_points))
        bones = {}
        for c in curves:
            bone, _, prop = c.data_path[len('pose.bones["'):].partition('"].')
            if prop in ("rotation_quaternion", "location"):
                bones.setdefault(bone, {}).setdefault(prop, {})[c.array_index] = c
        out = {}
        for bone, props in bones.items():
            q, p = props.get("rotation_quaternion", {}), props.get("location", {})
            out[bone] = [(Quaternion([q[i].evaluate(f) if i in q else float(i == 0) for i in range(4)]).normalized(), Vector([p[i].evaluate(f) if i in p else 0.0 for i in range(3)])) for f in range(end + 1)]
        return out


def blend(a, b, w):
    """Between two poses {bone: (turn, shift)}."""
    none = (Quaternion(), Vector())
    return {n: (a.get(n, none)[0].slerp(b.get(n, none)[0], w), a.get(n, none)[1].lerp(b.get(n, none)[1], w)) for n in {**a, **b}}


def along(path, t):
    """Place, metres walked so far, speed and heading (degrees, or None when standing) at t."""
    pts = [(a, Vector(p)) for a, p in path]
    if t <= pts[0][0]:
        return pts[0][1], 0.0, 0.0, None
    done = 0.0
    for (a, p), (b, q) in zip(pts, pts[1:]):
        far = (q - p).length
        if t < b:
            if far < 0.02:
                return p, done, 0.0, None
            # gets going and stops over 0.3 s, at an even speed between
            span, soft = b - a, min(0.3, (b - a) / 2)
            top, x = 1 / (span - soft), t - a
            k = top * x * x / (2 * soft) if x < soft else top * (x - soft / 2) if x < span - soft else 1 - top * (span - x) ** 2 / (2 * soft)
            d = q - p
            return p + d * k, done + far * k, far / span, math.degrees(math.atan2(d.x, -d.y))
        done += far
    return pts[-1][1], done, 0.0, None


class Thing:
    def __init__(self, lib, name, at, turn, scale, colour):
        entry = lib.catalog["objects"][pick("object", name, list(lib.catalog["objects"]))]
        self.lib, self.name, self.entry, self.scale = lib, name, entry, scale
        self.root = bpy.data.objects.new(f"thing_{name}", None)
        bpy.context.scene.collection.objects.link(self.root)
        if colour and not (len(colour) == 6 and all(c in "0123456789abcdefABCDEF" for c in colour)):
            raise FilmError(f'colour is six letters and digits, such as "E8472F", not "{colour}".')
        self.parts = lib.copy(entry["file"], colour)
        for o in self.parts:
            if o.parent is None:
                o.parent = self.root
        for o in self.parts:
            if o.name.startswith("reach_rod") and "long" not in o.data:
                o.data["long"] = -min(v.co.z for v in o.data.vertices)
        self.wheels = [(o, o.rotation_euler.copy(), o.location.z) for o in self.parts if o.name.startswith("wheel")]
        for o, _, _ in self.wheels:
            o.rotation_mode = "XYZ"
        self.moving = [(o, o.location.copy()) for o in self.parts if o.name.startswith(("open_", "reach_"))]
        self._at, self._turn = at, turn
        self.set()

    def _able(self, what):
        key = {"open": "opens", "reach": "reaches"}[what]
        if not self.entry[key]:
            can = [n for n, e in self.lib.catalog["objects"].items() if e[key]]
            raise FilmError(f'"{self.name}" cannot {what}. Objects that can: {", ".join(can)}.')

    def _swing(self, degrees, down=0.0):
        """Turns the moving parts about their hinge."""
        swing = self.entry["swing"]
        spin, hinge = Matrix.Rotation(math.radians(degrees), 4, swing["axis"].upper()), Vector(swing["hinge"])
        for o, rest in self.moving:
            low = Vector((0, 0, -down)) if o.name.startswith("reach_bit") else Vector()
            o.matrix_local = Matrix.Translation(hinge) @ spin @ Matrix.Translation(rest + low - hinge)
            if o.name.startswith("reach_rod"):  # its top stays at the drill's head and it grows down
                o.scale.z = 1 + down / o.data["long"]

    def follow(self, point):
        """Turns a handle (catalogue: held "handle") so that it goes through the hands at `point`, in the world."""
        swing = self.entry["swing"]
        at = self.root.matrix_world.inverted() @ point - Vector(swing["hinge"])
        self._swing(max(-22.0, min(32.0, math.degrees(math.atan2(at.z, at.y)) - swing["rest"])))

    def over(self, x, y, turn=90):
        """Where to set a drill (at=) so that its rod comes down at (x, y) with this turn. Call it in build."""
        self._able("reach")
        self.set(at=(0, 0, 0), turn=turn, open=1.0, reach=0.0)
        bpy.context.view_layer.update()
        bit = next(o for o in self.parts if o.name.startswith("reach_bit"))
        centre = sum((bit.matrix_world @ Vector(c) for c in bit.bound_box), Vector()) / 8
        return (x - centre.x, y - centre.y, 0.0)

    def spout(self):
        """Where water comes out, for kit.pour: a point in the world, for things the catalogue gives a spout."""
        return self._point("spout")

    def stand(self):
        """Where a cut-open engine goes (kit.engine's at): a point in the world, for things the catalogue gives a stand."""
        return self._point("stand")

    def _point(self, key):
        if key not in self.entry:
            can = [n for n, e in self.lib.catalog["objects"].items() if key in e]
            raise FilmError(f'"{self.name}" has no {key}. Objects that have one: {", ".join(can)}.')
        return tuple(self.root.location + Matrix.Rotation(self.root.rotation_euler.z, 3, "Z") @ (Vector(self.entry[key]) * self.scale))

    def set(self, at=None, turn=None, rolled=None, show=True, open=None, reach=None):
        """rolled: metres driven, turns the wheels. open: 0 to 1, a house's front or a drill's mast. reach: metres, a drill's rod."""
        if open is not None:
            self._able("open")
        if reach is not None:
            self._able("reach")
        if self.moving:
            swing = self.entry["swing"]
            self._swing(swing["closed"] + (swing["open"] - swing["closed"]) * max(0.0, min(1.0, open or 0.0)), max(0.0, reach or 0.0))
        self.root.location = self._at if at is None else at
        self.root.rotation_euler = (0, 0, math.radians(self._turn if turn is None else turn))
        self.root.scale = (self.scale,) * 3
        for o, rest, r in self.wheels:
            o.rotation_euler = (rest.x + (rolled or 0.0) / max(r * self.scale, 0.01), rest.y, rest.z)
        for o in self.parts:
            o.hide_render = not show


class Person:
    def __init__(self, lib, name, outfit, at, turn, scale=1.0):
        entry = lib.catalog["people"][pick("person", name, list(lib.catalog["people"]))]
        pick("outfit", outfit, entry["outfits"])
        self.lib, self.moves = lib, lib.moves()
        self._at, self._turn, self.scale = Vector(at), turn, scale * entry.get("scale", 1.0)  # a child is smaller
        had = set(bpy.data.actions)
        parts = lib.load(entry.get("files", {}).get(outfit, entry["file"]))  # some outfits are a file of their own
        for a in [a for a in bpy.data.actions if a not in had]:
            bpy.data.actions.remove(a)
        self.rig = next(o for o in parts if o.type == "ARMATURE")
        self.rig.animation_data_clear()
        self.root = bpy.data.objects.new(f"person_{name}", None)
        bpy.context.scene.collection.objects.link(self.root)
        self.rig.parent = self.root
        self.shown, self.faces = [], {m: [] for m in lib.catalog["moods"]}
        for o in parts:
            if o.type != "MESH":
                continue
            if o.name.startswith("outfit_") and not o.name.startswith(f"outfit_{outfit}_"):
                bpy.data.objects.remove(o)
            elif o.name.startswith("mood_"):
                self.faces[o.name.split("_")[1]].append(o)
            else:
                self.shown.append(o)
        for b in self.rig.pose.bones:
            b.rotation_mode = "QUATERNION"
        self.rest = {b.name: b.matrix_local.to_3x3() for b in self.rig.data.bones}
        self.seed = sum(map(ord, name)) % 7 * 0.37
        self.held = None
        self.set(0.0)

    # ---------------- how he moves ----------------
    def _pose(self, move, seconds=None, metres=None):
        clip = self.moves[move]
        n = max(len(v) for v in clip.values()) - 1
        f = metres / STRIDE[move] * n if metres is not None else max(0.0, seconds) * MOVE_FPS
        f = f % n if move in LOOPS else min(f, n)
        i, w = int(f), f - int(f)
        out = {}
        for bone, keys in clip.items():
            (qa, pa), (qb, pb) = keys[min(i, len(keys) - 1)], keys[min(i + 1, len(keys) - 1)]
            out[bone] = (qa.slerp(qb, w), pa.lerp(pb, w))
        return out

    def _acting(self, moves, t):
        """The pose of the movement list alone."""
        i = max((k for k, (a, _) in enumerate(moves) if a <= t), default=0)
        now = self._pose(moves[i][1], t - moves[i][0])
        w = ease((t - moves[i][0]) / FADE)
        return now if i == 0 or w >= 1 else blend(self._pose(moves[i - 1][1], t - moves[i - 1][0]), now, w)

    def _going(self, path, t):
        """How much he is on his way (0 to 1), fading in and out around each stretch."""
        w = 0.0
        for (a, p), (b, q) in zip(path, path[1:]):
            if (Vector(q) - Vector(p)).length >= 0.02:
                w = max(w, min(ease((t - a) / FADE), ease((b - t) / FADE + 0.2)) if a <= t <= b + FADE else 0.0)
        return w

    def set(self, t, at=None, turn=None, path=None, moves=None, mood="happy", look=None, show=True, hold=None, grab=None, grab_amount=1.0):
        """The person at the moment t.

        path: [(seconds, (x, y, z)), ...] for the whole film; he walks or runs between the places and faces the way he goes.
        moves: [(seconds, "wave"), ...] for the whole film. While he is on his way his arms do this and his legs walk.
        hold: an object from kit.add that is in his hands at this moment. Set the object first, then him.
        grab: (left_point, right_point) on a part the film draws itself; each palm goes there. Either may be None.
        grab_amount: 0 to 1, to ease the hands on and off."""
        if grab is not None:
            if hold is not None:
                raise FilmError("Give a person hold or grab, not both.")
            if len(grab) != 2 or any(p is not None and not hasattr(p, "__len__") for p in grab):
                raise FilmError("grab is two points, (left_point, right_point); either may be None.")
        self.grab, self.grab_amount = grab, max(0.0, min(1.0, grab_amount))
        if hold is not None and "held" not in hold.entry:
            can = [n for n, e in self.lib.catalog["objects"].items() if "held" in e]
            raise FilmError(f'"{hold.name}" cannot be held. Objects that can: {", ".join(can)}.')
        self.held = hold
        moves = sorted(moves or [(0.0, "stand")])
        for _, m in moves:
            pick("move", m, self.lib.catalog["moves"])
        pick("mood", mood, self.lib.catalog["moods"])
        rest_turn = self._turn if turn is None else turn
        place, facing = Vector(self._at if at is None else at), rest_turn
        pose = self._acting(moves, t)
        if path:
            place, metres, speed, _ = along(path, t)
            going = self._going(path, t)
            now = next(m for a, m in reversed(moves) if a <= t or a == moves[0][0])
            if going > 0 and now not in IN_WATER:
                gait = "run" if speed > RUN_FROM or (speed == 0 and along(path, t - FADE)[2] > RUN_FROM) else "walk"
                legs = self._pose(gait, metres=metres / self.scale)
                if now not in ("stand", "walk", "run"):
                    legs = {b: pose[b] if b.split(".")[0] in UPPER and b in pose else v for b, v in legs.items()}
                pose = blend(pose, legs, going)
            facing = self._facing(path, t, rest_turn)
        self.root.location, self.root.scale = place, (self.scale,) * 3
        self.root.rotation_euler = (0, 0, math.radians(facing))
        if look is not None:
            pose = self._looking(pose, Vector(look), place, facing)
        none = (Quaternion(), Vector())
        for b in self.rig.pose.bones:
            b.rotation_quaternion, b.location = pose.get(b.name, none)
            if b.name.startswith("eye"):
                shut = (t + self.seed) % 3.4 < 0.13 and mood != "shocked"
                wide = 1.13 if mood == "shocked" else 0.78 if mood == "tired" else 1.0
                b.scale = self._eye_scale(b.name, 0.08 if shut else wide)
        for o in self.shown:
            o.hide_render = not show
        for m, parts in self.faces.items():
            for o in parts:
                o.hide_render = not (show and m == mood)

    def hand_over(self):
        """Puts what he holds into his hands. Called by the kit when everybody has been moved."""
        if self.held is None:
            return
        how, size = self.held.entry["held"], self.held.scale
        at, deep = {}, 0.45 if how in ("tool", "pole", "handle") else 0.75  # in the palm, or on the fingers
        for s in "LR":
            b = self.rig.pose.bones[f"hand.{s}"]
            at[s] = self.rig.matrix_world @ b.head.lerp(b.tail, deep)
        if how == "handle":  # the thing stays where it stands; only its handle moves, with the hands
            self.held.follow((at["L"] + at["R"]) / 2)
            return
        front = self.root.matrix_world.to_3x3().normalized()
        if how == "pole":  # along both hands: the right one near the top, the blade below the left one
            up = (at["R"] - at["L"]).normalized()
            side = front @ Vector((1, 0, 0))
            side = (side - up * side.dot(up)).normalized()
            turn, place = Matrix((side, up.cross(side), up)).transposed(), at["R"] - up * self.held.entry["grip"] * size
        elif how == "tool":  # stands out of the right fist, across the forearm
            along = (at["R"] - self.rig.matrix_world @ self.rig.pose.bones["hand.R"].head).normalized()
            up = along.cross(front @ Vector((1, 0, 0))).normalized()
            turn, place = Matrix((up.cross(along) * -1, along * -1, up)).transposed(), at["R"] - up * self.held.entry["grip"] * size
        elif how == "hang":  # by its handle, from the right hand
            turn, place = front, at["R"] - Vector((0, 0, self.held.entry["grip"] * size))
        else:  # "arms": between both hands
            turn, place = front, (at["L"] + at["R"]) / 2 - Vector((0, 0, self.held.entry["grip"] * size))
        self.held.root.matrix_world = Matrix.Translation(place) @ turn.to_4x4() @ Matrix.Scale(size, 4)

    def reach_hands(self):
        """Bends the arms so each palm lands on its point. Called by the kit after everybody and everything has moved.
        Worked out in one pass from this moment alone, so frames can be drawn in any order."""
        if self.grab is None or self.grab_amount <= 0:
            return
        for s, point in zip("LR", self.grab):
            if point is not None:
                self._reach(s, self.rig.matrix_world.inverted() @ Vector(point))

    def _reach(self, s, target):
        upper, fore, hand = (self.rig.pose.bones[f"{n}.{s}"] for n in ("upperarm", "forearm", "hand"))
        old = [b.rotation_quaternion.copy() for b in (upper, fore)]
        shoulder, elbow, palm = upper.head.copy(), fore.head.copy(), hand.head.lerp(hand.tail, PALM)
        a, c, to = (elbow - shoulder).length, (palm - elbow).length, target - shoulder
        far = max(abs(a - c) + 1e-4, min(a + c - 1e-4, to.length))  # out of reach: the arm points there, never stretches
        way = to.normalized()
        cos = max(-1.0, min(1.0, (a * a + far * far - c * c) / (2 * a * far)))
        # The elbow goes down, out and a little back. Taken from this and not from the movement's pose, so a nearly
        # straight arm cannot flip it from one frame to the next.
        pole = Vector((0.6 if s == "L" else -0.6, 0.35, -1.0))
        side = pole - way * pole.dot(way)
        if side.length < 1e-4:
            side = Vector((0, 1, 0)) - way * way.y
        bent = shoulder + way * (a * cos) + side.normalized() * (a * math.sqrt(1 - cos * cos))
        self._swing_bone(upper, elbow - shoulder, bent - shoulder)
        self._swing_bone(fore, hand.head.lerp(hand.tail, PALM) - fore.head, target - fore.head)
        for b, was in zip((upper, fore), old):
            b.rotation_quaternion = was.slerp(b.rotation_quaternion, self.grab_amount)

    def _swing_bone(self, bone, now, wanted):
        """Turns a bone about its own start, so that the direction `now` becomes `wanted` (both in the rig's space)."""
        at = Matrix.Translation(bone.head)
        keep = bone.location.copy(), bone.scale.copy()
        bone.matrix = at @ now.rotation_difference(wanted).to_matrix().to_4x4() @ at.inverted() @ bone.matrix
        bone.location, bone.scale = keep  # only the turn: rounding left in these would depend on the frames drawn before
        bpy.context.view_layer.update()

    def _eye_scale(self, bone, high):
        """Makes the eye `high` times as tall, whichever way the bone's own axes lie."""
        up = self.rest[bone].transposed() @ Vector((0, 0, 1))
        return tuple(1 + (high - 1) * min(1.0, abs(a)) for a in up)

    def _facing(self, path, t, rest_turn):
        """The heading, turning over the first and last moments of each stretch, always the short way round."""
        here = rest_turn
        for (a, p), (b, q) in zip(path, path[1:]):
            d = Vector(q) - Vector(p)
            goal = math.degrees(math.atan2(d.x, -d.y)) if d.length >= 0.02 else rest_turn
            here += ((goal - here + 180) % 360 - 180) * ease((t - a) / FADE)
        return here + ((rest_turn - here + 180) % 360 - 180) * ease((t - path[-1][0]) / FADE)

    def _looking(self, pose, target, place, facing):
        """Turns the head, then the eyes, towards a point."""
        to = Matrix.Rotation(math.radians(-facing), 3, "Z") @ (target - place) / self.scale - Vector((0, 0, 1.45))
        side = math.degrees(math.atan2(to.x, -to.y))
        up = math.degrees(math.atan2(to.z, math.hypot(to.x, to.y)))
        side, up = max(-85.0, min(85.0, side)), max(-40.0, min(40.0, up))
        pose = dict(pose)
        for bone, part in (("neck", 0.30), ("head", 0.45), ("eye.L", 0.16), ("eye.R", 0.16)):
            r = self.rest[bone]
            turn = r.transposed() @ (Matrix.Rotation(math.radians(side * part), 3, "Z") @ Matrix.Rotation(math.radians(-up * part), 3, "X")) @ r
            q, p = pose.get(bone, (Quaternion(), Vector()))
            pose[bone] = (turn.to_quaternion() @ q, p)
        return pose
