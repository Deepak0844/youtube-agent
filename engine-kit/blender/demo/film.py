"""How a microwave heats food: 30 s, 1080x1920. The kit's demo film: learn the technique from it, never its story.

The film contract: DUR, EV and TEXTS at module level; build(kit) makes the scene once; update(t, kit) sets the whole
scene for the moment t, the same whatever was drawn before."""
import math
import random

import bmesh
import bpy
from mathutils import Vector

DUR = 30.0
EV = [{"t": 5.0, "type": "whoosh"}, {"t": 5.5, "type": "hum"}, {"t": 7.4, "type": "pop"}, {"t": 10.0, "type": "whoosh"},
      {"t": 15.0, "type": "pop"}, {"t": 18.0, "type": "pop"}, {"t": 21.0, "type": "whoosh"}, {"t": 26.0, "type": "ding"}]


def _text(i, text, t0, t1, style="caption"):
    return {"id": i, "text": text, "style": style, "t0": round(t0, 3), "t1": round(t1, 3)}


# Every word on screen, with when it shows. Each stays long enough to read.
TEXTS = [
    _text("q", "How does a microwave\nheat your food?", 0.0, 5.0),
    _text("magnetron-makes", "A magnetron\nmakes microwaves", 5.0, 10.0),
    _text("walls", "Metal walls bounce\nthe waves around", 10.0, 15.0),
    _text("twist", "Water molecules\ntwist", 15.0, 18.0),
    _text("heat", "Motion becomes\nheat", 18.0, 21.0),
    _text("shallow", "Only a few\ncm deep", 21.0, 23.5),
    _text("creeps", "Heat creeps\ninward", 23.5, 26.0),
    _text("turn", "Turning helps even\nout hot spots", 26.0, 30.0),
    _text("magnetron", "Magnetron", 5.7, 10.0, "label"),
    _text("waveguide", "Waveguide", 6.3, 10.0, "label"),
    _text("field", "Changing electric field", 15.7, 21.0, "label"),
    _text("outside", "Outside first", 21.0, 23.5, "label"),
    _text("middle", "Middle last", 23.6, 26.0, "label"),
]


def clamp(x):
    return max(0.0, min(1.0, x))


def ease(x):
    x = clamp(x)
    return x * x * (3 - 2 * x)


def visible(objects, on):
    for o in objects:
        o.hide_render = not on


def bsdf(m):
    return next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")


START = (1.75, .5, 1.9)
N = 90
STATE = {}

def path_point(path, s):
    segs = [(Vector(b) - Vector(a)).length for a, b in zip(path, path[1:])]
    d = s * sum(segs)
    for (a, b), L in zip(zip(path, path[1:]), segs):
        if d <= L:
            return Vector(a).lerp(Vector(b), d / L), (Vector(b) - Vector(a)).normalized()
        d -= L
    return Vector(path[-1]), (Vector(path[-1]) - Vector(path[-2])).normalized()

def wave_pts(path, head, phase):
    pts = []
    for i in range(N):
        s = head * i / (N - 1)
        p, d = path_point(path, s)
        side = d.cross(Vector((0, 1, 0)))
        side = side.normalized() if side.length > .1 else Vector((0, 0, 1))
        pts.append(p + side * .11 * math.sin(s * 40.0 - phase) * min(1, i / 6))
    return pts

SHOTS = [  # first step, last step, camera from, to, target from, to
    (1, 150, (-4.4, -16.8, 5.2), (-1.2, -14.8, 3.7), (0, 1, 1.15), (0, 1, 1.2)),
    (151, 300, (-.4, -14.8, 3.8), (2.1, -13.2, 3.5), (.1, 1, 1.2), (.55, 1, 1.25)),
    (301, 450, (1.4, -15.6, 4.2), (-1.5, -15.4, 4.6), (0, 1, 1.2), (-.1, 1.1, 1.2)),
    (451, 630, (40.0 - 1.0, -15.5, 2.1), (40.0 + .8, -13.6, 1.7), (40.0, .6, 1.35), (40.0, .6, 1.35)),
    (631, 780, (-40.0 - 1.4, -13.4, 3.2), (-40.0 + .8, -12.4, 2.6), (-40.0, .4, .85), (-40.0, .4, .85)),
    (781, 900, (1.7, -13.6, 4.4), (-.5, -16.0, 4.6), (-.35, 1.1, 1.05), (0, 1, 1.15)),
]

