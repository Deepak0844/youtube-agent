"""Makes the people. Everyone has the same bones; the hero's file also holds the movements, used by all."""
import math

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

from common import add_ball, add_capsule, add_loft, bake_modifiers, finish, front, mat, melt, save, tree_of
from moves import HANG_L, HANG_R, MOVES

V = Vector
HIP, KNEE, ANKLE = V((0.085, 0, 0.79)), V((0.09, -0.012, 0.44)), V((0.09, 0.015, 0.085))
SHOULDER = V((0.168, 0, 1.185))
ARM = V((math.sin(math.radians(38)), 0, -math.cos(math.radians(38))))  # arms rest away from the body, so the sleeves bend well
UPPER, FORE, HAND = 0.235, 0.225, 0.09
ELBOW = SHOULDER + ARM * UPPER
WRIST = ELBOW + ARM * FORE
EYE = V((0.064, -0.142, 1.515))
HEAD = V((0, 0, 1.50))
DROP = V((0, 0, -0.038))  # the face is drawn round HEAD, then the whole head sits this much lower on the neck


def mirror(v):
    return V((-v.x, v.y, v.z))


BONES = [  # name, parent, head, tail
    ("root", None, V((0, 0, 0)), V((0, 0, 0.1))), ("hips", "root", V((0, 0, 0.80)), V((0, 0, 0.90))), ("spine", "hips", V((0, 0, 0.90)), V((0, 0, 1.03))),
    ("chest", "spine", V((0, 0, 1.03)), V((0, 0, 1.20))), ("neck", "chest", V((0, 0, 1.20)), V((0, 0, 1.31)) + DROP), ("head", "neck", V((0, 0, 1.31)) + DROP, V((0, 0, 1.69)) + DROP),
]
for side, f in (("L", lambda v: v), ("R", mirror)):
    BONES += [
        (f"shoulder.{side}", "chest", f(V((0.03, 0, 1.19))), f(SHOULDER)), (f"upperarm.{side}", f"shoulder.{side}", f(SHOULDER), f(ELBOW)), (f"forearm.{side}", f"upperarm.{side}", f(ELBOW), f(WRIST)),
        (f"hand.{side}", f"forearm.{side}", f(WRIST), f(WRIST + ARM * HAND)), (f"thigh.{side}", "hips", f(HIP), f(KNEE)), (f"shin.{side}", f"thigh.{side}", f(KNEE), f(ANKLE)),
        (f"foot.{side}", f"shin.{side}", f(ANKLE), f(ANKLE + V((0, -0.13, -0.05)))), (f"eye.{side}", "head", f(EYE + DROP), f(EYE + DROP + V((0, -0.05, 0)))),
    ]


