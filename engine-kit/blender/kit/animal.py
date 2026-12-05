"""An animal from the library (cow, dog...), placed and driven like a person. Written by the app, not by a film.

Everything is worked out from the time asked for, never from the frame drawn before: frames are drawn in any order."""
import math

import bpy
from mathutils import Matrix, Quaternion, Vector

import animal_rules
import cast
from cast import FADE, FilmError, along, blend, lin, pick

LOOPS = {"stand", "walk", "run", "eat"}  # the others ("rest") go down once and stay
MOOD_ONLY = ("ear.", "eye.")  # bones a mood takes over; its neck and tail turns are added to the movement's (a tucked or raised tail stays)


class Animal:
    def __init__(self, lib, name, coat, at, turn, scale=1.0):
        entry = lib.catalog["animals"][name]
        colours = entry["coats"][pick("coat", coat, list(entry["coats"]))] if coat is not None else next(iter(entry["coats"].values()))
        self.lib, self.name, self.entry = lib, name, entry
        self.clips = lib.animal_moves(name)
        self._at, self._turn, self.scale = Vector(at), turn, scale
        had = set(bpy.data.actions)
        parts = lib.load(entry["file"])
        for a in [a for a in bpy.data.actions if a not in had]:
            bpy.data.actions.remove(a)
        self.rig = next(o for o in parts if o.type == "ARMATURE")
        self.rig.animation_data_clear()
        self.head_z = (self.rig.matrix_world @ self.rig.data.bones["head"].head_local).z
        self.root = bpy.data.objects.new(f"animal_{name}", None)
        bpy.context.scene.collection.objects.link(self.root)
        for o in parts:
            if o.parent is None:
                o.parent = self.root
        self.shown = [o for o in parts if o.type == "MESH"]
        paint = {}
        for o in self.shown:
            for s in o.material_slots:
                base = s.material.name.split(".")[0] if s.material else ""
                if base in ("coat", "patch"):
                    if base not in paint:
                        paint[base] = s.material.copy()
                        bsdf = next(n for n in paint[base].node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                        bsdf.inputs["Base Color"].default_value = (*lin(colours[base == "patch"]), 1)
                    s.link = "OBJECT"
                    s.material = paint[base]
        for b in self.rig.pose.bones:
            b.rotation_mode = "QUATERNION"
        self.rest = {b.name: b.matrix_local.to_3x3() for b in self.rig.data.bones}
        self.seed = sum(map(ord, name)) % 7 * 0.37
        self.set(0.0)

    def _pose(self, clip, loops, seconds=None, metres=None, stride=None):
        clip = self.clips[clip]
        n = max(len(v) for v in clip.values()) - 1
        f = animal_rules.animal_frame(n, loops, seconds, metres, stride)
        i, w = int(f), f - int(f)
        out = {}
        for bone, keys in clip.items():
            (qa, pa), (qb, pb) = keys[min(i, len(keys) - 1)], keys[min(i + 1, len(keys) - 1)]
            out[bone] = (qa.slerp(qb, w), pa.lerp(pb, w))
        return out

    def _acting(self, moves, t):
        parts = [(self._pose(m, m in LOOPS, s), w) for m, s, w in animal_rules.animal_acting(moves, t)]
        return parts[0][0] if len(parts) == 1 else blend(parts[0][0], parts[1][0], parts[1][1])

    def set(self, t, at=None, turn=None, path=None, moves=None, mood="calm", look=None, show=True):
        """The animal at the moment t.

        path: [(seconds, (x, y, z)), ...] for the whole film; it walks or runs between the places and faces the way it goes.
        moves: [(seconds, "eat"), ...] for the whole film. mood: how its ears, tail, eyes and neck go."""
        try:
            animal_rules.animal_check(path, look)
            if path:
                animal_rules.rise_check(moves, path)
        except ValueError as e:
            raise FilmError(str(e)) from None
        moves = animal_rules.animal_moves(moves)
        for _, m in moves:
            pick("animal move", m, self.lib.catalog["animalMoves"])
        pick("animal mood", mood, self.lib.catalog["animalMoods"])
        rest_turn = self._turn if turn is None else turn
        place, facing = Vector(self._at if at is None else at), rest_turn
        pose = self._acting(moves, t)
        if path:
            place, metres, _, _ = along(path, t)
            going = animal_rules.animal_going(path, t)
            if going > 0:
                pose = blend(pose, self._legs(path, t, metres), going)
            facing = cast.Person._facing(self, path, t, rest_turn)
        feel = self._pose(f"mood-{mood}", True, t)
        pose = dict(pose)
        for bone, (q, p) in feel.items():
            if bone.startswith(MOOD_ONLY):
                pose[bone] = (q, p)
            elif (bone == "neck" or bone.startswith("tail.")) and bone in pose:
                pose[bone] = (q @ pose[bone][0], pose[bone][1])
        self.root.location, self.root.scale = place, (self.scale,) * 3
        self.root.rotation_euler = (0, 0, math.radians(facing))
        if look is not None:
            side, up = animal_rules.animal_look(tuple(look), tuple(place), facing, self.scale, self.head_z)
            pose = self._looking(pose, side, up)
        high = animal_rules.animal_eye(t, self.seed, mood)
        none = (Quaternion(), Vector())
        for b in self.rig.pose.bones:
            b.rotation_quaternion, b.location = pose.get(b.name, none)
            if b.name.startswith("eye"):
                b.scale = cast.Person._eye_scale(self, b.name, high)
        for o in self.shown:
            o.hide_render = not show

    def _legs(self, path, t, metres):
        """Walk or run by metres along the path; a change of pace blends over FADE."""
        speeds = [along(path, t - FADE + FADE * k / 4)[2] for k in range(5)]
        share = animal_rules.run_share(speeds, self.entry["runFrom"], self.scale) if "run" in self.clips else 0.0
        leg = lambda g: self._pose(g, True, metres=metres / self.scale, stride=self.entry["stride"][g])
        if share <= 0:
            return leg("walk")
        return leg("run") if share >= 1 else blend(leg("walk"), leg("run"), share)

    def _looking(self, pose, side, up):
        """Turns the neck, then the head, towards a point."""
        pose = dict(pose)
        for bone, part in (("neck", 0.4), ("head", 0.6)):
            r = self.rest[bone]
            turn = r.transposed() @ (Matrix.Rotation(math.radians(side * part), 3, "Z") @ Matrix.Rotation(math.radians(-up * part), 3, "X")) @ r
            q, p = pose.get(bone, (Quaternion(), Vector()))
            pose[bone] = (turn.to_quaternion() @ q, p)
        return pose

    def head(self):
        """Where its head is now, in the world, and how big: for keeping word captions off it."""
        return self.rig.matrix_world @ self.rig.pose.bones["head"].head, self.entry["headSize"] * self.scale