def build(kit):
    rnd = random.Random(7)
    sc = bpy.context.scene
    lin, mat, flat, link, from_bm = kit.lin, kit.mat, kit.flat, kit.link, kit.from_bm
    box, ball, cyl, tube, set_pts = kit.box, kit.ball, kit.cyl, kit.tube, kit.set_pts

    def wisp(group):
        w = tube("Wisp", [(0, 0, 0)] * 24, .026, steam, group)
        for i, pt in enumerate(w.data.splines[0].points):
            pt.radius = max(.05, math.sin(math.pi * i / 23))     # thin at both ends
        return w
    def draw_wisp(w, x, y, z0, rise, life, k):
        grow_ = math.sin(life * math.pi)
        set_pts(w, [(x + .09 * math.sin(i * .38 + life * 9 + k) * (.4 + i / 23), y,
                     z0 + life * rise + i / 23 * .55 * grow_) for i in range(24)])
        w.hide_render = grow_ < .25
    # ---------------- materials ----------------
    shell = mat("Shell", "D8DEE6", .35, .25)
    inner = mat("Inner", "8E9BAA", .38, .65)
    dark = mat("Dark", "20262E", .45)
    glass = mat("Glass", "2B3A48", .12, 0, .42)
    mesh_dot = mat("Mesh", "0D1116", .6)
    chrome = mat("Chrome", "C9D1DA", .22, 1)
    copper = mat("Copper", "D9843B", .3, .9)
    magnet = mat("Magnet", "3A404A", .5, .3)
    hot = mat("Hot", "FF8A1F", .4, 0, 1, .4)
    screen = mat("Screen", "46F0B0", .4, 0, 1, 1.2)
    counter = mat("Counter", "B98458", .55)
    wall = mat("Wall", "27415E", .9)
    plate = mat("Plate", "DDF3F5", .12, 0, .75)
    bowl = mat("Bowl", "E4572E", .3)
    rice = mat("Rice", "F6E7B8", .7)
    pea = mat("Pea", "5DAE45", .6)
    carrot = mat("Carrot", "F07F22", .6)
    steam = mat("Steam", "FFFFFF", 1, 0, .22, .6)
    wave_m = flat("Wave", "FFD23F")
    wave2_m = flat("Wave2", "FF9F1C")
    ink = flat("Ink", "FFFFFF")
    card = flat("Card", "0B0F16")

    # ================= SET A: the oven, around the origin =================
    oven, door, front_panel, innards = [], [], [], []
    box("Counter", -7, 7, -1.5, 4, -.8, -.45, counter, oven)
    box("Cabinet", -7, 7, -1.2, 3.9, -9, -.8, mat("Cabinet", "1E6F73", .6), oven)
    for i in range(-3, 4):
        box("Drawer", i * 2.3 - 1.05, i * 2.3 + 1.05, -1.28, -1.2, -2.2, -1.05, mat("Drawer", "2A858A", .55), oven, .06)
        box("Pull", i * 2.3 - .42, i * 2.3 + .42, -1.42, -1.28, -1.45, -1.33, chrome, oven, .04)
        box("CabDoor", i * 2.3 - 1.05, i * 2.3 + 1.05, -1.28, -1.2, -8, -2.45, mat("CabDoorM", "2A858A", .55), oven, .06)
    box("Backwall", -9, 9, 4.0, 4.3, -3, 9, wall, oven)
    box("Floor", -2.9, 2.9, 0, 2.7, -.28, -.02, shell, oven)
    box("Top", -2.9, 2.9, 0, 2.7, 2.72, 2.98, shell, oven)
    box("Left", -2.9, -2.62, 0, 2.7, -.02, 2.72, shell, oven)
    box("Right", 2.62, 2.9, 0, 2.7, -.02, 2.72, shell, oven)
    box("BackShell", -2.62, 2.62, 2.5, 2.7, -.02, 2.72, shell, oven)
    box("CavBack", -2.62, 1.12, 2.44, 2.5, -.02, 2.72, inner, oven, 0)
    box("CavLeft", -2.62, -2.56, .02, 2.44, -.02, 2.72, inner, oven, 0)
    box("CavFloor", -2.56, 1.12, .02, 2.44, -.02, .04, inner, oven, 0)
    # wall between cavity and parts bay, with an opening where the waveguide enters
    box("Div_low", 1.12, 1.22, .02, 2.5, -.02, 1.55, inner, oven, 0)
    box("Div_high", 1.12, 1.22, .02, 2.5, 2.2, 2.72, inner, oven, 0)
    box("Div_back", 1.12, 1.22, 1.75, 2.5, 1.55, 2.2, inner, oven, 0)
    for x in (-2.5, 2.5):
        cyl("Foot", (x, .4, -.36), .17, .18, dark, oven)
    # front control panel (removed for the cutaway)
    box("Panel", 1.2, 2.9, -.14, .02, -.28, 2.98, shell, front_panel)
    box("Display", 1.5, 2.62, -.18, -.13, 2.2, 2.62, dark, front_panel)
    for i in range(4):
        box("Digit", 1.68 + i * .22, 1.81 + i * .22, -.2, -.17, 2.31, 2.51, screen, front_panel, .01)
    for r_ in range(4):
        for c_ in range(3):
            box("Key", 1.55 + c_ * .38, 1.83 + c_ * .38, -.19, -.13, 1.62 - r_ * .3, 1.84 - r_ * .3, chrome, front_panel)
    cyl("Knob", (2.06, -.19, .22), .26, .14, dark, front_panel, rot=(math.pi / 2, 0, 0))
    # door
    box("DoorTop", -2.9, 1.2, -.14, .02, 2.42, 2.98, shell, door)
    box("DoorBot", -2.9, 1.2, -.14, .02, -.28, .34, shell, door)
    box("DoorL", -2.9, -2.4, -.14, .02, .34, 2.42, shell, door)
    box("DoorR", .7, 1.2, -.14, .02, .34, 2.42, shell, door)
    box("DoorGlass", -2.4, .7, -.06, -.03, .34, 2.42, glass, door, 0)
    dot_me = None
    for i in range(23):
        for k in range(16):
            x, z = -2.32 + i * .134, .42 + k * .129
            if dot_me is None:
                dot_me = ball("Dot", (x, -.075, z), (.017, .008, .017), mesh_dot, door, 1)
            else:
                d = link(bpy.data.objects.new("Dot", dot_me.data), door); d.location, d.scale = (x, -.075, z), dot_me.scale
    box("Handle", .82, 1.02, -.4, -.24, .35, 2.4, chrome, door, .07)
    for z in (.5, 2.25):
        box("HandlePost", .86, .98, -.28, -.12, z - .06, z + .06, chrome, door)
    # magnetron: magnet blocks, cooling fins, antenna into the waveguide
    MX, MY = 1.92, .62
    box("MagBase", MX - .46, MX + .46, MY - .42, MY + .42, .62, .78, magnet, innards)
    for k in range(8):
        box("Fin", MX - .52, MX + .52, MY - .4, MY + .4, .84 + k * .082, .875 + k * .082, chrome, innards, .008)
    core = cyl("MagCore", (MX, MY, 1.17), .27, .74, copper, innards)
    box("MagCap", MX - .42, MX + .42, MY - .38, MY + .38, 1.5, 1.62, magnet, innards)
    antenna = cyl("Antenna", (MX, MY, 1.78), .12, .32, hot, innards)
    # waveguide: a metal duct from the antenna to the opening, open at the front so we can see in
    box("GuideTop", 1.22, 2.5, .2, 1.75, 2.2, 2.27, inner, innards, .01)
    box("GuideBack", 1.22, 2.5, 1.72, 1.78, 1.58, 2.2, inner, innards, .01)
    box("GuideEnd", 2.43, 2.5, .2, 1.75, 1.58, 2.2, inner, innards, .01)
    box("GuideFloorA", 1.22, MX - .17, .2, 1.75, 1.55, 1.61, inner, innards, 0)
    box("GuideFloorB", MX + .17, 2.5, .2, 1.75, 1.55, 1.61, inner, innards, 0)
    box("Transformer", 1.45, 2.42, .8, 1.9, -.02, .5, dark, innards)
    tube("CableR", [(1.7, .72, .5), (1.52, .5, .58), (1.58, .42, .72)], .035, flat("Red", "D63A3A"), innards)

    # turntable and food
    PC = Vector((-.7, 1.2, .2))
    cyl("Hub", (PC.x, PC.y, .09), .22, .1, dark, oven)
    spin = link(bpy.data.objects.new("Spin", None), oven); spin.location = PC
    def on_spin(o):
        o.parent = spin; o.location = Vector(o.location) - PC
        return o
    on_spin(cyl("TurnPlate", (PC.x, PC.y, .2), 1.05, .08, plate, oven, seg=64))
    on_spin(cyl("Bowl", (PC.x, PC.y, .48), .48, .48, bowl, oven, r2=.76, cap=True))
    on_spin(ball("Mound", (PC.x, PC.y, .72), (.7, .7, .33), rice, oven))
    for k in range(46):
        a, r_ = rnd.uniform(0, math.tau), math.sqrt(rnd.random()) * .56
        z = .72 + .33 * math.sqrt(max(0, 1 - (r_ / .7) ** 2))
        p = (PC.x + r_ * math.cos(a), PC.y + r_ * math.sin(a), z)
        if k % 3:
            on_spin(ball("Pea", p, .07, pea, oven, 2))
        else:
            on_spin(box("Carrot", p[0] - .06, p[0] + .06, p[1] - .06, p[1] + .06, p[2] - .05, p[2] + .07, carrot, oven, .02))
    on_spin(box("Marker", PC.x + .88, PC.x + 1.02, PC.y - .07, PC.y + .07, .24, .28, carrot, oven, .02))
    puffs = []  # filled below, once tube() exists

    puffs.extend(wisp(oven) for _ in range(7))

    # waves: ribbons redrawn every frame along a path
    PATHS = [
        [START, (1.05, .55, 1.9), (-2.52, .6, 1.75), (-1.0, .8, .95)],
        [START, (1.05, .55, 1.9), (-.55, .9, 2.66), (-2.5, 1.1, 1.0)],
    ]
    waves = [tube(f"Wave{i}", [(0, 0, 0)] * N, .034, wave_m if i == 0 else wave2_m) for i in range(2)]
    # ================= SET B: water molecules, far away on +X =================
    mols_objs, mols = [], []
    BX = 40.0
    bgB = flat("BgB", "0E2A47")
    box("BBack", BX - 14, BX + 14, 6.0, 6.2, -14, 18, bgB, mols_objs, 0)
    oxy = mat("Oxygen", "E8433F", .35, 0, 1, .12)
    hyd = mat("Hydrogen", "F2F6FA", .35, 0, 1, .08)
    heatglow = mat("HeatGlow", "FF7A1A", .6, 0, .13, 1.2)
    def molecule(pos, s):
        e = link(bpy.data.objects.new("Mol", None), mols_objs); e.location = pos
        parts = [ball("O", (0, 0, 0), .34 * s, oxy, mols_objs)]
        for sign in (-1, 1):
            a = math.radians(sign * 52.25)
            v = Vector((math.sin(a), 0, math.cos(a))) * .38 * s
            parts.append(ball("H", v, .21 * s, hyd, mols_objs))
        for p in parts:
            p.parent = e
        # jiggle marks: two short arcs beside the molecule, shown as it warms
        marks = []
        for side_ in (-1, 1):
            arc = tube("Jig", [(side_ * .72 * math.cos(math.radians(a_)), 0, .72 * math.sin(math.radians(a_))) for a_ in range(-28, 29, 7)], .032, wave2_m, mols_objs)
            arc.parent = e; marks.append(arc)
        return e, marks
    slots = [(-1.15, 0, 2.9), (.75, .6, 3.35), (-.05, -.5, 1.55), (1.3, .2, 1.35), (-1.35, .8, .45), (.35, .5, -.05),
             (1.35, 1.4, 2.35), (-.7, 1.6, 2.0), (-1.5, 2.2, 3.75), (1.45, 2.4, -.55), (-.35, 2.0, -.8), (.15, 2.3, 4.1)]
    for i, (x, y, z) in enumerate(slots):
        e, marks = molecule(Vector((BX + x, y, z)), 1.0)
        mols.append((e, marks, Vector((BX + x, y, z)), rnd.uniform(-.35, .35), rnd.uniform(0, 6.28)))
    # field arrow below the molecules: flips direction
    arrow = link(bpy.data.objects.new("ArrowRig", None), mols_objs); arrow.location = (BX, -.6, -1.55)
    for o in (box("Shaft", -.8, .55, -.08, .08, -.09, .09, wave_m, mols_objs),
              cyl("Tip", (.82, 0, 0), .28, .55, wave_m, mols_objs, r2=0.0, rot=(0, math.pi / 2, 0))):
        o.parent = arrow

    # ================= SET C: a cut piece of food, far away on -X =================
    cut_objs = []
    CX = -40.0
    bgC = flat("BgC", "132033")
    box("CBack", CX - 14, CX + 14, 5.0, 5.2, -14, 18, bgC, cut_objs, 0)
    box("CTable", CX - 6, CX + 6, -2, 4.9, -.9, -.62, counter, cut_objs)
    cyl("CPlate", (CX, .8, -.54), 2.05, .12, plate, cut_objs, seg=64)
    R = 1.8
    def half_disc(name, r, y, m):
        bm = bmesh.new(); n = 64
        vs = [bm.verts.new((r * math.cos(math.pi * i / n), 0, r * 1.05 * math.sin(math.pi * i / n))) for i in range(n + 1)]
        bm.faces.new(vs)
        o = from_bm(name, bm, m, cut_objs); o.location = (CX, y, -.46)
        return o
    bm = bmesh.new()
    n_u, n_v = 48, 24
    grid = [[bm.verts.new((R * math.sin(j / n_v * math.pi / 2) * math.cos(i / n_u * math.pi),
                           R * math.sin(j / n_v * math.pi / 2) * math.sin(i / n_u * math.pi) * .85,
                           R * 1.05 * math.cos(j / n_v * math.pi / 2))) for i in range(n_u + 1)] for j in range(n_v + 1)]
    for j in range(n_v):
        for i in range(n_u):
            try:
                bm.faces.new((grid[j][i], grid[j + 1][i], grid[j + 1][i + 1], grid[j][i + 1]))
            except ValueError:
                pass
    dome = from_bm("FoodDome", bm, mat("Crumb", "E9C877", .75), cut_objs, smooth=True)
    dome.location = (CX, .2, -.46)
    rings, ring_m = [], []
    for i in range(8):                                      # nested half discs, outer first: their colour shows the heat
        m = flat(f"Ring{i}", "F6E7B8"); ring_m.append(m)
        rings.append(half_disc(f"Ring{i}", R * (1 - i / 8.4), .195 - i * .004, m))
    cwaves = []
    for k, ang in enumerate((18, 58, 90, 122, 162)):
        cwaves.append((tube(f"CW{k}", [(0, 0, 0)] * 40, .034, wave_m, cut_objs), math.radians(ang), k * .7))
    grain = mat("Grain", "FFF6D8", .8, 0, .5)
    for k in range(260):
        a_, rr = rnd.uniform(.03, math.pi - .03), math.sqrt(rnd.random()) * .95
        gx, gz = CX + R * rr * math.cos(a_), -.46 + R * 1.05 * rr * math.sin(a_)
        if gz < -.38:
            continue
        if k % 9 == 0:
            ball("CutPea", (gx, .13, gz), (.085, .04, .085), pea, cut_objs, 2)
        elif k % 11 == 0:
            o_ = box("CutCarrot", gx - .07, gx + .07, .1, .15, gz - .06, gz + .06, carrot, cut_objs, .02); o_.rotation_euler.y = rnd.uniform(0, 1.5)
        else:
            o_ = ball("CutGrain", (gx, .15, gz), (.075, .018, .03), grain, cut_objs, 1); o_.rotation_euler.y = rnd.uniform(0, math.pi)
    csteam = [wisp(cut_objs) for _ in range(7)]
    depth_line = tube("DepthLine", [(CX + R * .68 * math.cos(math.pi * i / 80), .12, -.46 + R * 1.05 * .68 * math.sin(math.pi * i / 80))
                                    for i in range(81)], .018, ink, cut_objs)

    world = bpy.data.worlds.new("W"); sc.world = world
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (*lin("6C86A8"), 1); bg.inputs["Strength"].default_value = .55
    def area(name, loc, energy, size, color=(1, 1, 1), aim=(0, 1, 1)):
        l = bpy.data.lights.new(name, "AREA"); l.energy, l.size, l.color = energy, size, color
        o = link(bpy.data.objects.new(name, l)); o.location = loc
        o.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        return o
    for cx in (0.0, BX, CX):
        area("Key", (cx - 5, -6, 7), 650, 4, (1, .95, .88), (cx, 1, 1))
        area("Fill", (cx + 6, -5, 2.5), 220, 5, (.82, .9, 1), (cx, 1, 1))
        area("Rim", (cx + 2, 3.2, 6), 180, 2, (1, .85, .65), (cx, 1, 1))
    cav_light = area("CavLight", (-.7, 1.0, 2.62), 22, 1.2, (1, .86, .62), (-.7, 1.2, 0))
    mag_light = bpy.data.lights.new("MagGlow", "POINT"); mag_light.color = (1, .5, .15); mag_light.energy = 0
    mlo = link(bpy.data.objects.new("MagGlow", mag_light)); mlo.location = (MX, .05, 1.8)


    for o in door + front_panel:
        o["base"] = list(o.location)

    # the words: captions at the top, labels where they point
    for i in ("q", "magnetron-makes", "walls", "twist", "heat", "shallow", "creeps", "turn"):
        kit.caption(i, y=0.66)
    kit.label("magnetron", 0.38, -0.5, point=(MX, .2, .95))
    kit.label("waveguide", -0.28, 0.42, point=(1.5, .2, 2.23))
    kit.label("field", 0.0, -0.7)
    kit.label("outside", 0.0, -0.52)
    kit.label("middle", 0.0, -0.52)

    STATE.update({k: v for k, v in locals().items() if k not in ("kit", "o")})