def skeleton():
    data = bpy.data.armatures.new("person")
    rig = bpy.data.objects.new("person", data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for name, parent, head, tail in BONES:
        b = data.edit_bones.new(name)
        b.head, b.tail, b.roll = head, tail, 0
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


# ---------------- dressing the bones ----------------
def lower(o):
    for v in o.data.vertices:
        v.co += DROP


def rigid(o, rig, bone):
    if bone == "head" or bone.startswith("eye"):
        lower(o)
    g = o.vertex_groups.new(name=bone)
    g.add(range(len(o.data.vertices)), 1.0, "REPLACE")
    _wear(o, rig)


def _wear(o, rig):
    o.parent = rig
    m = o.modifiers.new("bones", "ARMATURE")
    m.object = rig


def soft(o, rig, names):
    """Skin that follows the nearest of these bones, fading where they meet."""
    segs = [(n, V(b[2]), V(b[3])) for b in BONES for n in [b[0]] if n in names]
    groups = {n: o.vertex_groups.new(name=n) for n, _, _ in segs}
    step = lambda x: max(0.0, min(1.0, x)) ** 2 * (3 - 2 * max(0.0, min(1.0, x)))
    for v in o.data.vertices:
        w = {}
        for n, a, b in segs:
            if (n.endswith(".L") and v.co.x < -0.005) or (n.endswith(".R") and v.co.x > 0.005):
                continue
            u = max(0.0, min(1.0, (v.co - a).dot(b - a) / (b - a).length_squared))
            w[n] = 1 / max((v.co - a.lerp(b, u)).length, 0.004) ** 7
        if "chest" in names:  # only the sleeve follows the arm, never the side of the body
            p = V((abs(v.co.x), v.co.y, v.co.z)) - SHOULDER
            along = p.dot(ARM)
            below = (abs(v.co.x) - 0.165) * 0.946 + (v.co.z - 1.092) * 0.326  # which side of the line through the armpit
            arm = min(step((along + 0.045) / 0.11), step((below + 0.020) / 0.045))
            body = sum(x for n, x in w.items() if not n.startswith(("upperarm", "forearm")))
            limb = sum(x for n, x in w.items() if n.startswith(("upperarm", "forearm")))
            if limb:
                w = {n: x / limb * arm if n.startswith(("upperarm", "forearm")) else x / body * (1 - arm) for n, x in w.items()}
        total = sum(w.values())
        for n, x in sorted(w.items(), key=lambda i: -i[1])[:4]:
            if x / total > 0.02:
                groups[n].add([v.index], x / total, "REPLACE")
    _wear(o, rig)


ARMS = [f"{n}.{s}" for s in "LR" for n in ("shoulder", "upperarm", "forearm")]
TOP = ["hips", "spine", "chest", "neck", *ARMS]
LEGS = ["hips", *[f"{n}.{s}" for s in "LR" for n in ("thigh", "shin")]]


# ---------------- the body ----------------
def head_and_face(rig, look):
    skin = mat("skin", look["skin"], 0.55)
    bm = bmesh.new()
    for v in add_ball(bm, HEAD, (0.172, 0.166, 0.188), sub=5):
        d = v.co - HEAD
        low = max(0.0, -d.z / 0.188)
        v.co.x = HEAD.x + d.x * (1 - 0.20 * low ** 1.6)          # a chin
        v.co.y = HEAD.y + d.y * (1 - 0.10 * low ** 2) - 0.012 * low
    skull = finish("skull", bm, skin)
    face = tree_of(skull)
    bm = bmesh.new()
    bm.from_mesh(skull.data)
    for s in (1, -1):
        add_ball(bm, (s * 0.168, 0.012, 1.485), (0.024, 0.036, 0.046), Matrix.Rotation(s * 0.35, 3, "Z"), 3)
    add_ball(bm, front(face, 0, 1.462, 0.004), (0.026, 0.028, 0.023), None, 3)
    add_loft(bm, [(0, 0.012, 1.17), (0, 0.012, 1.25), (0, 0.008, 1.36)], [0.072, 0.063, 0.072], 20)
    old = skull.data
    head = melt(finish("body_head", bm, skin), 0.007, 3, 2800)
    bpy.data.objects.remove(skull)
    bpy.data.meshes.remove(old)
    face = tree_of(head)
    lower(head)
    soft(head, rig, ["chest", "neck", "head"])

    inner = mat("ear", look["skin_dark"], 0.7)
    white, iris, black, shine = mat("eye_white", "FFFFFF", 0.25), mat("iris", "4A2A17", 0.3), mat("ink", "17100D", 0.35), mat("shine", "FFFFFF", 0.1)
    for side, s in (("L", 1), ("R", -1)):
        e = V((s * EYE.x, EYE.y, EYE.z))
        for name, at, size, m, sub in (("white", (0, 0.012, 0), (0.050, 0.030, 0.058), white, 3), ("iris", (-s * 0.006, -0.0135, -0.002), (0.031, 0.0085, 0.035), iris, 3),
                                       ("pupil", (-s * 0.006, -0.0195, -0.002), (0.021, 0.0055, 0.024), black, 3), ("shine", (-s * 0.006 + 0.009, -0.0245, 0.010), (0.0075, 0.003, 0.0085), shine, 2)):
            bm = bmesh.new()
            add_ball(bm, e + V(at), size, None, sub)
            rigid(finish(f"eye_{name}_{side}", bm, m), rig, f"eye.{side}")
    bm = bmesh.new()
    for s in (1, -1):
        add_ball(bm, V((s * 0.186, 0.002, 1.487)), (0.006, 0.020, 0.028), Matrix.Rotation(s * 0.35, 3, "Z"), 2)
    rigid(finish("body_ears", bm, inner), rig, "head")
    moods(rig, face, look)
    return face


def moods(rig, face, look):
    brow, lip, dark, tongue, teeth = mat("brow", look["hair"], 0.7), mat("lips", look["lips"], 0.6), mat("mouth", "4A1513", 0.6), mat("tongue", "D9605A", 0.5), mat("teeth", "FFFFFF", 0.3)

    def line(name, pts, r, m):
        bm = bmesh.new()
        for side in (1, -1) if name.endswith("brows") else (1,):
            p = [front(face, side * x, z, 0.004 if name.endswith("brows") else 0.0065) for x, z in pts]
            add_capsule(bm, p, r, 10, (0, 0, 1))
        rigid(finish(name, bm, m), rig, "head")

    def patch(name, cx, cz, w, h, m, out, top_flat=0.0):
        """A shape lying on the face: an oval, or one with a flat upper edge."""
        bm = bmesh.new()
        rings = [[bm.verts.new(front(face, cx + w * k * math.cos(a), cz + h * k * (math.sin(a) if math.sin(a) < 0 else math.sin(a) * (1 - top_flat)), out)) for a in (math.tau * i / 28 for i in range(28))] for k in (0.35, 0.7, 1.0)]
        mid = bm.verts.new(front(face, cx, cz, out))
        for i in range(28):
            bm.faces.new((mid, rings[0][i], rings[0][(i + 1) % 28]))
            for r, q in zip(rings, rings[1:]):
                bm.faces.new((r[i], q[i], q[(i + 1) % 28], r[(i + 1) % 28]))
        o = finish(name, bm, m)
        if sum(p.normal.y for p in o.data.polygons) > 0:
            o.data.flip_normals()
        rigid(o, rig, "head")

    thick = look.get("brow", 0.0092)
    b = [thick * 0.75, thick * 1.1, thick, thick * 0.6]
    line("mood_happy_brows", [(0.028, 1.592), (0.052, 1.606), (0.082, 1.603), (0.107, 1.584)], b, brow)
    line("mood_worried_brows", [(0.024, 1.617), (0.050, 1.610), (0.080, 1.596), (0.104, 1.577)], b, brow)
    line("mood_shocked_brows", [(0.028, 1.622), (0.052, 1.638), (0.082, 1.634), (0.107, 1.614)], b, brow)
    line("mood_angry_brows", [(0.020, 1.570), (0.046, 1.581), (0.078, 1.599), (0.106, 1.604)], b, brow)
    line("mood_tired_brows", [(0.026, 1.590), (0.052, 1.591), (0.080, 1.583), (0.105, 1.568)], b, brow)
    patch("mood_happy_mouth", 0, 1.412, 0.056, 0.036, dark, 0.0055, 0.86)
    patch("mood_happy_teeth", 0, 1.4095, 0.048, 0.0115, teeth, 0.0085, 0.75)
    patch("mood_happy_tongue", 0, 1.3865, 0.026, 0.0085, tongue, 0.0085)
    line("mood_worried_mouth", [(-0.042, 1.384), (-0.030, 1.393), (-0.015, 1.399), (0.0, 1.401), (0.015, 1.399), (0.030, 1.393), (0.042, 1.384)], [0.005, 0.006, 0.0065, 0.0065, 0.0065, 0.006, 0.005], lip)
    patch("mood_shocked_mouth", 0, 1.390, 0.027, 0.037, dark, 0.0055)
    patch("mood_shocked_tongue", 0, 1.368, 0.016, 0.010, tongue, 0.0085)
    line("mood_angry_mouth", [(-0.038, 1.392), (-0.014, 1.403), (0.016, 1.402), (0.040, 1.388)], [0.0055, 0.007, 0.007, 0.0055], lip)
    line("mood_tired_mouth", [(-0.030, 1.398), (0.0, 1.396), (0.030, 1.400)], [0.005, 0.006, 0.005], lip)


def hands(rig, look):
    skin = mat("skin", look["skin"], 0.55)
    bm = bmesh.new()
    for f in ((lambda v: v), mirror):
        d = ARM
        n = V((-d.z, 0, d.x))                       # out of the back of the hand, away from the body
        inward = -n
        add_loft(bm, [f(SHOULDER + d * 0.10), f(ELBOW), f(ELBOW + d * 0.07), f(WRIST)], [0.044, 0.042, 0.041, 0.030], 16, (0, 1, 0))
        palm = WRIST + d * 0.045
        m = Matrix((f(n), V((0, 1, 0)), f(d))).transposed()
        add_ball(bm, f(palm), (0.021, 0.040, 0.050), m, 3)
        for i, (y, length) in enumerate(((-0.029, 0.052), (-0.010, 0.060), (0.010, 0.057), (0.028, 0.046))):
            a = WRIST + d * 0.078 + V((0, y, 0))
            add_capsule(bm, [f(a), f(a + d * length * 0.55 + inward * 0.005), f(a + d * length + inward * 0.018)], [0.0125, 0.0122, 0.0108], 10)
        a = WRIST + d * 0.028 + V((0, -0.028, 0)) + inward * 0.006
        add_capsule(bm, [f(a), f(a + d * 0.030 + V((0, -0.024, 0)) + inward * 0.006), f(a + d * 0.060 + V((0, -0.030, 0)) + inward * 0.012)], [0.0145, 0.0138, 0.0118], 10)
    o = melt(finish("body_arms", bm, skin), 0.0048, 2, 3000)
    soft(o, rig, [f"{n}.{s}" for s in "LR" for n in ("upperarm", "forearm", "hand")])


def trousers(rig, name, colour, rough=0.8, tucked=False):
    end, cuff = (0.20, 0.050) if tucked else (0.075, 0.066)
    bm = bmesh.new()
    add_loft(bm, [(0, 0, 0.735), (0, 0, 0.80), (0, 0.002, 0.87), (0, 0, 0.925)], [(0.120, 0.088), (0.150, 0.104), (0.146, 0.102), (0.136, 0.096)], 28, square=2.3)
    for s in (1, -1):
        add_loft(bm, [(s * 0.076, 0, 0.83), (s * 0.083, 0, 0.72), (s * 0.089, -0.008, 0.50), (s * 0.090, -0.010, 0.43), (s * 0.090, 0.004, 0.27), (s * 0.090, 0.010, end)], [0.078, 0.084, 0.068, 0.065, 0.062, cuff], 20)
    soft(melt(finish(name, bm, mat(name.split("_", 2)[2], colour, rough)), 0.011, 4, 1800), rig, LEGS)


def shoes(rig, name, colour, sole, boot=False):
    bm, under = bmesh.new(), bmesh.new()
    for s in (1, -1):
        x = s * 0.092
        add_ball(bm, (x, 0.012, 0.062), (0.052, 0.062, 0.052), None, 3)
        add_ball(bm, (x + s * 0.004, -0.095, 0.050), (0.056, 0.082, 0.042), None, 3)
        add_ball(bm, (x + s * 0.002, -0.04, 0.056), (0.051, 0.08, 0.047), None, 3)
        if boot:
            add_loft(bm, [(x, 0.012, 0.06), (x, 0.012, 0.20), (x, 0.012, 0.25)], [0.058, 0.070, 0.076], 18)
        add_loft(under, [(x, 0.075, 0.012), (x, 0.045, 0.012), (x + s * 0.002, -0.04, 0.012), (x + s * 0.004, -0.12, 0.012), (x + s * 0.004, -0.178, 0.014)], [(0.032, 0.013), (0.048, 0.015), (0.048, 0.015), (0.053, 0.015), (0.032, 0.013)], 14, square=4)
    for o in (melt(finish(name, bm, mat(name.split("_", 2)[2], colour, 0.5)), 0.009, 3, 900), finish(f"{name}_sole", under, mat("sole", sole, 0.8))):
        feet = {f: o.vertex_groups.new(name=f) for f in ("foot.L", "foot.R", "shin.L", "shin.R")}
        for v in o.data.vertices:
            side = "L" if v.co.x > 0 else "R"
            up = max(0.0, min(1.0, (v.co.z - 0.10) / 0.08)) if boot else 0.0
            if up < 1:
                feet[f"foot.{side}"].add([v.index], 1 - up, "REPLACE")
            if up > 0:
                feet[f"shin.{side}"].add([v.index], up, "REPLACE")
        _wear(o, rig)


def top(rig, name, colour, sleeve, hem=0.765, fat=0.0, collar=None, rough=0.8, stand_collar=False, belly=None):
    """A shirt or coat. `sleeve` is how far down the arm it goes (0 shoulder, 1 wrist)."""
    bm = bmesh.new()
    add_loft(bm, [(0, 0.0, hem), (0, 0.0, 0.84), (0, 0.0, 0.95), (0, -0.002, 1.06), (0, 0.002, 1.15), (0, 0.006, 1.205), (0, 0.010, 1.235)],
             [(0.158 + fat * 1.5, 0.114 + fat * 1.5), (0.154 + fat, 0.110 + fat), (0.148 + fat, 0.104 + fat), (0.160 + fat, 0.108 + fat), (0.168 + fat, 0.100 + fat), (0.128 + fat, 0.084 + fat), (0.072 + fat, 0.066 + fat)], 32, square=2.35)
    for f in ((lambda v: v), mirror):
        a, full = V((0.115, 0, 1.175)), (WRIST - SHOULDER).length
        end = SHOULDER + ARM * full * sleeve
        add_loft(bm, [f(a), f(SHOULDER + ARM * 0.02), f(SHOULDER.lerp(end, 0.5)), f(end)], [0.052 + fat, 0.060 + fat, 0.059 + fat, (0.062 if sleeve < 0.7 else 0.050) + fat], 20, (0, 1, 0))
        add_ball(bm, f(SHOULDER + V((-0.010, 0, -0.006))), 0.059 + fat, None, 3)
    if belly:
        add_ball(bm, (0, -0.050, 0.915), belly, None, 4)
    o = melt(finish(name, bm, mat(name.split("_", 2)[2], colour, rough)), 0.0105, 4, 2800)
    soft(o, rig, TOP + (["thigh.L", "thigh.R"] if hem < 0.7 else []))  # a long coat bends with the legs
    cloth = tree_of(o)
    if collar:
        bm = bmesh.new()
        for s in (1, -1):
            if stand_collar:
                pts = [(s * 0.004, -0.082 - fat, 1.222), (s * 0.052, -0.058 - fat, 1.245), (s * 0.078, 0.010, 1.262), (s * 0.048, 0.072, 1.272), (0, 0.086, 1.274)]
                add_loft(bm, pts, [(0.026, 0.012)] * 5, 12, (0, 0, 1), 3)
            else:
                # two pointed flaps lying on the chest, and the band behind the neck
                add_loft(bm, [(s * 0.030, -0.080, 1.220), (s * 0.050, -0.068, 1.232), (s * 0.074, 0.006, 1.252), (s * 0.045, 0.066, 1.262), (0, 0.078, 1.264)], [(0.010, 0.006), (0.020, 0.008), (0.021, 0.008), (0.019, 0.008), (0.018, 0.008)], 12, (0, 0.25, 1), 3)
                # a pointed flap lying on the chest
                edge = [front(cloth, s * x, z, 0.004) for x, z in ((0.012, 1.222), (0.031, 1.184), (0.060, 1.134), (0.074, 1.172), (0.078, 1.220), (0.044, 1.229))]
                under, over = [bm.verts.new(q) for q in edge], [bm.verts.new(q + V((0, -0.007, 0.002))) for q in edge]
                bm.faces.new(under)
                bm.faces.new(over[::-1])
                for i in range(6):
                    bm.faces.new((under[i], over[i], over[(i + 1) % 6], under[(i + 1) % 6]))
        rigid(finish(f"{name}_collar", bm, mat("collar", collar, rough)), rig, "chest")
    return cloth


def buttons(rig, name, cloth, colour, zs, strip=None):
    bm = bmesh.new()
    for z in zs:
        add_ball(bm, front(cloth, 0, z, 0.003), (0.0085, 0.0045, 0.0085), None, 2)
    soft(finish(f"{name}_buttons", bm, mat("button", colour, 0.4)), rig, ["hips", "spine", "chest"])
    if strip:
        bm = bmesh.new()
        add_loft(bm, [front(cloth, 0, z, 0.0015) for z in (1.165, 1.1, 1.0, 0.9, 0.82, 0.775)], [(0.013, 0.004)] * 6, 10, (1, 0, 0), 4)
        soft(finish(f"{name}_strip", bm, mat("strip", strip, 0.8)), rig, ["hips", "spine", "chest"])


def again(rig, name, other):
    """The same part in a second outfit, stored once."""
    o = bpy.data.objects[name].copy()
    o.name = other
    bpy.context.scene.collection.objects.link(o)


def hair_short(rig, name, colour, flat=False):
    """Short sides and a swept, full top. `flat` fits under a helmet."""
    bm = bmesh.new()
    add_ball(bm, HEAD + V((0, 0.010, 0.008)), (0.181, 0.176, 0.192), None, 5)
    bm.verts.ensure_lookup_table()
    gone = []
    for v in bm.verts:
        x, y, z = abs(v.co.x), v.co.y, v.co.z
        line = 1.608 + 0.018 * math.cos(x * 22) if y < -0.07 else 1.50 + max(0.0, (-0.005 - y)) * 1.65 if y < 0.02 else 1.50 - (y - 0.02) * 0.95
        if z < line:
            gone.append(v)
    bmesh.ops.delete(bm, geom=gone, context="VERTS")
    cap = finish(name, bm, mat("hair", colour, 0.55))
    th = cap.modifiers.new("thick", "SOLIDIFY")
    th.thickness, th.offset = 0.030, 0.0
    bake_modifiers(cap)
    bm = bmesh.new()
    bm.from_mesh(cap.data)
    old = cap.data
    if not flat:
        # a full, soft top: rolls from a parting on his left over to his right, each a little lower than the one before
        for i in range(7):
            k = i / 6
            y, high = -0.118 + 0.205 * k, 1.708 - 0.016 * k - 0.030 * max(0.0, k - 0.6)
            add_capsule(bm, [(0.100, y + 0.012, 1.628), (0.068, y, high - 0.028), (0.010, y - 0.008, high), (-0.062, y - 0.006, high - 0.012), (-0.118, y, high - 0.058), (-0.150, y + 0.010, 1.590)], [0.026, 0.038, 0.044, 0.044, 0.036, 0.020], 12, (0, 1, 0))
        # the front swings up from the forehead and falls to one side
        for i in range(5):
            x = 0.070 - 0.040 * i
            add_capsule(bm, [(x, -0.118, 1.672), (x - 0.012, -0.160, 1.684 - 0.004 * i), (x - 0.034, -0.176, 1.656 - 0.006 * i), (x - 0.052, -0.170, 1.628 - 0.006 * i)], [0.034, 0.030, 0.021, 0.009], 12)
        for s in (1, -1):
            add_capsule(bm, [(s * 0.168, -0.042, 1.575), (s * 0.171, -0.030, 1.520), (s * 0.166, -0.030, 1.478)], [0.018, 0.014, 0.009], 10)
    m = cap.data.materials[0]
    bpy.data.objects.remove(cap)
    bpy.data.meshes.remove(old)
    rigid(melt(finish(name, bm, m), 0.0085, 7, 2000 if not flat else 900), rig, "head")


def helmet(rig, name, colour):
    bm = bmesh.new()
    c = HEAD + V((0, 0.006, 0.060))
    add_ball(bm, c, (0.196, 0.205, 0.178), None, 4)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=c + V((0, 0, 0.012)), plane_no=(0, 0.10, -1), clear_outer=True)
    edge = [e for e in bm.edges if e.is_boundary]
    bmesh.ops.edgeloop_fill(bm, edges=edge)
    add_loft(bm, [(0, -0.135, 1.596), (0, -0.215, 1.588), (0, -0.262, 1.578)], [(0.150, 0.011), (0.120, 0.009), (0.060, 0.007)], 20, (1, 0, 0), 2.6)
    for x in (-0.045, 0, 0.045):
        add_loft(bm, [(x, c.y + 0.209 * math.sin(a), c.z + (0.181 - abs(x) * 0.12) * math.cos(a)) for a in (math.radians(d) for d in range(-72, 80, 12))], [(0.011, 0.009)] * 13, 10, (1, 0, 0), 3)
    rigid(finish(name, bm, mat("helmet", colour, 0.35)), rig, "head")


