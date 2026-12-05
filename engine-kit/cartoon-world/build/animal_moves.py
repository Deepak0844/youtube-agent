"""The animals' movements and moods, as poses worked out from a phase u (0 to 1), baked into actions in each animal's
file. The same pose functions serve every animal; its numbers (size, stride, period) shape them.

A pose is a dictionary; what is left out stays as built:
  body (dy, dz, pitch): moved along and up, pitched in degrees, nose up +
  neck (pitch, turn), head pitch, jaw open: degrees, up +
  ears (back, droop): degrees; tail [(lift, swing)] for its three bones, degrees
  front.L, front.R, back.L, back.R (dy, lift, pitch): where the foot stands, from where it was built, in metres; pitch:
  toes down +"""
import math

import bpy
from mathutils import Matrix, Vector

V = Vector
S, TAU = math.sin, math.tau
DUTY = 0.7  # the share of a walk a foot is on the ground
PHASE = {"back.L": 0.0, "front.L": 0.25, "back.R": 0.5, "front.R": 0.75}
RUN_DUTY = 0.4  # a trot: each foot is down for less than half, with a moment in the air
RUN_PHASE = {"back.L": 0.0, "front.R": 0.0, "back.R": 0.5, "front.L": 0.5}  # diagonal pairs together
RUN_STRIDE, RUN_PERIOD = 2.0, 0.55  # times the walk's


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def _foot(p, stride, lift, duty=DUTY):
    """One foot at its own phase p: on the ground for `duty`, moving backwards under the body."""
    p %= 1.0
    if p < duty:
        k = p / duty
        return -stride / 2 + stride * k, 0.0, -8 * ease((k - 0.8) / 0.2)
    k = (p - duty) / (1 - duty)
    return stride / 2 - stride * ease(k), lift * S(math.pi * k), 18 * S(math.pi * k)


def stand(a, u):
    w = S(TAU * u)
    return {"body": (0, 0.004 * a["hip_h"] * w, 0), "neck": (1.5 * w, 2.0 * S(TAU * u + 1)), "tail": [(0, 4 * w), (0, 4 * w), (0, 3 * w)]}


def walk(a, u):
    h, stride = a["hip_h"], a["stride"]
    out = {"body": (0, -0.065 * h + 0.012 * h * math.cos(2 * TAU * u), 1.0 * S(2 * TAU * u)), "neck": (3 * S(2 * TAU * u + 0.6), 0),
           "tail": [(0, 7 * S(TAU * u)), (0, 7 * S(TAU * u - 0.5)), (0, 6 * S(TAU * u - 1.0))]}
    for leg, off in PHASE.items():
        out[leg] = _foot(u + off, stride, 0.14 * h)
    return out


def run(a, u):
    h, stride, w = a["hip_h"], a["stride"] * RUN_STRIDE, S(TAU * u)
    out = {"body": (0, -0.07 * h + 0.05 * h * abs(math.cos(TAU * u)), 2.5 * S(2 * TAU * u)), "neck": (-8 + 3 * S(2 * TAU * u + 0.6), 0),
           "tail": [(12, 4 * w), (8, 6 * S(TAU * u - 0.5)), (6, 6 * S(TAU * u - 1.0))]}
    for leg, off in RUN_PHASE.items():
        out[leg] = _foot(u + off, stride, 0.26 * h, RUN_DUTY)
    return out


def eat(a, u):
    """Head down to food on the ground or in a heap, chewing; the front of the body sinks a little."""
    chew, w = S(3 * TAU * u), S(TAU * u)
    return {"body": (0, -0.05 * a["hip_h"], -9), "neck": (-68 + 2 * chew, 2 * w), "head": -22, "jaw": 5 + 5 * chew,
            "tail": [(-4, 5 * w), (-3, 5 * S(TAU * u - 0.6)), (-2, 4 * S(TAU * u - 1.2))]}


