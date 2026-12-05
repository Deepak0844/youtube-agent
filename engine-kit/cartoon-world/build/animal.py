"""Makes the animals: one four-legged skeleton, shaped into each animal by the numbers in ANIMALS only. Movements and
moods are baked into each animal's own file (animal_moves.py). Everything faces -y, stands on z = 0, in metres."""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from animal_moves import MOODS, MOVES, RUN_DUTY, RUN_PERIOD, bake, measure, run
from common import add_ball, add_capsule, add_loft, finish, mat, melt, save

V = Vector

ANIMALS = {
    "cow": dict(
        hip_h=0.78, hip_w=0.20, front_y=-0.48, back_y=0.50, chest=(0.33, 0.40), belly=(0.36, 0.43), rump=(0.31, 0.37), body_z=1.00,
        upper=(0.11, 0.07), lower=(0.065, 0.052), neck=((0, -0.62, 1.12), (0, -0.88, 1.38)), neck_r=(0.20, 0.13),
        head=(0, -0.99, 1.45), head_r=(0.218, 0.23, 0.218), snout=((0, -1.09, 1.40), (0, -1.25, 1.30)), snout_r=(0.147, 0.129),
        ear=(0.30, -0.96, 1.50), ear_size=(0.212, 0.056, 0.106), ear_turn=16, hump=0.17, udder=True,
        horns=([(0.10, 0.0, 0.16), (0.19, -0.01, 0.27), (0.18, -0.03, 0.37)], (0.04, 0.027, 0.009), "D9C7A0"),
        tail=((0, 0.80, 1.20), (0, 0.93, 0.82), (0, 0.92, 0.45)), tail_r=(0.035, 0.022), tuft=0.075,
        eye=(0.118, -1.15, 1.51), eye_r=0.046, stride=0.40, period=1.5, rest="lie", paw=False,
        coats={"white-brown": ["F1E7D6", "8A4A2B"], "white-black": ["F4F1EA", "2A2623"], "brown": ["9A5A32", "6E3B1F"]},
        muzzle="D9A692", hoof="3A2A22", ears_in_patch=True,
        patches=[((0.30, -0.05, 1.20), 0.30), ((-0.36, 0.35, 0.95), 0.34), ((0.10, 0.62, 1.28), 0.22), ((-0.25, -0.42, 1.30), 0.22), ((0.06, -0.99, 1.60), 0.12)],
    ),
    "dog": dict(
        hip_h=0.34, hip_w=0.085, front_y=-0.20, back_y=0.22, chest=(0.135, 0.165), belly=(0.115, 0.13), rump=(0.12, 0.14), body_z=0.43,
        upper=(0.052, 0.032), lower=(0.032, 0.027), neck=((0, -0.25, 0.48), (0, -0.33, 0.64)), neck_r=(0.095, 0.07),
        head=(0, -0.37, 0.70), head_r=(0.115, 0.12, 0.11), snout=((0, -0.44, 0.68), (0, -0.55, 0.655)), snout_r=(0.058, 0.036),
        ear=(0.072, -0.35, 0.805), ear_size=(0.038, 0.022, 0.085), ear_turn=-22, horns=None, hump=0.0, udder=False,
        tail=((0, 0.30, 0.48), (0, 0.42, 0.62), (0, 0.38, 0.73)), tail_r=(0.034, 0.022), tuft=0.0,
        eye=(0.054, -0.465, 0.735), eye_r=0.026, stride=0.20, period=0.9, rest="sit", paw=True,
        coats={"brown": ["C98A4B", "F3E4CC"], "black": ["2B2622", "D9C8B0"], "white-brown": ["F2EBDD", "A8693A"]},
        muzzle="F3E4CC", hoof="F3E4CC", ears_in_patch=False,
        patches=[((0, -0.30, 0.38), 0.14), ((0, -0.53, 0.62), 0.075), ((0, 0.40, 0.72), 0.07)],
    ),
    "goat": dict(
        hip_h=0.44, hip_w=0.09, front_y=-0.24, back_y=0.25, chest=(0.14, 0.17), belly=(0.14, 0.16), rump=(0.12, 0.14), body_z=0.56,
        upper=(0.045, 0.03), lower=(0.026, 0.021), neck=((0, -0.30, 0.62), (0, -0.38, 0.80)), neck_r=(0.08, 0.06),
        head=(0, -0.42, 0.86), head_r=(0.085, 0.10, 0.09), snout=((0, -0.49, 0.83), (0, -0.60, 0.76)), snout_r=(0.05, 0.035),
        ear=(0.095, -0.40, 0.89), ear_size=(0.075, 0.022, 0.032), ear_turn=35, hump=0.0, udder=False,
        horns=([(0.04, 0.0, 0.08), (0.06, 0.05, 0.15), (0.075, 0.11, 0.17)], (0.022, 0.016, 0.006), "8C7A63"),
        beard=([(0, -0.52, 0.78), (0, -0.54, 0.68)], (0.022, 0.008)),
        tail=((0, 0.34, 0.66), (0, 0.38, 0.72), (0, 0.38, 0.79)), tail_r=(0.025, 0.016), tuft=0.0,
        eye=(0.05, -0.51, 0.89), eye_r=0.022, stride=0.24, period=0.9, rest="lie", paw=False,
        coats={"white": ["F1EEE6", "D8D0C2"], "black": ["2B2826", "D9D2C5"], "brown-white": ["8C5A36", "F1EAE0"]},
        muzzle="D9CFC1", hoof="3A3029", ears_in_patch=False,
        patches=[((0, -0.28, 0.48), 0.10), ((0.10, 0.16, 0.62), 0.09)],
    ),
    "buffalo": dict(
        hip_h=0.66, hip_w=0.24, front_y=-0.55, back_y=0.55, chest=(0.40, 0.45), belly=(0.43, 0.47), rump=(0.37, 0.42), body_z=0.95,
        upper=(0.13, 0.085), lower=(0.075, 0.06), neck=((0, -0.69, 1.05), (0, -0.95, 1.13)), neck_r=(0.24, 0.17),
        head=(0, -1.06, 1.12), head_r=(0.21, 0.24, 0.20), snout=((0, -1.16, 1.07), (0, -1.33, 0.97)), snout_r=(0.16, 0.14),
        ear=(0.27, -1.02, 1.14), ear_size=(0.16, 0.05, 0.075), ear_turn=8, hump=0.0, udder=False,
        horns=([(0.12, 0.02, 0.12), (0.32, 0.10, 0.16), (0.44, 0.22, 0.28)], (0.07, 0.045, 0.012), "3B3632"),
        tail=((0, 0.90, 1.10), (0, 1.02, 0.76), (0, 1.01, 0.40)), tail_r=(0.035, 0.022), tuft=0.07,
        eye=(0.12, -1.21, 1.16), eye_r=0.045, stride=0.40, period=1.6, rest="lie", paw=False,
        coats={"black": ["2E2B2A", "3F3B39"], "dark-grey": ["4C4947", "3A3735"]},
        muzzle="5A5552", hoof="1F1C1B", ears_in_patch=False,
        patches=[],
    ),
}


