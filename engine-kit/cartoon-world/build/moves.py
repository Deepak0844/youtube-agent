"""The movements every person shares, as poses worked out from a phase u (0 to 1). Feet and hands are placed; knees and
elbows follow. person.py turns them into animations.

A pose is a dictionary; what is left out stays as when standing:
  hips (x, y, z) moved from standing; lean, bend, twist: the hips', back's and chest's tilt in degrees, forwards is +
  head (nod, turn, tilt) in degrees
  foot_l, foot_r (x, y, z, pitch): where the ankle's foot stands; pitch + is toes down
  hand_l, hand_r (x, y, z): wrists, moving with the chest; elbow_l, elbow_r: which way the elbow points
  palm_l, palm_r: which way the fingers point"""
import math

S, C, TAU = math.sin, math.cos, math.tau


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def mix(a, b, u):
    return tuple(p + (q - p) * u for p, q in zip(a, b))


def keyed(u, keys):
    """The eased value of [(u, (..)), ...] at u."""
    if u <= keys[0][0]:
        return keys[0][1]
    for (a, va), (b, vb) in zip(keys, keys[1:]):
        if u <= b:
            return mix(va, vb, ease((u - a) / (b - a)))
    return keys[-1][1]


HANG_L, HANG_R = (0.245, -0.035, 0.735), (-0.245, -0.035, 0.735)


def stand(u):
    b = S(TAU * u)
    return {"hips": (0.006 * S(TAU * u), 0, -0.012), "bend": 1.2 * b, "head": (-1.0 * b, 2.5 * S(TAU * u), 0), "hand_l": (HANG_L[0], HANG_L[1], HANG_L[2] + 0.004 * b), "hand_r": (HANG_R[0], HANG_R[1], HANG_R[2] + 0.004 * b)}


def _step(u, stride, stance, lift, toe):
    """One foot of a walk: on the ground for `stance` of the loop, moving back at the walker's own speed."""
    u %= 1
    half = stride * stance / 2
    if u < stance:
        k = u / stance
        pitch = -16 * (1 - ease(k / 0.18)) + toe * ease((k - 0.72) / 0.28)
        return -half + 2 * half * k, 0.0 + 0.05 * ease((k - 0.75) / 0.25), pitch
    k = (u - stance) / (1 - stance)
    return half - 2 * half * ease(k), 0.05 * (1 - k) + lift * S(math.pi * k), toe * (1 - ease(k * 1.6)) - 16 * ease((k - 0.5) / 0.5)


def walk(u, stride=1.2):
    ly, lz, lp = _step(u, stride, 0.56, 0.07, 34)
    ry, rz, rp = _step(u + 0.5, stride, 0.56, 0.07, 34)
    swing = C(TAU * (u - 0.02))  # the left foot is in front at u = 0, so the right hand is
    return {"hips": (0.018 * S(TAU * (u + 0.02)), 0, -0.05 - 0.018 * C(2 * TAU * (u - 0.03))), "lean": 3, "twist": (0, 0, 7 * swing), "head": (-2, -6 * swing, 0),
            "foot_l": (0.075, ly, lz, lp), "foot_r": (-0.075, ry, rz, rp),
            "hand_l": (0.25, -0.03 + 0.2 * swing, 0.75 + 0.05 * swing * swing - 0.03 * swing), "hand_r": (-0.25, -0.03 - 0.2 * swing, 0.75 + 0.05 * swing * swing + 0.03 * swing)}


def run(u, stride=2.4):
    ly, lz, lp = _step(u, stride, 0.30, 0.24, 48)
    ry, rz, rp = _step(u + 0.5, stride, 0.30, 0.24, 48)
    swing = C(TAU * (u + 0.02))
    return {"hips": (0, 0, -0.07 + 0.045 * C(2 * TAU * (u - 0.40))), "lean": 13, "bend": 4, "twist": (0, 0, 12 * swing), "head": (-12, -10 * swing, 0),
            "foot_l": (0.06, ly, lz, lp), "foot_r": (-0.06, ry, rz, rp),
            "hand_l": (0.21, -0.16 + 0.2 * swing, 0.98 - 0.1 * swing), "hand_r": (-0.21, -0.16 - 0.2 * swing, 0.98 + 0.1 * swing), "palm_l": (-0.2, -0.8, 0.5), "palm_r": (0.2, -0.8, 0.5)}