def rest(a, u):
    """Goes down once and stays: the dog sits, the others lie with their legs folded under."""
    k, h = ease(u), a["hip_h"]
    if a["rest"] == "sit":
        return {"body": (0.04 * h * k, -0.20 * h * k, 34 * k), "neck": (-26 * k, 0), "head": -6 * k,
                "back.L": (-0.30 * h * k, 0, 0), "back.R": (-0.30 * h * k, 0, 0),
                "tail": [(-30 * k, 0), (-20 * k, 0), (-10 * k, 0)]}
    return {"body": (0, -0.56 * h * k, 0), "neck": (-12 * k, 0), "head": 6 * k,
            "front.L": (0.30 * h * k, 0.04 * h * k, 70 * k), "front.R": (0.30 * h * k, 0.04 * h * k, 70 * k),
            "back.L": (-0.22 * h * k, 0.02 * h * k, 0), "back.R": (-0.22 * h * k, 0.02 * h * k, 0),
            "tail": [(-30 * k, 8 * k), (-30 * k, 8 * k), (-10 * k, 0)]}


def calm(a, u):
    w = S(TAU * u)
    return {"ears": (0, 10 + 3 * w), "tail": [(-4, 5 * w), (-3, 5 * S(TAU * u - 0.6)), (-2, 4 * S(TAU * u - 1.2))]}


def happy(a, u):
    wags = 6 if a["paw"] else 2  # a dog wags fast, a cow swishes
    w = S(wags * TAU * u)
    up = 22 if a["paw"] else 0
    return {"ears": (-8, -6 + 2 * S(TAU * u)), "neck": (3 + 1.5 * S(2 * TAU * u), 0),
            "tail": [(up, 22 * w), (up * 0.4, 26 * S(wags * TAU * u - 0.5)), (up * 0.2, 24 * S(wags * TAU * u - 1.0))]}


def alarmed(a, u):
    w = S(TAU * u)
    lift = 1.0 if a["paw"] else 0.35  # a long hoofed tail held high reads as a stick
    return {"neck": (14, 0), "ears": (-22, -4), "tail": [(18 * lift, 2 * w), (10 * lift, 2 * w), (6 * lift, 2 * w)]}


# name: (pose function, seconds for this animal, whether it repeats)
MOVES = {"stand": (stand, lambda a: 4.0, True), "walk": (walk, lambda a: a["period"], True),
         "run": (run, lambda a: a["period"] * RUN_PERIOD, True), "eat": (eat, lambda a: 2.0, True), "rest": (rest, lambda a: 1.6, False)}
MOODS = {"calm": (calm, 3.0), "happy": (happy, 3.0), "alarmed": (alarmed, 3.0)}
MOOD_BONES = ("neck", "ear.L", "ear.R", "eye.L", "eye.R", "tail.1", "tail.2", "tail.3")  # what a mood moves


def _about(point, r3):
    p = V(point)
    return Matrix.Translation(p) @ r3.to_4x4() @ Matrix.Translation(-p)


def rx(deg):
    return Matrix.Rotation(math.radians(deg), 3, "X")


