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
LOOPS = {"stand", "walk", "run", "wave", "think", "carry", "dig", "hammer", "climb"}
STRIDE = {"walk": 1.2, "run": 2.4}              # metres for one round of the movement
RUN_FROM = 2.2                                  # metres a second: faster than this is running
UPPER = ("spine", "chest", "neck", "head", "shoulder", "upperarm", "forearm", "hand")


class FilmError(Exception):
    """A mistake in film.py, in words its author can act on."""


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
        self._moves = None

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


class Thing:
    def __init__(self, lib, name, at, turn, scale, colour):
        entry = lib.catalog["objects"][pick("object", name, list(lib.catalog["objects"]))]
        self.name, self.entry, self.scale = name, entry, scale
        self.root = bpy.data.objects.new(f"thing_{name}", None)
        bpy.context.scene.collection.objects.link(self.root)
        self.parts = lib.load(entry["file"])
        for o in self.parts:
            if o.parent is None:
                o.parent = self.root
        self.wheels = [(o, o.rotation_euler.copy(), max(o.dimensions.x, o.dimensions.z) / 2) for o in self.parts if o.name.startswith("wheel")]
        for o, _, _ in self.wheels:
            o.rotation_mode = "XYZ"
        if colour:
            self._paint(colour)
        self._at, self._turn = at, turn
        self.set()

    def _paint(self, colour):
        rgb = tuple((v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in (int(colour[i:i + 2], 16) / 255 for i in (0, 2, 4)))
        for o in self.parts:
            for s in getattr(o, "material_slots", []):
                if s.material and s.material.name.split(".")[0] == "main":
                    s.material = s.material.copy()
                    next(n for n in s.material.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (*rgb, 1)

    def set(self, at=None, turn=None, rolled=None, show=True):
        self.root.location = self._at if at is None else at
        self.root.rotation_euler = (0, 0, math.radians(self._turn if turn is None else turn))
        self.root.scale = (self.scale,) * 3
        for o, rest, r in self.wheels:
            o.rotation_euler = (rest.x, rest.y + (rolled or 0.0) / max(r * self.scale, 0.01), rest.z)
        for o in self.parts:
            o.hide_render = not show


class Person:
    def __init__(self, lib, name, outfit, at, turn, scale=1.0):
        entry = lib.catalog["people"][pick("person", name, list(lib.catalog["people"]))]
        pick("outfit", outfit, entry["outfits"])
        self.lib, self.moves = lib, lib.moves()
        self._at, self._turn, self.scale = Vector(at), turn, scale
        had = set(bpy.data.actions)
        parts = lib.load(entry["file"])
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
        self.set(0.0)

    # ---------------- where he is ----------------
    @staticmethod
    def _along(path, t):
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

    def set(self, t, at=None, turn=None, path=None, moves=None, mood="happy", look=None, show=True):
        """The person at the moment t.

        path: [(seconds, (x, y, z)), ...] for the whole film; he walks or runs between the places and faces the way he goes.
        moves: [(seconds, "wave"), ...] for the whole film. While he is on his way his arms do this and his legs walk."""
        moves = sorted(moves or [(0.0, "stand")])
        for _, m in moves:
            pick("move", m, self.lib.catalog["moves"])
        pick("mood", mood, self.lib.catalog["moods"])
        rest_turn = self._turn if turn is None else turn
        place, facing = Vector(self._at if at is None else at), rest_turn
        pose = self._acting(moves, t)
        if path:
            place, metres, speed, _ = self._along(path, t)
            going = self._going(path, t)
            if going > 0:
                gait = "run" if speed > RUN_FROM or (speed == 0 and self._along(path, t - FADE)[2] > RUN_FROM) else "walk"
                legs = self._pose(gait, metres=metres / self.scale)
                act = next(m for a, m in reversed(moves) if a <= t or a == moves[0][0])
                if act not in ("stand", "walk", "run"):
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
