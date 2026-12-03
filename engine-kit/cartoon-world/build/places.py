"""Small extras that the village, the beach and the city road need."""
import math
import random

from mathutils import Vector, noise

from common import Build, add_ball, finish, mat, save

V = Vector


def well():
    """A village well with a pulley and a hanging bucket. Its water is 0.35 m below the rim."""
    b = Build()
    stone, rim = mat("main_concrete", INFO["well"]["colours"][0], 0.9), mat("rim_concrete", "8F8A80", 0.9)
    wood, rope, steel = mat("post_wood", "7A4A2B", 0.6), mat("rope", "D8B877", 0.9), mat("steel", "9AA3AB", 0.35, 0.6)
    b.lathe(stone, [(0.62, 0), (0.80, 0), (0.80, 0.72), (0.62, 0.72), (0.62, 0)], seg=40)
    b.lathe(rim, [(0.58, 0.70), (0.86, 0.70), (0.86, 0.80), (0.58, 0.80), (0.58, 0.70)], seg=40)
    b.lathe(rim, [(0.80, 0), (1.25, 0), (1.25, 0.06), (0.80, 0.06), (0.80, 0)], seg=40)
    b.lathe(mat("well_water", "2C86B8", 0.08), [(0, 0.44), (0.63, 0.44), (0.63, 0.45), (0, 0.45)], seg=40)
    for x in (-0.72, 0.72):
        b.box(wood, x - 0.06, x + 0.06, -0.06, 0.06, 0.75, 2.05, 0.012)
    b.box(wood, -0.92, 0.92, -0.07, 0.07, 2.02, 2.16, 0.015)
    b.rod(steel, (0, -0.035, 1.86), (0, 0.035, 1.86), 0.13, seg=28, bevel=0.01)
    b.rod(steel, (0, 0, 1.86), (0, 0, 2.04), 0.015)
    b.rod(rope, (0.12, 0, 1.86), (0.12, 0, 1.22), 0.012, seg=8)
    b.loft(rope, [(-0.12, 0, 1.86), (-0.30, -0.35, 1.25), (-0.40, -0.74, 0.82), (-0.42, -0.88, 0.50)], [0.012] * 4, 8)
    b.lathe(mat("bucket_paint", "C9CED3", 0.3, 0.5), [(0, 0.90), (0.11, 0.90), (0.145, 1.14), (0.130, 1.14), (0.10, 0.92), (0, 0.92)], at=(0.12, 0, 0), seg=24)
    b.loft(steel, [(-0.02, 0, 1.13), (0.04, 0, 1.22), (0.12, 0, 1.25), (0.20, 0, 1.22), (0.26, 0, 1.13)], [0.007] * 5, 8)
    b.done("well")
    save("well")


def rock():
    """Three rocks together, 1.8 m across."""
    import bmesh
    rnd, bm = random.Random(4), bmesh.new()
    for at, size in (((0, 0.1, 0.22), (0.72, 0.52, 0.52)), ((0.68, -0.14, 0.10), (0.38, 0.34, 0.28)), ((-0.62, -0.20, 0.06), (0.30, 0.26, 0.20))):
        seed = V((rnd.uniform(0, 9), rnd.uniform(0, 9), 0))
        for v in add_ball(bm, (0, 0, 0), 1.0, sub=4):
            k = 1 + 0.30 * noise.noise(v.co * 1.2 + seed) + 0.10 * noise.noise(v.co * 3.1 + seed)
            v.co = V((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2])) * k + V(at)
            v.co.z = max(v.co.z, -0.10)
    finish("rock", bm, mat("main_rock", INFO["rock"]["colours"][0], 0.9))
    save("rock")


def bus_stop():
    """A shelter with a bench. The board carries no words."""
    b = Build()
    m, steel, glass = mat("main_paint", INFO["bus-stop"]["colours"][0], 0.4), mat("steel", "9AA3AB", 0.35, 0.6), mat("pane", "BFE0EC", 0.12)
    b.box(mat("base_concrete", "B9B2A4", 0.9), -1.75, 1.75, -0.65, 0.65, 0, 0.08, 0.02)
    for x in (-1.55, 0.0, 1.55):
        b.rod(steel, (x, 0.50, 0.05), (x, 0.50, 2.35), 0.04)
    for x in (-1.55, 1.55):
        b.rod(steel, (x, -0.45, 0.05), (x, -0.45, 2.30), 0.035)
    b.prism(m, [(-1.85, 2.32), (1.85, 2.32), (1.85, 2.44), (-1.85, 2.44)], -0.80, 0.70, 0.04)
    b.box(m, -1.60, 1.60, -0.84, -0.78, 2.22, 2.56, 0.02)
    b.box(mat("board", "FFF6DD", 0.5), -1.50, 1.50, -0.855, -0.83, 2.27, 2.51, 0.005)
    for x in (-0.78, 0.78):
        b.box(glass, x - 0.70, x + 0.70, 0.49, 0.51, 0.45, 2.10, 0.004)
    b.box(mat("seat_wood", "B5763F", 0.5), -1.25, 1.25, 0.02, 0.38, 0.45, 0.50, 0.012)
    for x in (-1.0, 0.0, 1.0):
        b.box(steel, x - 0.03, x + 0.03, 0.10, 0.32, 0.06, 0.46, 0.008)
    b.done("stop")
    save("bus-stop")


