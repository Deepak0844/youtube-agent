"""The helpers. They have the hero's bones (person.py), so every movement of his works for them."""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from common import add_ball, add_capsule, add_loft, bake_modifiers, finish, front, mat, melt, save, tree_of
from person import DROP, HEAD, _wear, hair_short, hands, head_and_face, helmet, lower, rigid, shoes, skeleton, soft, top, trousers, buttons, vest

V = Vector
BACK = ["hips", "spine", "chest"]


def step(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


# ---------------- clothes ----------------
def skirt(rig, name, colour, hem, flare, folds=0.008, waist=0.955, border=None, rough=0.8, deep=0.055):
    """A skirt, sari or lungi from the waist down to `hem`; its lower part follows both legs."""
    def shell(bm, z0, z1, rings, out):
        pts, radii = [], []
        for i in range(rings + 1):
            z = z0 + (z1 - z0) * i / rings
            k = (waist - z) / (waist - hem)
            hips = 0.016 * math.sin(math.pi * min(1.0, (waist - z) / 0.30)) if z > waist - 0.30 else 0.0
            pts.append((0, 0.004, z))
            radii.append((0.160 + hips + flare * k ** 0.9 + out, 0.118 + hips + flare * 0.82 * k ** 0.9 + out))
        for v in add_loft(bm, pts, radii, 56):
            k = max(0.0, (waist - v.co.z) / (waist - hem))
            a = math.atan2(v.co.y, v.co.x)
            r = 1 + folds * k ** 0.6 * (math.sin(a * 9 + 0.6) + 0.5 * math.sin(a * 14)) / 0.16
            v.co.x *= r
            v.co.y *= r
    for m, z0, z1, rings, out, tail in ((mat(name.split("_", 2)[2], colour, rough), waist, hem, 22, 0.0, ""), *([(mat("border", border, 0.5), hem + deep, hem - 0.002, 3, 0.0035, "_border")] if border else [])):
        bm = bmesh.new()
        shell(bm, z0, z1, rings, out)
        o = finish(name + tail, bm, m)
        g = {n: o.vertex_groups.new(name=n) for n in ("hips", "thigh.L", "thigh.R", "shin.L", "shin.R")}
        for v in o.data.vertices:
            up, left, low = step((v.co.z - 0.70) / 0.16), step(v.co.x / 0.20 + 0.5), step((0.50 - v.co.z) / 0.16)
            for n, w in (("hips", up), ("thigh.L", (1 - up) * left * (1 - low)), ("thigh.R", (1 - up) * (1 - left) * (1 - low)), ("shin.L", (1 - up) * left * low), ("shin.R", (1 - up) * (1 - left) * low)):
                if w > 0.01:
                    g[n].add([v.index], w, "REPLACE")
        _wear(o, rig)


def bare_legs(rig, name, look, sock=None):
    bm = bmesh.new()
    for s in (1, -1):
        add_loft(bm, [(s * 0.080, 0, 0.80), (s * 0.086, 0, 0.62), (s * 0.090, -0.010, 0.44), (s * 0.090, 0.010, 0.30), (s * 0.090, 0.012, 0.16), (s * 0.090, 0.012, 0.06)], [0.066, 0.060, 0.050, 0.050, 0.036, 0.034], 18)
    soft(finish(name, bm, mat("skin", look["skin"], 0.55)), rig, ["hips", "thigh.L", "thigh.R", "shin.L", "shin.R"])
    if sock:
        bm = bmesh.new()
        for s in (1, -1):
            add_loft(bm, [(s * 0.090, 0.012, 0.06), (s * 0.090, 0.012, 0.16), (s * 0.090, 0.010, 0.215), (s * 0.090, 0.010, 0.235)], [0.041, 0.041, 0.047, 0.051], 18)
        soft(finish(f"{name}_sock", bm, mat("sock", sock, 0.8)), rig, ["shin.L", "shin.R"])


def sandals(rig, name, look, colour):
    """Bare feet with a strap over the toes."""
    shoes(rig, f"{name}_skin", look["skin"], "5B3A22")
    for s, side in ((1, "L"), (-1, "R")):
        bm = bmesh.new()
        add_loft(bm, [(s * 0.096 + x, -0.080, z) for x, z in ((-0.062, 0.018), (-0.050, 0.064), (-0.018, 0.092), (0.018, 0.092), (0.050, 0.064), (0.062, 0.018))], [(0.020, 0.006)] * 6, 10, (0, 1, 0), 3)
        rigid(finish(f"{name}_strap_{side}", bm, mat("strap", colour, 0.6)), rig, f"foot.{side}")


def over_shoulder(rig, name, colour, s=1, low=0.72, ends=None, wide=0.056, front_low=1.02, front_in=0.0):
    """A strip of cloth over one shoulder, hanging at the front and the back."""
    x = s * 0.103
    pts = [(x * 0.92, -0.128 + front_in, front_low), (x * 0.96, -0.124, 1.10), (x, -0.098, 1.195), (x, -0.045, 1.256), (x, 0.010, 1.272), (x, 0.062, 1.245), (x, 0.104, 1.18), (x, 0.124, 1.05), (x, 0.130, 0.90), (x, 0.138, low)]
    bm = bmesh.new()
    add_loft(bm, pts, [(wide, 0.008)] * len(pts), 14, (1, 0, 0), 4)
    soft(finish(name, bm, mat(name.split("_", 2)[2], colour, 0.8)), rig, BACK)
    if ends:
        bm = bmesh.new()
        for (a, b) in ((pts[0], pts[1]), (pts[-1], pts[-2]))[1 if front_in else 0:]:
            a, b = V(a), V(b)
            for k in (0.10, 0.45):
                p = a.lerp(b, k)
                add_loft(bm, [p, p + (b - a).normalized() * 0.018], [(wide + 0.002, 0.0105)] * 2, 14, (1, 0, 0), 4)
        soft(finish(f"{name}_ends", bm, mat("border", ends, 0.5)), rig, BACK)


def pallu(rig, name, colour, border):
    """The upper part of a sari: across the chest from the right hip and over the left shoulder."""
    bm = bmesh.new()
    add_loft(bm, [(0, 0, 0.90), (0, 0, 0.97), (0, -0.002, 1.06), (0, 0.002, 1.15), (0, 0.006, 1.212), (0, 0.010, 1.245)], [(0.172, 0.126), (0.168, 0.122), (0.176, 0.124), (0.180, 0.116), (0.142, 0.100), (0.084, 0.080)], 40, square=2.35)
    o = melt(finish(name, bm, mat("sari", colour, 0.7)), 0.0105, 2, 2200)
    skin = tree_of(o)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    base, along = V((0.045, 0, 1.225)), V((-0.215, 0, -0.275))
    for at, out in ((base, (along.z, 0, -along.x)), (V((0, 0, 0.905)), (0, 0, -1))):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=at, plane_no=out, clear_outer=True)
    bm.to_mesh(o.data)
    bm.free()
    th = o.modifiers.new("thick", "SOLIDIFY")
    th.thickness, th.offset = 0.006, 0.0
    bake_modifiers(o)
    for p in o.data.polygons:
        p.use_smooth = True
    soft(o, rig, BACK)
    bm = bmesh.new()
    for y, d in ((-2, 1), (2, -1)):
        line = []
        for i in range(15):
            p = base + along * (i / 14 * 0.96)
            hit, n, _, _ = skin.ray_cast(V((p.x, y, p.z)), V((0, d, 0)))
            if hit:
                line.append(hit + n * 0.003)
        add_loft(bm, line, [(0.017, 0.0045)] * len(line), 8, (-along.z, 0, along.x), 4)
    soft(finish(f"{name}_edge", bm, mat("border", border, 0.5)), rig, BACK)