def wave(u):
    w = S(2 * TAU * u)
    return {**stand(u), "twist": (0, 3, 0), "head": (-2, 0, -5), "hand_r": (-0.36 + 0.075 * w, -0.1, 1.47), "elbow_r": (-0.7, 0.1, -0.7), "palm_r": (0.35 * w, 0, 1)}


def point(u):
    k = ease(u / 0.35)
    return {**stand(0), "twist": (0, 0, -8 * k), "head": (0, -18 * k, 0), "hand_r": mix(HANG_R, (-0.52, -0.3, 1.2), k), "elbow_r": (-0.2, 0.3, -0.9), "palm_r": mix((0, 0, -1), (-0.8, -0.55, 0.03), k)}


def think(u):
    b = S(TAU * u)
    return {**stand(u), "lean": 1, "head": (3 + b, -8 + 2 * b, 8), "hand_r": (-0.055, -0.205, 1.185), "elbow_r": (-0.35, -0.2, -0.9), "palm_r": (0.25, 0.1, 1),
            "hand_l": (-0.1, -0.2, 0.985), "elbow_l": (0.7, 0.1, -0.7), "palm_l": (-1, 0.05, 0.1)}


def shock(u):
    k = ease(u / 0.22)
    hop = S(math.pi * min(1, u / 0.35))
    tremble = 0.006 * S(40 * u) * k
    return {"hips": (tremble, 0.03 * k, 0.07 * hop - 0.03 * k), "lean": -4 * k, "bend": -7 * k, "head": (-6 * k, 0, 0),
            "foot_l": (0.085 + 0.04 * k, 0, 0.09 * hop, 22 * hop), "foot_r": (-0.085 - 0.04 * k, 0, 0.09 * hop, 22 * hop),
            "hand_l": mix(HANG_L, (0.235, -0.07, 1.44), k), "hand_r": mix(HANG_R, (-0.235, -0.07, 1.44), k), "elbow_l": (1, 0.1, -0.15), "elbow_r": (-1, 0.1, -0.15),
            "palm_l": mix((0, 0, -1), (-0.25, 0, 1), k), "palm_r": mix((0, 0, -1), (0.25, 0, 1), k)}


def happy(u):
    squat = keyed(u, [(0, (0,)), (0.2, (1,)), (0.36, (0,)), (0.62, (0,)), (0.72, (0.6,)), (0.9, (0,))])[0]
    air = S(math.pi * max(0, min(1, (u - 0.3) / 0.36)))
    up = ease((u - 0.15) / 0.2)
    foot = lambda s: (s * 0.1, 0.02 * air, 0.26 * air, 38 * air)
    return {"hips": (0, 0, -0.02 - 0.17 * squat + 0.27 * air), "lean": 10 * squat, "bend": 8 * squat - 5 * up, "head": (-9 * up, 0, 0), "foot_l": foot(1), "foot_r": foot(-1),
            "hand_l": mix(HANG_L, (0.33, -0.06, 1.57), up), "hand_r": mix(HANG_R, (-0.33, -0.06, 1.57), up), "elbow_l": (0.9, 0.1, -0.4), "elbow_r": (-0.9, 0.1, -0.4),
            "palm_l": mix((0, 0, -1), (0.3, 0, 1), up), "palm_r": mix((0, 0, -1), (-0.3, 0, 1), up)}


def carry(u):
    b = S(TAU * u)
    h = lambda s: (s * 0.16, -0.31, 0.965 + 0.006 * b)
    return {**stand(u), "lean": -2, "bend": -4, "hand_l": h(1), "hand_r": h(-1), "elbow_l": (0.5, 0.5, -0.7), "elbow_r": (-0.5, 0.5, -0.7), "palm_l": (-0.35, -0.9, 0.1), "palm_r": (0.35, -0.9, 0.1)}