def vest(rig, name, colour, tape):
    """A sleeveless safety vest, open at the front, with light tapes."""
    bm = bmesh.new()
    add_loft(bm, [(0, 0, 0.80), (0, 0, 0.95), (0, -0.002, 1.06), (0, 0.002, 1.145), (0, 0.006, 1.200), (0, 0.010, 1.232)], [(0.172, 0.127), (0.164, 0.120), (0.175, 0.124), (0.172, 0.115), (0.134, 0.099), (0.082, 0.079)], 36, square=2.35)
    o = melt(finish(name, bm, mat("vest", colour, 0.7)), 0.0105, 2, 1800)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    def cut(at, out, clear=False):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=at, plane_no=out, clear_outer=clear)
    cut((0, 0, 0.812), (0, 0, -1), True)
    cut((0, 0, 1.218), (0, 0, 1), True)
    for s in (1, -1):
        cut((s * 0.018, 0, 0), (s, 0, 0))
        cut((s * 0.018, 0, 1.08), (s, 0, -0.36))
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if (c := f.calc_center_median()).y < -0.03 and abs(c.x) < 0.018 + max(0.0, c.z - 1.08) * 0.36], context="FACES")
    bm.to_mesh(o.data)
    bm.free()
    o.data.update()
    soft(o, rig, ["hips", "spine", "chest"])
    skin = tree_of(o)
    bm = bmesh.new()
    for z in (0.885, 0.985):
        ring = []
        for i in range(49):
            a = math.radians(-82 + 344 * i / 48)          # all round but the opening
            d = V((math.cos(a), math.sin(a), 0))
            hit, n, _, _ = skin.ray_cast(V((0, 0, z)) + d * 0.6, -d)
            if hit:
                ring.append(hit + d * 0.002)
        add_loft(bm, ring, [(0.016, 0.0035)] * len(ring), 8, (0, 0, 1), 4)
    for s in (1, -1):
        p = [front(skin, s * 0.092, z, 0.002) for z in (0.985, 1.05, 1.11, 1.155)]
        add_loft(bm, p, [(0.016, 0.0035)] * len(p), 8, (1, 0, 0), 4)
    soft(finish(f"{name}_tape", bm, mat("tape", tape, 0.3)), rig, ["hips", "spine", "chest"])