def apron(rig, name, colour, cloth, string):
    rows, bm = [], bmesh.new()
    last = -0.12
    for i in range(15):
        z = 1.125 - i * 0.04
        wide = 0.070 + 0.070 * step((1.125 - z) / 0.16)
        row = []
        for k in range(13):
            x = wide * (k / 6 - 1)
            hit, n, _, _ = cloth.ray_cast(V((x, -2, z)), V((0, 1, 0)))
            y = hit.y - 0.010 if hit and z > 0.80 else last + 0.22 * x * x / 0.02 * 0.1
            row.append(V((x, y, z)))
        last = row[6].y + (0.004 if z < 0.84 else 0.0)
        rows.append([bm.verts.new(p) for p in row])
    for a, b in zip(rows, rows[1:]):
        for k in range(12):
            bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
    o = finish(name, bm, mat("apron", colour, 0.8))
    th = o.modifiers.new("thick", "SOLIDIFY")
    th.thickness, th.offset = 0.010, 0.0
    bake_modifiers(o)
    for p in o.data.polygons:
        p.use_smooth = True
    soft(o, rig, BACK)
    bm = bmesh.new()
    for s in (1, -1):  # strings to the neck and round the waist
        add_capsule(bm, [(s * 0.066, -0.142, 1.12), (s * 0.074, -0.108, 1.185), (s * 0.072, -0.050, 1.255), (s * 0.060, 0.030, 1.275), (0, 0.088, 1.272)], [0.007] * 5, 8)
        ring = []
        for i in range(9):
            a = math.radians(-42 + 132 * i / 8)
            d = V((s * math.cos(a), math.sin(a), 0))
            hit, n, _, _ = cloth.ray_cast(V((0, 0, 0.945)) + d, -d)
            if hit:
                ring.append(hit + d * 0.005)
        add_capsule(bm, ring, [0.007] * len(ring), 8)
    soft(finish(f"{name}_string", bm, mat("string", string, 0.8)), rig, BACK)