def dig(u):
    """Both hands on a shovel: down into the ground, then up and away to the side."""
    low = (42, 14, 0, -0.14)
    lean, bend, turn, drop = keyed(u, [(0, (22, 6, 8, -0.06)), (0.28, low), (0.42, low), (0.68, (10, 2, 34, -0.04)), (0.80, (10, 2, 38, -0.04)), (1, (22, 6, 8, -0.06))])
    r = keyed(u, [(0, (-0.04, -0.16, 0.92)), (0.28, (-0.06, -0.14, 0.84)), (0.42, (-0.06, -0.14, 0.84)), (0.68, (-0.10, -0.18, 0.90)), (1, (-0.04, -0.16, 0.92))])
    l = keyed(u, [(0, (0.09, -0.30, 0.84)), (0.28, (0.07, -0.33, 0.90)), (0.42, (0.07, -0.33, 0.90)), (0.68, (0.06, -0.36, 0.97)), (1, (0.09, -0.30, 0.84))])
    return {"hips": (0, 0.07, drop), "lean": lean, "bend": bend, "twist": (0, 0, turn), "head": (-12, 0, 0), "foot_l": (0.13, -0.14, 0, 0), "foot_r": (-0.12, 0.13, 0, 0),
            "hand_l": l, "hand_r": r, "palm_l": (-0.6, -0.7, -0.3), "palm_r": (0.6, -0.6, -0.5)}


def pump(u):
    """Both hands on a hand pump's handle, in step with kit.stroke: high at u = 0, low half way."""
    s = 0.5 + 0.5 * C(TAU * u)
    h = lambda side: (side * 0.045, -0.36 + 0.02 * (1 - s), 0.86 + 0.40 * s)
    return {"hips": (0, 0.02 * (1 - s), -0.02 - 0.09 * (1 - s)), "lean": 3 + 9 * (1 - s), "bend": 2 + 6 * (1 - s), "head": (6, 0, 0), "foot_l": (0.11, -0.06, 0, 0), "foot_r": (-0.11, 0.12, 0, 0),
            "hand_l": h(1), "hand_r": h(-1), "elbow_l": (0.8, 0.3, -0.5), "elbow_r": (-0.8, 0.3, -0.5), "palm_l": (-0.5, -0.85, -0.1), "palm_r": (0.5, -0.85, -0.1)}


def hammer(u):
    k = keyed(u, [(0, (1,)), (0.2, (1,)), (0.36, (0,)), (0.5, (0,)), (1, (1,))])[0]  # 1 raised, 0 struck
    return {"hips": (0, 0, -0.05), "lean": 10 - 6 * k, "bend": 10 - 12 * k, "head": (4, 0, 0), "foot_l": (0.11, -0.1, 0, 0), "foot_r": (-0.1, 0.1, 0, 0),
            "hand_r": mix((-0.1, -0.42, 1.04), (-0.27, -0.06, 1.46), k), "elbow_r": (-0.8, 0.3, -0.4), "palm_r": mix((0.1, -1, -0.2), (0, 0.1, 1), k),
            "hand_l": (0.1, -0.37, 0.94), "palm_l": (-0.5, -0.8, 0)}


def sit(u):
    k = ease(u / 0.8)
    return {"hips": (0, 0.16 * k, -0.37 * k), "lean": 26 * S(math.pi * k) - 2 * k, "bend": 4 * k, "head": (2 * k, 0, 0), "foot_l": (0.1, -0.26 * k, 0, 0), "foot_r": (-0.1, -0.26 * k, 0, 0),
            "hand_l": mix(HANG_L, (0.12, -0.30, 0.93), k), "hand_r": mix(HANG_R, (-0.12, -0.30, 0.93), k), "palm_l": mix((0, 0, -1), (-0.1, -1, -0.15), k), "palm_r": mix((0, 0, -1), (0.1, -1, -0.15), k)}


def climb(u):
    w = S(TAU * u)
    return {"hips": (0.02 * w, 0.02, -0.06 + 0.03 * C(2 * TAU * u)), "lean": 5, "twist": (0, 4 * w, 0), "head": (-16, 0, 0),
            "foot_l": (0.1, -0.1, 0.13 + 0.12 * w, 8), "foot_r": (-0.1, -0.1, 0.13 - 0.12 * w, 8),
            "hand_l": (0.17, -0.31, 1.36 - 0.15 * w), "hand_r": (-0.17, -0.31, 1.36 + 0.15 * w), "elbow_l": (0.6, 0.2, -0.8), "elbow_r": (-0.6, 0.2, -0.8), "palm_l": (-0.1, -0.25, 1), "palm_r": (0.1, -0.25, 1)}