def bones(a):
    """name, parent, head, tail. The same names for every animal."""
    h = a["hip_h"]
    hx, hy, hz = a["head"]
    sx, sy, sz = a["snout"][1]
    out = [("root", None, V((0, 0, 0)), V((0, 0, 0.1))), ("body", "root", V((0, a["back_y"], a["body_z"])), V((0, a["front_y"], a["body_z"]))),
           ("neck", "body", V(a["neck"][0]), V(a["neck"][1])), ("head", "neck", V(a["neck"][1]), V(a["snout"][1])),
           ("jaw", "head", V((0, hy, hz - a["head_r"][2] * 0.4)), V((0, sy, sz - a["snout_r"][1] * 0.6)))]
    ex, ey, ez = eye_at(a)
    ax, ay, az = a["ear"]
    for side, s in (("L", 1), ("R", -1)):
        out += [(f"ear.{side}", "head", V((s * ax * 0.7, ay, az)), V((s * ax * 1.25, ay, az))),
                (f"eye.{side}", "head", V((s * ex, ey, ez)), V((s * ex, ey - a["eye_r"], ez)))]
    t = [V(p) for p in a["tail"]]
    mid1, mid2 = t[0].lerp(t[1], 0.5), t[1].lerp(t[2], 0.5)
    out += [("tail.1", "body", t[0], mid1), ("tail.2", "tail.1", mid1, mid2), ("tail.3", "tail.2", mid2, t[2])]
    for end, y, bend in (("front", a["front_y"], 1), ("back", a["back_y"], -1)):
        for side, s in (("L", 1), ("R", -1)):
            x = s * a["hip_w"]
            hip = V((x, y, h))
            # front knees sit a little forward, back hocks a little back: that fixes which way each leg folds
            knee = V((x, y - 0.03 * h if bend > 0 else y + 0.12 * h, h * 0.50))
            ankle = V((x, y, h * 0.075))
            toe = V((x, y - h * 0.09, 0.0))
            out += [(f"{end}_upper.{side}", "body", hip, knee), (f"{end}_lower.{side}", f"{end}_upper.{side}", knee, ankle),
                    (f"{end}_foot.{side}", f"{end}_lower.{side}", ankle, toe)]
    return out