# ---------------- heads ----------------
def cap(colour, name, line, thick=0.026, size=(0.181, 0.176, 0.190), below=9.0):
    """Hair lying on the skull wherever z is above line(x, y), and under `below`, as a new mesh to add to."""
    bm = bmesh.new()
    add_ball(bm, HEAD + V((0, 0.010, 0.008)), size, None, 5)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not line(abs(v.co.x), v.co.y) <= v.co.z <= below], context="VERTS")
    o = finish(name, bm, mat("hair", colour, 0.55))
    th = o.modifiers.new("thick", "SOLIDIFY")
    th.thickness, th.offset = thick, 0.0
    bake_modifiers(o)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    old = o.data
    bpy.data.objects.remove(o)
    bpy.data.meshes.remove(old)
    return bm


def womans_line(x, y):
    """A round hairline, down in front of the ears and to the neck behind."""
    return 1.632 - 4.2 * x * x if y < -0.045 else 1.50 - (y + 0.045) * 1.1 if y < 0.04 else 1.405


def parted(name, colour):
    """Hair combed to both sides from a middle parting."""
    bm = cap(colour, name, womans_line)
    for s in (1, -1):
        for i in range(6):
            y = -0.130 + 0.052 * i
            hi = 1.690 - 0.9 * (y - 0.01) ** 2
            add_capsule(bm, [(s * 0.012, y, hi), (s * 0.070, y - 0.004, hi - 0.018), (s * 0.130, y + 0.010, hi - 0.070), (s * 0.166, y + 0.030, 1.545)], [0.014, 0.026, 0.026, 0.016], 12, (0, 1, 0))
    return bm


def grown(name, bm, colour, rig, faces=2200, voxel=0.0075):
    rigid(melt(finish(name, bm, mat("hair", colour, 0.55)), voxel, 4, faces), rig, "head")