def slip(u):
    k = ease((u - 0.05) / 0.5)
    fall = ease((u - 0.18) / 0.42)
    flail = S(22 * u) * (1 - ease((u - 0.45) / 0.3))
    up = S(math.pi * min(1, u / 0.62))
    foot = lambda s, d: (s * (0.1 + 0.05 * fall), -0.58 * k - d * up, 0.30 * up, -34 * k)
    land = ease((u - 0.5) / 0.2)
    return {"hips": (0, 0.06 * k, -0.70 * fall), "lean": -36 * k + 16 * land, "bend": 22 * land, "head": (14 * k - 8 * land, 0, 0), "foot_l": foot(1, 0.04), "foot_r": foot(-1, -0.04),
            "hand_l": mix(mix(HANG_L, (0.42, -0.2 + 0.1 * flail, 1.34), ease(u / 0.2)), (0.31, 0.20, 0.755), land), "hand_r": mix(mix(HANG_R, (-0.42, -0.2 - 0.1 * flail, 1.34), ease(u / 0.2)), (-0.31, 0.20, 0.755), land),
            "elbow_l": (0.9, 0.5, 0), "elbow_r": (-0.9, 0.5, 0), "palm_l": mix((0.4, 0, 0.8), (0.3, 0.8, -0.3), land), "palm_r": mix((-0.4, 0, 0.8), (-0.3, 0.8, -0.3), land)}


def swim(u):
    """Lying along the water, face forwards: a slow breaststroke with the arms, the legs kicking with the fins."""
    arms = [(0, (0.08, -0.12, 1.72)), (0.35, (0.50, -0.16, 1.45)), (0.6, (0.28, -0.06, 0.95)), (0.8, (0.12, -0.28, 1.25)), (1, (0.08, -0.12, 1.72))]
    hx, hy, hz = keyed(u, arms)
    kick = S(2 * TAU * u)
    return {"hips": (0, 0, 0.02 * S(TAU * u)), "lean": 82, "head": (-62, 0, 0),
            "foot_l": (0.09, 0.66, 0.80 + 0.09 * kick, 150), "foot_r": (-0.09, 0.66, 0.80 - 0.09 * kick, 150),
            "hand_l": (hx, hy, hz), "hand_r": (-hx, hy, hz), "elbow_l": (0.6, 0.2, -0.3), "elbow_r": (-0.6, 0.2, -0.3), "palm_l": (0.2, -0.3, 1), "palm_r": (-0.2, -0.3, 1)}


def float_(u):
    """Upright in the water, treading: the body bobs, the feet kick slowly below, the hands scull at the sides."""
    w = S(TAU * u)
    return {"hips": (0, 0, 0.03 * w), "lean": 6, "head": (-3, 0, 0),
            "foot_l": (0.11, 0.04 + 0.08 * w, 0.14 + 0.05 * C(TAU * u), 35), "foot_r": (-0.11, 0.04 - 0.08 * w, 0.14 - 0.05 * C(TAU * u), 35),
            "hand_l": (0.40, -0.06 + 0.12 * w, 0.86), "hand_r": (-0.40, -0.06 - 0.12 * w, 0.86), "palm_l": (0.3, -0.2 * w, -1), "palm_r": (-0.3, 0.2 * w, -1)}


# name: (pose function, seconds, whether it repeats)
MOVES = {"stand": (stand, 4.0, True), "walk": (walk, 1.0, True), "run": (run, 2 / 3, True), "wave": (wave, 1.0, True), "point": (point, 0.75, False), "think": (think, 4.0, True), "shock": (shock, 1.0, False), "happy": (happy, 1.25, False),
         "carry": (carry, 3.0, True), "dig": (dig, 1.75, True), "hammer": (hammer, 1.0, True), "pump": (pump, 1.5, True), "sit": (sit, 0.75, False), "climb": (climb, 1.0, True), "slip": (slip, 1.25, False),
         "swim": (swim, 1.6, True), "float": (float_, 2.4, True)}