def update(t, kit):
    g = STATE
    oven, door, front_panel, innards = g["oven"], g["door"], g["front_panel"], g["innards"]
    spin = g["spin"]
    hot = g["hot"]
    copper = g["copper"]
    mag_light = g["mag_light"]
    waves = g["waves"]
    puffs = g["puffs"]
    PC = g["PC"]
    steam = g["steam"]
    mols = g["mols"]
    mols_objs = g["mols_objs"]
    cut_objs = g["cut_objs"]
    arrow = g["arrow"]
    bgB = g["bgB"]
    ring_m = g["ring_m"]
    csteam = g["csteam"]
    depth_line = g["depth_line"]
    cwaves = g["cwaves"]
    PATHS, CX, R, draw_wisp, lin = g["PATHS"], g["CX"], g["R"], g["draw_wisp"], kit.lin
    # The film was timed in 900 steps of 1/30 s. The step is worked out from t alone, never remembered.
    f = min(900, int(t * 30 + 1e-6) + 1)
    for a, b, p0, p1, t0, t1 in SHOTS:
        if a <= f <= b:
            t = ease((f - a) / (b - a))
            kit.look(Vector(p0).lerp(Vector(p1), t), Vector(t0).lerp(Vector(t1), t))
    set_a = f <= 450 or f >= 781
    visible(oven, set_a); visible(innards, set_a)
    visible(mols_objs, 451 <= f <= 630); visible(cut_objs, 631 <= f <= 780)
    # door and front panel: closed at the start, lifted away for the cutaway, closed parts stay away after
    away = ease((f - 138) / 34)
    for o in door + front_panel:
        o.hide_render = not (set_a and f < 172)
        side = -1 if o in door else 1
        o.location = Vector(o["base"]) + Vector((side * 7.5 * away, -2.0 * away, 0))
    spin.rotation_euler.z = f * .028 if (f < 451 or f > 780) else 0
    # magnetron glow
    on = ease((f - 165) / 25) if f <= 450 else 0
    pulse = .75 + .25 * math.sin(f * .55)
    bsdf(hot).inputs["Emission Strength"].default_value = .25 + 2.6 * on * pulse
    bsdf(copper).inputs["Emission Strength"].default_value = .55 * on * pulse
    mag_light.energy = 28 * on * pulse if set_a else 0
    # waves
    for i, (w, path) in enumerate(zip(waves, PATHS)):
        head = 0.0
        if 225 <= f <= 450:
            head = ease((f - 225) / 75) * .3 if f <= 300 else .3 + clamp((f - 301 - i * 25) / 90) * .7
            if i and f <= 300:
                head = 0
        w.hide_render = head < .02
        if head >= .02:
            kit.set_pts(w, wave_pts(path, head, f * .75 + i * 2))
    # steam
    for k, w in enumerate(puffs):
        if f >= 781:
            draw_wisp(w, PC.x + (k - 3) * .15, PC.y - .2, 1.1, .75, (f * .012 + k * .37) % 1.0, k)
        else:
            w.hide_render = True
    # molecules: all try to follow one field that swings back and forth; a growing jiggle shows warming
    if 451 <= f <= 630:
        t = (f - 451) / 30
        field = math.sin(t * math.tau * .8)
        warm = ease((f - 530) / 70)
        arrow.scale.x = math.copysign(max(.4, abs(field)), field)
        hot_bg = Vector(lin("0E2A47")).lerp(Vector(lin("5A1E16")), warm)
        next(n for n in bgB.node_tree.nodes if n.type == "EMISSION").inputs["Color"].default_value = (*hot_bg, 1)
        for e, marks, base, off, ph in mols:
            lag = math.sin(t * math.tau * .8 - .35 + off * .5)
            e.rotation_euler = (0, lag * 1.35 + off, .25 * math.sin(t * 2 + ph))
            amp = .02 + .13 * warm
            e.location = base + Vector((math.sin(f * .9 + ph) * amp, 0, math.cos(f * 1.13 + ph * 2) * amp))
            for m_ in marks:
                m_.hide_render = warm < .12 or (f + int(ph * 3)) % 8 > 5
    # cut food: outer rings heat first, then the heat moves inward
    if 631 <= f <= 780:
        for k, w in enumerate(csteam):
            if f >= 690:
                draw_wisp(w, CX + (k - 3) * .36, .4, 1.4, .8, (f * .012 + k * .37) % 1.0, k)
            else:
                w.hide_render = True
        cold, warm_c, hot_c = Vector(lin("F6E7B8")), Vector(lin("FFA02E")), Vector(lin("F0491F"))
        for i, m in enumerate(ring_m):
            start = (645 + i * 8) if i < 3 else (706 + (i - 3) * 13)
            h = ease((f - start) / 28)
            c = cold.lerp(warm_c, min(1, h * 2)) if h < .5 else warm_c.lerp(hot_c, (h - .5) * 2 * (1 if i < 3 else .35))
            next(n for n in m.node_tree.nodes if n.type == "EMISSION").inputs["Color"].default_value = (*c, 1)
        depth_line.hide_render = f > 705
        for w, ang, ph in cwaves:
            w.hide_render = f > 705
            direction = Vector((math.cos(ang), 0, math.sin(ang) * 1.05)).normalized()
            side = Vector((-direction.z, 0, direction.x))
            head = ease((f - 634) / 30)
            pts = []
            for i in range(40):
                s = i / 39 * head
                r_ = 3.05 - s * (3.05 - R * .74)
                p = Vector((CX, .08, -.46)) + direction * r_
                pts.append(p + side * .11 * math.sin(r_ * 13 + f * .7 + ph) * min(1, i / 5, (39 - i) / 5))
            kit.set_pts(w, pts)