def moustache(rig, face, colour, wide=0.062, thick=0.0125, droop=0.012):
    bm = bmesh.new()
    for s in (1, -1):
        add_capsule(bm, [front(face, s * wide * k, 1.4335 - droop * k * k + 0.004 * math.sin(math.pi * k), 0.007) for k in (0.04, 0.3, 0.6, 0.85, 1.0)], [thick * r for r in (0.75, 1.0, 0.85, 0.55, 0.25)], 10, (0, 0, 1))
    rigid(finish("body_moustache", bm, mat("moustache", colour, 0.7)), rig, "head")


def glasses(rig, colour):
    bm = bmesh.new()
    for s in (1, -1):
        c = V((s * 0.066, -0.180, 1.513))
        add_loft(bm, [c + V((0.059 * math.cos(a), 0.10 * abs(0.059 * math.cos(a) * s + 0.0) * (1 if math.cos(a) * s > 0 else 0), 0.057 * math.sin(a))) for a in (math.tau * i / 32 for i in range(33))], [0.0048] * 33, 8, (0, 1, 0))
        add_capsule(bm, [(s * 0.124, -0.176, 1.520), (s * 0.160, -0.110, 1.522), (s * 0.178, -0.010, 1.515)], [0.0048] * 3, 8)
    add_capsule(bm, [(-0.010, -0.180, 1.516), (0, -0.184, 1.520), (0.010, -0.180, 1.516)], [0.0048] * 3, 8)
    rigid(finish("body_glasses", bm, mat("glasses", colour, 0.35)), rig, "head")


def dot(rig, name, at, size, m):
    bm = bmesh.new()
    add_ball(bm, at, size, None, 3)
    rigid(finish(name, bm, m), rig, "head")


def lashes(rig):
    bm = bmesh.new()
    for s in (1, -1):
        add_capsule(bm, [(s * 0.060, -0.164, 1.576), (s * 0.086, -0.158, 1.568), (s * 0.106, -0.144, 1.550), (s * 0.124, -0.134, 1.553)], [0.0040, 0.0052, 0.0052, 0.0024], 8)
    rigid(finish("body_lashes", bm, mat("ink", "17100D", 0.35)), rig, "head")


def big_head(rig, k):
    """A child's head: larger on the same neck. Bones and everything on them grow alike."""
    at = V((0, 0, 1.262)) + DROP * 0.6
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for n in ("head", "eye.L", "eye.R"):
        b = rig.data.edit_bones[n]
        keep = b.roll
        b.head, b.tail = at + (b.head - at) * (k if n != "head" else 1), at + (b.tail - at) * k
        b.roll = keep
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in rig.children:
        mine = {g.index for g in o.vertex_groups if g.name == "head" or g.name.startswith("eye")}
        for v in o.data.vertices if mine else ():
            w = sum(g.weight for g in v.groups if g.group in mine)
            v.co = v.co.lerp(at + (v.co - at) * k, w)


# ---------------- who they are ----------------
def grandmother():
    look = {"skin": "B87C50", "skin_dark": "94603C", "hair": "B9B6B4", "lips": "8A4038", "brow": 0.0070}
    rig = skeleton()
    face = head_and_face(rig, look)
    hands(rig, look)
    bm = parted("outfit_everyday_hair", look["hair"])
    for at, r in (((0, 0.205, 1.520), 0.068), ((0.030, 0.222, 1.535), 0.045), ((-0.032, 0.220, 1.505), 0.045)):
        add_ball(bm, at, r, None, 3)
    grown("outfit_everyday_hair", bm, look["hair"], rig)
    glasses(rig, "3A2A22")
    dot(rig, "body_bindi", front(face, 0, 1.590, 0.002), (0.0085, 0.003, 0.0085), mat("bindi", "C3201F", 0.4))
    for s in (1, -1):
        dot(rig, f"body_earring_{s}", (s * 0.190, -0.004, 1.442), 0.011, mat("gold", "E9B23A", 0.3, 0.6))
    bm = bmesh.new()
    for s in (1, -1):  # smile lines
        add_capsule(bm, [front(face, s * x, z, 0.0005) for x, z in ((0.052, 1.452), (0.066, 1.432), (0.072, 1.408))], [0.0016, 0.0030, 0.0016], 8)
    rigid(finish("body_lines", bm, mat("ear", look["skin_dark"], 0.7)), rig, "head")
    top(rig, "outfit_everyday_blouse", "2F8F6B", 0.40)
    skirt(rig, "outfit_everyday_sari", "8A3FA0", 0.045, 0.034, 0.007, border="EDB63C")
    pallu(rig, "outfit_everyday_pallu", "8A3FA0", "EDB63C")
    over_shoulder(rig, "outfit_everyday_sari2", "8A3FA0", 1, 0.60, "EDB63C", 0.066, 1.03, 0.045)
    sandals(rig, "outfit_everyday_feet", look, "6B3F22")
    save("person-grandmother")