def traffic_light():
    b = Build()
    pole, box = mat("pole_paint", "4A4F55", 0.5), mat("main_paint", INFO["traffic-light"]["colours"][0], 0.45)
    b.rod(pole, (0, 0, 0), (0, 0, 0.35), 0.11, bevel=0.01)
    for i in range(6):
        b.rod(mat("band_b", "F2C230", 0.5) if i % 2 else pole, (0, 0, 0.35 + i * 0.2), (0, 0, 0.55 + i * 0.2), 0.062)
    b.rod(pole, (0, 0, 1.5), (0, 0, 3.6), 0.055)
    b.box(box, -0.19, 0.19, -0.20, 0.02, 2.55, 3.65, 0.04)
    for i, (n, c) in enumerate((("signal_green", "2FD46A"), ("signal_amber", "FFB21F"), ("signal_red", "FF3B2E"))):
        z = 2.76 + i * 0.34
        b.rod(mat(n, c, 0.25), (0, -0.19, z), (0, -0.225, z), 0.115, 0.105, 28, 0.008)
        b.loft(box, [(0.13 * math.cos(a), -0.26, z + 0.13 * math.sin(a)) for a in (math.pi * k / 10 for k in range(11))], [(0.012, 0.085)] * 11, 8, (0, 0, 1), 4)
    b.done("signal")
    save("traffic-light")


def tower():
    """An office tower for the far side of a city, 12 floors. Its windows light up when it is dark."""
    b, rnd = Build(), random.Random(3)
    m, trim, glass, dark = mat("main_plaster", INFO["tower"]["colours"][0], 0.8), mat("trim_concrete", "EDE8DC", 0.8), mat("glass", "2F5E86", 0.15), mat("pane_dark", "27455F", 0.15)
    w, d, floor, n = 4.5, 4.0, 3.1, 12
    b.box(m, -w, w, 0, 2 * d, 0, n * floor + 0.8, 0.05)
    for k in range(n):
        z = k * floor
        b.box(trim, -w - 0.10, w + 0.10, -0.10, 2 * d + 0.1, z + floor - 0.22, z + floor, 0.02)
        for i in range(6):
            x = -w + 0.45 + i * 1.40
            b.box(glass if rnd.random() < 0.72 else dark, x, x + 1.10, -0.04, 0.05, z + 0.70, z + 2.65, 0)
        for s in (-1, 1):
            for i in range(5):
                y = 0.55 + i * 1.45
                x = s * (w + 0.02)
                b.box(glass if rnd.random() < 0.72 else dark, x - 0.03, x + 0.03, y, y + 1.05, z + 0.70, z + 2.65, 0)
    top = n * floor + 0.8
    b.box(trim, -w - 0.12, w + 0.12, -0.12, 2 * d + 0.12, top, top + 0.18, 0.02)
    b.box(m, -1.6, 1.6, 2.5, 5.5, top, top + 2.2, 0.04)
    b.rod(mat("steel", "9AA3AB", 0.4, 0.5), (0.9, 4, top + 2.2), (0.9, 4, top + 5.6), 0.06)
    b.done("tower")
    save("tower")


MAKERS = {"well": well, "rock": rock, "bus-stop": bus_stop, "traffic-light": traffic_light, "tower": tower}
INFO = {
    "well": {"group": "things", "colours": ["B7AFA2", "C98A68", "9FB3B8"]}, "rock": {"group": "things", "colours": ["8F8980", "A97F5E", "5F666E"]},
    "bus-stop": {"group": "buildings", "colours": ["D8432F", "2E7DB5", "2E8B57"]}, "traffic-light": {"group": "buildings", "colours": ["2A2D31", "F2C230"]},
    "tower": {"group": "buildings", "colours": ["8FB4CC", "E3C9A0", "C7CDD2"]},
}