# ---------------- the movements ----------------
def animate(rig):
    """Poses (moves.py) become turns of the bones: the back leans, then legs and arms reach for their places."""
    rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
    parent = {b[0]: b[1] for b in BONES}
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    rig.animation_data_create()

    def turned(point, nod=0.0, turn=0.0, tilt=0.0):
        r = Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Rotation(math.radians(nod), 4, "X") @ Matrix.Rotation(math.radians(tilt), 4, "Y")
        return Matrix.Translation(point) @ r @ Matrix.Translation(-V(point))

    def aim(bone, at, towards, base):
        """The bone at `at`, pointing along `towards`, turned as little as possible from how `base` would hold it."""
        held = (base @ rest[bone]).to_3x3()
        return Matrix.Translation(at) @ (held.col[1].rotation_difference(towards).to_matrix() @ held).to_4x4()

    def reach(a, target, l1, l2, pole):
        d = target - a
        far = min(d.length, (l1 + l2) * 0.9995)
        d.normalize()
        side = pole - d * d.dot(pole)
        side = side.normalized() if side.length > 1e-5 else d.orthogonal().normalized()
        along = (l1 * l1 - l2 * l2 + far * far) / (2 * far)
        return a + d * along + side * math.sqrt(max(0.0, l1 * l1 - along * along)), a + d * far

    def solve(p):
        out = {"root": rest["root"].copy()}
        hip_m = Matrix.Translation(V(p.get("hips", (0, 0, 0)))) @ turned((0, 0, 0.80), p.get("lean", 0) * 0.55, p.get("twist", (0, 0, 0))[2] * -0.35)
        tw = p.get("twist", (0, 0, 0))
        spine_m = hip_m @ turned((0, 0, 0.90), p.get("lean", 0) * 0.25 + p.get("bend", 0) * 0.5, tw[2] * 0.6, tw[1] * 0.5)
        chest_m = spine_m @ turned((0, 0, 1.03), p.get("lean", 0) * 0.20 + p.get("bend", 0) * 0.5, tw[2] * 0.75, tw[1] * 0.5)
        nod, turn, tilt = p.get("head", (0, 0, 0))
        neck_m = chest_m @ turned((0, 0, 1.20), nod * 0.4, turn * 0.4, tilt * 0.4)
        head_m = neck_m @ turned((0, 0, 1.31 + DROP.z), nod * 0.6, turn * 0.6, tilt * 0.6)
        for n, m in (("hips", hip_m), ("spine", spine_m), ("chest", chest_m), ("neck", neck_m), ("head", head_m), ("eye.L", head_m), ("eye.R", head_m)):
            out[n] = m @ rest[n]
        for side, s in (("L", 1), ("R", -1)):
            low = side.lower()
            # legs: the ankle goes where the foot stands, the knee points forwards
            fx, fy, fz, pitch = p.get(f"foot_{low}", (s * 0.085, 0, 0, 0))
            ball = V((fx, fy - 0.10, fz + 0.01)) if pitch > 0 else V((fx, fy + 0.05, fz + 0.01))  # the part that stays down when the foot tips
            tip = Matrix.Rotation(math.radians(pitch), 3, "X")
            ankle = ball + tip @ (V((fx, fy + ANKLE.y, fz + ANKLE.z)) - ball)
            hip = hip_m @ V((s * HIP.x, HIP.y, HIP.z))
            knee, ankle = reach(hip, ankle, (KNEE - HIP).length, (ANKLE - KNEE).length, hip_m.to_3x3() @ V((s * 0.12, -1, 0)))
            out[f"thigh.{side}"] = aim(f"thigh.{side}", hip, knee - hip, hip_m)
            out[f"shin.{side}"] = aim(f"shin.{side}", knee, ankle - knee, out[f"thigh.{side}"] @ rest[f"thigh.{side}"].inverted())
            out[f"foot.{side}"] = Matrix.Translation(ankle) @ (tip @ rest[f"foot.{side}"].to_3x3()).to_4x4()
            # arms: the wrist goes to its place, which moves with the chest
            hand = V(p.get(f"hand_{low}", HANG_L if s > 0 else HANG_R))
            lift = max(0.0, min(1.0, (hand.z - 1.15) / 0.4))
            sh_m = chest_m @ turned((s * 0.03, 0, 1.19), 0, 0, -s * 16 * lift)
            shoulder = sh_m @ V((s * SHOULDER.x, SHOULDER.y, SHOULDER.z))
            out[f"shoulder.{side}"] = sh_m @ rest[f"shoulder.{side}"]
            c3 = chest_m.to_3x3()
            elbow, wrist = reach(shoulder, chest_m @ hand, UPPER, FORE, c3 @ V(p.get(f"elbow_{low}", (s * 0.25, 1, -0.1))))
            out[f"upperarm.{side}"] = aim(f"upperarm.{side}", shoulder, elbow - shoulder, sh_m)
            fore_m = out[f"upperarm.{side}"] @ rest[f"upperarm.{side}"].inverted()
            out[f"forearm.{side}"] = aim(f"forearm.{side}", elbow, wrist - elbow, fore_m)
            palm = p.get(f"palm_{low}")
            hand_m = out[f"forearm.{side}"] @ rest[f"forearm.{side}"].inverted()
            out[f"hand.{side}"] = aim(f"hand.{side}", wrist, (c3 @ V(palm)).normalized() if palm else wrist - elbow, hand_m)
        return out

    for name, (pose, seconds, _loops) in MOVES.items():
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        rig.animation_data.action = act
        frames = round(seconds * 24)
        last = {}
        for f in range(frames + 1):
            world = solve(pose(f / frames))
            for b, _, _, _ in BONES:
                if b == "root":
                    continue
                up, here = parent[b], rig.pose.bones[b]
                local = (rest[up].inverted() @ rest[b]).inverted() @ (world[up].inverted() @ world[b])
                q = local.to_quaternion()
                if b in last and q.dot(last[b]) < 0:
                    q = -q
                last[b] = q
                here.rotation_quaternion = q
                here.keyframe_insert("rotation_quaternion", frame=f)
                if b == "hips":
                    here.location = local.to_translation()
                    here.keyframe_insert("location", frame=f)
    rig.animation_data.action = None
    for pb in rig.pose.bones:
        pb.rotation_quaternion, pb.location = (1, 0, 0, 0), (0, 0, 0)