def worker():
    look = {"skin": "8F5732", "skin_dark": "6F4024", "hair": "16100E", "lips": "6A2E22", "brow": 0.0115}
    rig = skeleton()
    face = head_and_face(rig, look)
    hands(rig, look)
    hair_short(rig, "outfit_everyday_hair", look["hair"], flat=True)
    helmet(rig, "outfit_everyday_helmet", "F4F6F8")
    moustache(rig, face, look["hair"], 0.058, 0.0135)
    top(rig, "outfit_everyday_shirt", "34507E", 0.95)
    vest(rig, "outfit_everyday_vest", "C7E52B", "F7F9F2")
    trousers(rig, "outfit_everyday_trousers", "8B7A5A", tucked=True)
    shoes(rig, "outfit_everyday_boots", "4A3425", "1F1916", boot=True)
    save("person-worker")


def shopkeeper():
    look = {"skin": "C08A5C", "skin_dark": "9C6A44", "hair": "2C2522", "lips": "84402F", "brow": 0.0115}
    rig = skeleton()
    face = head_and_face(rig, look)
    hands(rig, look)
    # bald on top: hair round the sides and the back only
    bm = cap(look["hair"], "outfit_everyday_hair", lambda x, y: 9.0 if y < -0.040 else 1.500 - (y + 0.040) * 1.1 if y < 0.03 else 1.415, 0.034, (0.183, 0.178, 0.192), 1.590)
    grown("outfit_everyday_hair", bm, look["hair"], rig, 1500)
    moustache(rig, face, look["hair"], 0.072, 0.0165, 0.004)
    glasses(rig, "20242B")
    cloth = top(rig, "outfit_everyday_shirt", "F2E7CF", 0.46, fat=0.014, collar="E5D6B6", belly=(0.172, 0.135, 0.165))
    buttons(rig, "outfit_everyday_shirt", cloth, "8C6D46", (1.155,))
    apron(rig, "outfit_everyday_apron", "2F8F57", cloth, "F4F1E6")
    trousers(rig, "outfit_everyday_trousers", "5B4636")
    shoes(rig, "outfit_everyday_shoes", "2B2320", "14100E")
    save("person-shopkeeper")