def solve(a, list_, rest, pose):
    """{bone: its matrix in the animal's space} for a pose."""
    heads = {n: h for n, _, h, _ in list_}
    tails = {n: t for n, _, _, t in list_}
    out = {"root": rest["root"].copy()}
    dy, dz, pitch = pose.get("body", (0, 0, 0))
    mid = (heads["body"] + tails["body"]) / 2
    body = Matrix.Translation((0, dy, dz)) @ _about(mid, rx(-pitch))
    out["body"] = body @ rest["body"]
    npitch, nturn = pose.get("neck", (0, 0))
    neck = body @ _about(heads["neck"], Matrix.Rotation(math.radians(nturn), 3, "Z") @ rx(-npitch))
    out["neck"] = neck @ rest["neck"]
    head = neck @ _about(heads["head"], rx(-pose.get("head", 0)))
    out["head"] = head @ rest["head"]
    out["jaw"] = head @ _about(heads["jaw"], rx(pose.get("jaw", 0))) @ rest["jaw"]
    back, droop = pose.get("ears", (0, 0))
    for side, s in (("L", 1), ("R", -1)):
        out[f"ear.{side}"] = head @ _about(heads[f"ear.{side}"], Matrix.Rotation(math.radians(s * droop), 3, "Y") @ rx(back)) @ rest[f"ear.{side}"]
        out[f"eye.{side}"] = head @ rest[f"eye.{side}"]
    parent = body
    for i, (lift, swing) in enumerate(pose.get("tail", [(0, 0)] * 3)):
        n = f"tail.{i + 1}"
        parent = parent @ _about(heads[n], Matrix.Rotation(math.radians(swing), 3, "Z") @ rx(lift))
        out[n] = parent @ rest[n]
    for end in ("front", "back"):
        for side in ("L", "R"):
            up, low, foot = f"{end}_upper.{side}", f"{end}_lower.{side}", f"{end}_foot.{side}"
            fdy, lift, fpitch = pose.get(f"{end}.{side}", (0, 0, 0))
            hip = body @ heads[up]
            ankle = heads[foot] + V((0, fdy, lift))
            l1, l2 = (tails[up] - heads[up]).length, (tails[low] - heads[low]).length
            bend = heads[low] - (heads[up] + heads[foot]) / 2
            knee, ankle = _reach(hip, ankle, l1, l2, body.to_3x3() @ bend)
            out[up] = _aim(rest[up], hip, knee - hip, body)
            out[low] = _aim(rest[low], knee, ankle - knee, out[up] @ rest[up].inverted())
            out[foot] = Matrix.Translation(ankle) @ (rx(fpitch) @ rest[foot].to_3x3()).to_4x4()
    return out


def _aim(rest_b, at, towards, base):
    held = (base @ rest_b).to_3x3()
    return Matrix.Translation(at) @ (held.col[1].rotation_difference(towards).to_matrix() @ held).to_4x4()


def _reach(a, target, l1, l2, pole):
    d = target - a
    far = min(d.length, (l1 + l2) * 0.9995)
    d.normalize()
    side = pole - d * d.dot(pole)
    side = side.normalized() if side.length > 1e-5 else d.orthogonal().normalized()
    along = (l1 * l1 - l2 * l2 + far * far) / (2 * far)
    return a + d * along + side * math.sqrt(max(0.0, l1 * l1 - along * along)), a + d * far


def bake(rig, a, list_):
    """Every movement and mood as an action of its own, keyed for each 1/24 s."""
    rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
    parent = {n: p for n, p, _, _ in list_}
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    rig.animation_data_create()
    jobs = [(m, f, sec(a), None) for m, (f, sec, _) in MOVES.items()] + [(f"mood-{m}", f, sec, MOOD_BONES) for m, (f, sec) in MOODS.items()]
    for name, fn, seconds, only in jobs:
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        rig.animation_data.action = act
        frames = round(seconds * 24)
        last = {}
        for f in range(frames + 1):
            world = solve(a, list_, rest, fn(a, f / frames))
            for b, up in parent.items():
                if up is None or (only and b not in only):
                    continue
                here = rig.pose.bones[b]
                local = (rest[up].inverted() @ rest[b]).inverted() @ (world[up].inverted() @ world[b])
                q = local.to_quaternion()
                if b in last and q.dot(last[b]) < 0:
                    q = -q
                last[b] = q
                here.rotation_quaternion = q
                here.keyframe_insert("rotation_quaternion", frame=f)
                if b == "body":
                    here.location = local.to_translation()
                    here.keyframe_insert("location", frame=f)
    rig.animation_data.action = None
    for pb in rig.pose.bones:
        pb.rotation_quaternion, pb.location = (1, 0, 0, 0), (0, 0, 0)


def measure(a, list_, fn=walk, duty=DUTY):
    """How far the body goes in one round of a movement with no foot sliding: how fast a planted foot moves backwards,
    times the round. Read from the movement's own poses."""
    k0, k1 = 0.1 * duty, 0.6 * duty
    y0, y1 = fn(a, k0)["back.L"][0], fn(a, k1)["back.L"][0]
    return (y1 - y0) / (k1 - k0)