# ---------------- who they are ----------------
HERO_LOOK = {"skin": "B06E42", "skin_dark": "8E5231", "hair": "1A1311", "lips": "7A3527"}


def hero():
    look = HERO_LOOK
    rig = skeleton()
    head_and_face(rig, look)
    hands(rig, look)
    # everyday: half-sleeve shirt, jeans, brown shoes
    hair_short(rig, "outfit_everyday_hair", look["hair"])
    cloth = top(rig, "outfit_everyday_shirt", "E8472F", 0.44, collar="DB412B")
    buttons(rig, "outfit_everyday_shirt", cloth, "FFF3E0", (1.12, 1.03, 0.94, 0.85), strip="D53F29")
    trousers(rig, "outfit_everyday_jeans", "2F5597")
    shoes(rig, "outfit_everyday_shoes", "7A4526", "F1E7D6")
    # work: helmet, safety vest, boots
    hair_short(rig, "outfit_work_hair", look["hair"], flat=True)
    helmet(rig, "outfit_work_helmet", "FFC629")
    top(rig, "outfit_work_tshirt", "2E6FB7", 0.44, collar=None)
    vest(rig, "outfit_work_vest", "FF7A1A", "F4F7E8")
    trousers(rig, "outfit_work_trousers", "3B4252", tucked=True)
    shoes(rig, "outfit_work_boots", "8A5A2E", "2B2320", boot=True)
    # rain: long yellow coat and rubber boots
    again(rig, "outfit_everyday_hair", "outfit_rain_hair")
    cloth = top(rig, "outfit_rain_coat", "FFCB2E", 0.97, hem=0.60, fat=0.012, collar="F0B41C", rough=0.35, stand_collar=True)
    buttons(rig, "outfit_rain_coat", cloth, "2A4B7C", (1.10, 0.99, 0.88, 0.77))
    trousers(rig, "outfit_rain_jeans", "2F5597", tucked=True)
    shoes(rig, "outfit_rain_boots", "2A6FDB", "1D3F7A", boot=True)
    animate(rig)
    save("person-hero", animated=True)


PEOPLE = {"hero": hero}