def child():
    look = {"skin": "B87648", "skin_dark": "965834", "hair": "1C1311", "lips": "9A4A40", "brow": 0.0070}
    rig = skeleton()
    head_and_face(rig, look)
    hands(rig, look)
    lashes(rig)
    bm = parted("outfit_everyday_hair", look["hair"])
    for s in (1, -1):  # two plaits
        for i in range(6):
            add_ball(bm, (s * (0.182 + 0.012 * min(i, 2) - 0.004 * i), 0.055 - 0.004 * i, 1.450 - 0.036 * i), (0.030 - 0.0022 * i, 0.028 - 0.002 * i, 0.027), Matrix.Rotation(s * (0.5 if i % 2 else -0.5), 3, "Y"), 3)
        add_capsule(bm, [(s * 0.160, 0.050, 1.500), (s * 0.184, 0.055, 1.455)], [0.030, 0.026], 12)
    grown("outfit_everyday_hair", bm, look["hair"], rig, 3000, 0.0062)
    bm = bmesh.new()
    for s in (1, -1):
        c = V((s * 0.188, 0.036, 1.262))
        add_ball(bm, c, 0.015, None, 2)
        for k in (1, -1):
            add_ball(bm, c + V((s * 0.006, -0.010 + k * 0.034, 0.012)), (0.011, 0.030, 0.021), Matrix.Rotation(k * 0.5, 3, "X"), 3)
        add_capsule(bm, [c, c + V((0, 0, -0.052))], [0.015, 0.010], 10)
    rigid(finish("outfit_everyday_ribbon", bm, mat("ribbon", "E6392E", 0.5)), rig, "head")
    top(rig, "outfit_everyday_top", "FFC02E", 0.30, collar="FFF6E2")
    skirt(rig, "outfit_everyday_frock", "FFC02E", 0.455, 0.095, 0.012, border="FF7A2E", deep=0.045)
    bare_legs(rig, "outfit_everyday_legs", look, "FFFFFF")
    shoes(rig, "outfit_everyday_shoes", "D3355E", "F7EDE2")
    big_head(rig, 1.24)
    save("person-child")


def farmer():
    look = {"skin": "86502E", "skin_dark": "683B20", "hair": "D8D4CF", "lips": "6A2E22", "brow": 0.0125}
    rig = skeleton()
    face = head_and_face(rig, look)
    hands(rig, look)
    hair_short(rig, "outfit_everyday_hair", "8E8A86", flat=True)
    moustache(rig, face, look["hair"], 0.080, 0.0150, 0.016)
    bm = bmesh.new()  # a wound turban, each turn a little higher and tilted the other way
    for i, (r, z, tilt) in enumerate(((0.172, 1.596, 0.05), (0.181, 1.626, -0.07), (0.180, 1.658, 0.08), (0.164, 1.690, -0.09), (0.132, 1.716, 0.08))):
        ring = [(r * 1.02 * math.cos(a), 0.010 + r * math.sin(a), z + 0.016 + r * math.sin(a) * 0.10 + r * math.cos(a) * tilt) for a in (math.tau * k / 28 for k in range(29))]
        add_loft(bm, ring, [(0.030, 0.030)] * 29, 12)
    add_loft(bm, [(0, 0.010, 1.600), (0, 0.012, 1.66), (0, 0.012, 1.715)], [0.176, 0.178, 0.130], 32)
    add_ball(bm, (0, 0.012, 1.708), (0.142, 0.142, 0.060), None, 4)
    add_capsule(bm, [(-0.110, 0.150, 1.640), (-0.135, 0.196, 1.560), (-0.130, 0.192, 1.440), (-0.125, 0.180, 1.36)], [0.030, 0.030, 0.026, 0.018], 12)
    rigid(melt(finish("outfit_everyday_turban", bm, mat("turban", "F26A21", 0.85)), 0.0068, 1, 3600), rig, "head")
    cloth = top(rig, "outfit_everyday_shirt", "F6F0E0", 0.50, collar=None)
    buttons(rig, "outfit_everyday_shirt", cloth, "B7A27C", (1.17, 1.11, 1.05))
    skirt(rig, "outfit_everyday_lungi", "3F8FB5", 0.40, 0.012, 0.006, waist=0.90, border="F4EDDC", deep=0.03)
    over_shoulder(rig, "outfit_everyday_towel", "D8403A", -1, 0.92, "F6F0E0", 0.050, 0.98)
    bare_legs(rig, "outfit_everyday_legs", look)
    sandals(rig, "outfit_everyday_feet", look, "4A2E1C")
    save("person-farmer")


PEOPLE = {"grandmother": grandmother, "worker": worker, "shopkeeper": shopkeeper, "child": child, "farmer": farmer}
SCALE = {"grandmother": 0.93, "shopkeeper": 0.98, "child": 0.68}