def eye_at(a):
    """The eye's centre, sunk into the head by more than half its radius."""
    e, c = V(a["eye"]), V(a["head"])
    return tuple(e + (c - e).normalized() * a["eye_r"] * 0.6)


def skeleton(list_):
    data = bpy.data.armatures.new("animal")
    rig = bpy.data.objects.new("animal", data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for name, parent, head, tail in list_:
        b = data.edit_bones.new(name)
        b.head, b.tail, b.roll = head, tail, 0
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def wear(o, rig):
    o.parent = rig
    o.modifiers.new("bones", "ARMATURE").object = rig


def rigid(o, rig, bone):
    o.vertex_groups.new(name=bone).add(range(len(o.data.vertices)), 1.0, "REPLACE")
    wear(o, rig)


def skin_weights(o, rig, list_):
    """The one soft skin follows the body, neck, head and legs, fading where they meet."""
    segs = [(n, h, t) for n, _, h, t in list_ if n in ("body", "neck", "head") or "_upper" in n or "_lower" in n]
    groups = {n: o.vertex_groups.new(name=n) for n, _, _ in segs}
    hip_h = max(h.z for n, h, _ in segs if "upper" in n)
    for v in o.data.vertices:
        w = {}
        for n, a, b in segs:
            fade = 1.0
            if "." in n:
                if (n.endswith(".L") and v.co.x < 0) or (n.endswith(".R") and v.co.x > 0):
                    continue
                # a leg moves only the skin round itself, fading out above the hip and before and behind the leg: a
                # hard edge here creased the skin as the leg swung
                fz = (hip_h * 1.3 - v.co.z) / (hip_h * 0.2)
                fy = (hip_h * 0.52 - abs(v.co.y - a.y)) / (hip_h * 0.2)
                k = max(0.0, min(1.0, fz, fy))
                fade = k * k * (3 - 2 * k)
                if fade <= 0:
                    continue
            u = max(0.0, min(1.0, (v.co - a).dot(b - a) / (b - a).length_squared))
            w[n] = fade / max((v.co - a.lerp(b, u)).length, 0.01) ** 6
        # the flank and belly stay with the body: a leg takes over only going down from the hip
        limb = sum(x for n, x in w.items() if "." in n)
        if limb:
            u = max(0.0, min(1.0, (hip_h * 1.02 - v.co.z) / (hip_h * 0.42)))
            share = min(limb / sum(w.values()), u * u * (3 - 2 * u))
            rest = sum(w.values()) - limb
            w = {n: x / limb * share if "." in n else x / rest * (1 - share) for n, x in w.items()}
        total = sum(w.values())
        for n, x in sorted(w.items(), key=lambda i: -i[1])[:3]:
            if x / total > 0.02:
                groups[n].add([v.index], x / total, "REPLACE")
    wear(o, rig)


def patch_field(a):
    """Below 0 inside a patch: a smooth wobbly line round each one."""
    def f(c):
        return min((c - V(p)).length - r * (1 + 0.09 * math.sin(c.x * 11 + c.z * 9) + 0.05 * math.sin(c.y * 13)) for p, r in a["patches"])
    return f


def cut_patches(o, a):
    """Cuts the skin exactly along the patch line, so its edge is smooth close up, then gives the patch its material."""
    f = patch_field(a)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    value = {v: f(v.co) for v in bm.verts}
    made = set()
    for e in [e for e in bm.edges if (value[e.verts[0]] < 0) != (value[e.verts[1]] < 0)]:
        a0, a1 = e.verts
        fa, fb = value[a0], value[a1]
        _, v = bmesh.utils.edge_split(e, a0, fa / (fa - fb))
        value[v] = 0.0
        made.add(v)
    for face in list(bm.faces):
        on = [v for v in face.verts if v in made]
        if len(on) == 2 and not any(e for e in face.edges if set(e.verts) == set(on)):
            bmesh.ops.connect_verts(bm, verts=on)
    for face in bm.faces:
        face.material_index = 1 if f(face.calc_center_median()) < 0 else 0
        face.smooth = True
    bm.to_mesh(o.data)
    bm.free()


def part(name, bm, material, rig, bone, smooth=True):
    o = finish(name, bm, material, smooth)
    rigid(o, rig, bone)
    return o


def ball(name, at, size, material, rig, bone, turn=None, sub=3):
    bm = bmesh.new()
    add_ball(bm, at, size, turn, sub)
    return part(name, bm, material, rig, bone)


def tube(name, points, radii, material, rig, bone):
    bm = bmesh.new()
    add_capsule(bm, points, list(radii))
    return part(name, bm, material, rig, bone)


def make(name):
    a = ANIMALS[name]
    list_ = bones(a)
    rig = skeleton(list_)
    first = next(iter(a["coats"].values()))
    coat, patch = mat("coat", first[0], 0.75), mat("patch", first[1], 0.75)
    hoof, muzzle = mat("hoof", a["hoof"], 0.6), mat("muzzle", a["muzzle"], 0.6)
    dark, white = mat("pupil", "1B1512", 0.2), mat("eye", "FFFFFF", 0.3)

    # one soft skin: a smooth barrel of a body (no joined balls), neck, head and legs, melted together
    bm = bmesh.new()
    z, fy, by = a["body_z"], a["front_y"], a["back_y"]
    ch, be, ru = a["chest"], a["belly"], a["rump"]
    add_loft(bm, [(0, fy - ch[0] * 0.55, z + 0.02 * ch[1]), (0, fy + 0.04, z), (0, (fy + by) / 2, z - be[1] * 0.08), (0, by + 0.02, z + ru[1] * 0.05), (0, by + ru[0] * 0.75, z + ru[1] * 0.1)],
             [(ch[0] * 0.55, ch[1] * 0.6), (ch[0], ch[1]), (be[0], be[1]), (ru[0], ru[1]), (ru[0] * 0.5, ru[1] * 0.55)], 32, (1, 0, 0))
    if a["hump"]:
        add_ball(bm, (0, fy + 0.07, z + ch[1] * 0.92), (a["hump"] * 0.8, a["hump"], a["hump"] * 0.8), None, 3)
    add_capsule(bm, list(a["neck"]), list(a["neck_r"]))
    add_ball(bm, a["head"], a["head_r"], None, 4)
    for n, _, head, tail in list_:
        if "upper" in n:
            add_capsule(bm, [head + V((0, 0, a["hip_h"] * 0.12)), tail], list(a["upper"]))
        if "lower" in n:
            add_capsule(bm, [head, tail], list(a["lower"]))
    body = melt(finish("body", bm, coat), a["lower"][1] * 0.30, 8, 14000)
    body.data.materials.append(patch)
    if a["patches"]:
        cut_patches(body, a)
    skin_weights(body, rig, list_)

    tube("snout", list(a["snout"]), a["snout_r"], muzzle, rig, "head")
    tip = V(a["snout"][1])
    along = (tip - V(a["snout"][0])).normalized()
    r = a["snout_r"][1]
    if a["paw"]:
        ball("nose", tip + along * r * 0.8 + V((0, 0, r * 0.35)), (r * 0.62, r * 0.55, r * 0.5), dark, rig, "head")
    else:
        for s in (1, -1):
            ball("nostril", tip + along * r * 0.88 + V((s * r * 0.45, 0, r * 0.05)), r * 0.17, dark, rig, "head")
    ex, ey, ez = eye_at(a)
    er = a["eye_r"]
    for side, s in (("L", 1), ("R", -1)):
        ball("eye", (s * ex, ey, ez), er, white, rig, f"eye.{side}")
        look = V((s * 0.35, -1, 0)).normalized()
        ball("pupil", V((s * ex, ey, ez)) + look * er * 0.72, er * 0.52, dark, rig, f"eye.{side}")
        ball("glint", V((s * ex, ey, ez)) + look * er * 1.17 + V((s * er * 0.1, 0, er * 0.2)), er * 0.14, white, rig, f"eye.{side}", sub=2)
        x, y, zz = a["ear"]
        turn = Matrix.Rotation(s * math.radians(a["ear_turn"]), 3, "Y")
        ball("ear", (s * x, y, zz), a["ear_size"], patch if a["ears_in_patch"] else coat, rig, f"ear.{side}", turn)
    if a["horns"]:  # points from the head's middle (x out to each side, y back, z up), radii, colour
        points, radii, colour = a["horns"]
        horn = mat("horn", colour, 0.5)
        hx, hy, hz = a["head"]
        for s in (1, -1):
            tube("horn", [(s * x, hy + y, hz + z) for x, y, z in points], radii, horn, rig, "head")
    if a.get("beard"):
        points, radii = a["beard"]
        tube("beard", points, radii, patch, rig, "head")
    if a["udder"]:
        pink = mat("udder", "EFB0A8", 0.7)
        ball("udder", (0, by - 0.20, z - be[1] * 0.97), (0.15, 0.17, 0.11), pink, rig, "body")
        for sx in (-0.065, 0.065):
            for sy in (-0.06, 0.06):
                tube("teat", [(sx, by - 0.20 + sy, z - be[1] - 0.07), (sx, by - 0.20 + sy, z - be[1] - 0.14)], (0.024, 0.018), pink, rig, "body")
    # the tail in three pieces, one for each tail bone, with a ball at each joint so it bends without a gap
    tails = [(n, h, t) for n, _, h, t in list_ if n.startswith("tail")]
    r0, r1 = a["tail_r"]
    for i, (n, h, t) in enumerate(tails):
        ra, rb = r0 + (r1 - r0) * i / 3, r0 + (r1 - r0) * (i + 1) / 3
        tube("tail", [h, t], (ra, rb), coat, rig, n)
        if i:
            ball("tail", h, ra, coat, rig, n, sub=2)
    end = V(a["tail"][-1])
    if a["tuft"]:
        ball("tuft", end, (a["tuft"] * 0.7, a["tuft"] * 0.7, a["tuft"] * 1.5), patch, rig, "tail.3")
    else:
        ball("tailtip", end, r1 * 1.05, patch, rig, "tail.3")  # a rounded end as wide as the tail, never a knob
    for n, _, ankle, toe in list_:
        if "_foot" in n:
            fr = a["lower"][1]
            h = a["hip_h"] * 0.075
            if a["paw"]:
                ball("paw", (ankle.x, ankle.y - fr * 0.55, fr * 0.85), (fr * 1.35, fr * 1.9, fr * 0.9), hoof, rig, n)
            else:
                tube("hoof", [(ankle.x, ankle.y, h * 1.25), (ankle.x, ankle.y - 0.012, fr * 0.55)], (fr * 1.12, fr * 1.28), hoof, rig, n)
    bake(rig, a, list_)
    bpy.context.view_layer.update()
    at = [o.matrix_world @ v.co for o in bpy.data.objects if o.type == "MESH" for v in o.data.vertices]
    size = [round(max(p[i] for p in at) - min(p[i] for p in at), 2) for i in range(3)]
    walk = measure(a, list_)
    running = measure(a, list_, run, RUN_DUTY)
    INFO[name] = {"file": f"animal-{name}.glb", "size": size, "coats": a["coats"], "stride": {"walk": round(walk, 4), "run": round(running, 4)},
                  # natural speeds; the switch to running is halfway between (geometric mean), so neither looks too slow or fast
                  "pace": {"walk": round(walk / a["period"], 2), "run": round(running / (a["period"] * RUN_PERIOD), 2)},
                  "runFrom": round(math.sqrt(walk / a["period"] * running / (a["period"] * RUN_PERIOD)), 3), "rest": a["rest"], "headSize": round(max(a["head_r"]) * 1.4, 3)}
    save(f"animal-{name}", animated=True)


INFO = {}  # what the catalogue says about each animal made in this run
MAKERS = {f"animal-{n}": (lambda n=n: make(n)) for n in ANIMALS}
LISTS = {"animalMoves": list(MOVES), "animalMoods": list(MOODS)}
