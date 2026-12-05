"""Things people use: tools, pipes and water, and what stands in a home. They stand on z = 0 and face -Y."""
import math
import random

from mathutils import Matrix, Vector

from common import Build, mat, save
from street import tank

V = Vector
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))


def main(name, rough=0.4, metal=0.0):
    return mat("main_paint", INFO[name]["colours"][0], rough, metal)


def ring(b, m, at, r, thick, across=Z, seg=32, part=1.0, start=0.0):
    """A round bar; `across` is the line through its middle."""
    a = across.orthogonal().normalized() if abs(across.z) < 0.9 else X
    c = across.cross(a)
    n = max(6, round(seg * part))
    b.loft(m, [V(at) + a * r * math.cos(q) + c * r * math.sin(q) for q in (start + math.tau * part * i / n for i in range(n + 1))], [thick] * (n + 1), 10, across)


def bucket():
    b, m = Build(), main("bucket", 0.35)
    b.lathe(m, [(0, 0.0), (0.112, 0.0), (0.118, 0.012), (0.158, 0.275), (0.170, 0.278), (0.170, 0.296), (0.152, 0.296), (0.110, 0.020), (0, 0.020)])
    ring(b, m, (0, 0, 0.215), 0.151, 0.005)
    steel = mat("steel", "C9CED3", 0.3, 0.7)
    b.loft(steel, [(0.166 * math.cos(a), 0, 0.272 + 0.185 * math.sin(a)) for a in (math.pi * i / 20 for i in range(21))], [0.0045] * 21, 8, (0, 1, 0))
    b.rod(mat("grip", "F4F1EA", 0.5), (-0.045, 0, 0.456), (0.045, 0, 0.456), 0.013)
    b.done("bucket")
    save("bucket")


def pot():
    """The round water pot carried on the hip or in both arms."""
    b, m = Build(), main("pot", 0.22, 0.75)
    b.lathe(m, [(0, 0.0), (0.075, 0.0), (0.088, 0.010), (0.140, 0.055), (0.172, 0.115), (0.176, 0.165), (0.150, 0.222), (0.098, 0.262), (0.072, 0.282), (0.070, 0.305), (0.092, 0.330), (0.108, 0.336), (0.106, 0.344), (0.086, 0.340), (0.062, 0.312), (0.060, 0.285), (0, 0.270)], seg=40)
    for z, r in ((0.150, 0.1765), (0.185, 0.170)):
        ring(b, m, (0, 0, z), r, 0.0035, seg=40)
    b.done("pot")
    save("pot")


def hand_pump():
    """A village hand pump on its round concrete base, 1.4 m high."""
    b, m = Build(), main("hand-pump", 0.4)
    stone, steel = mat("base_concrete", "B9B2A4", 0.9), mat("steel", "8F979E", 0.35, 0.6)
    b.lathe(stone, [(0, 0), (0.78, 0), (0.78, 0.10), (0.70, 0.10), (0.68, 0.07), (0, 0.07)], seg=40)
    b.box(stone, -0.16, 0.16, -1.25, -0.66, 0, 0.08, 0.02)
    b.rod(m, (0, 0, 0.06), (0, 0, 0.10), 0.20, seg=24, bevel=0.006)
    for k in range(3):
        a = math.tau * k / 3 + 0.5
        b.rod(m, (0.18 * math.cos(a), 0.18 * math.sin(a), 0.08), (0.07 * math.cos(a), 0.07 * math.sin(a), 0.42), 0.020)
    b.rod(m, (0, 0, 0.08), (0, 0, 0.72), 0.075, seg=22)
    b.rod(m, (0, 0, 0.70), (0, 0, 1.00), 0.125, seg=26, bevel=0.015)
    for z in (0.69, 1.0):
        b.rod(m, (0, 0, z), (0, 0, z + 0.03), 0.155, seg=26, bevel=0.005)
    b.box(m, -0.085, 0.085, -0.15, 0.17, 1.03, 1.30, 0.02)
    b.prism(m, [(-0.095, 1.28), (-0.095, 1.33), (0.095, 1.33), (0.095, 1.28)], -0.19, 0.20, 0.01)
    b.loft(m, [(0, -0.10, 0.88), (0, -0.28, 0.87), (0, -0.40, 0.83), (0, -0.44, 0.74)], [0.048, 0.046, 0.045, 0.047], 16)
    b.rod(mat("inside_dark", "20262B", 0.8), (0, -0.4395, 0.742), (0, -0.441, 0.7385), 0.038)
    b.rod(steel, (-0.11, 0.06, 1.20), (0.11, 0.06, 1.20), 0.022)
    b.done("pump")
    # the handle swings about its pin (catalogue: swing)
    b.loft(steel, [(0, -0.12, 1.24), (0, 0.06, 1.20), (0, 0.50, 1.10), (0, 1.02, 0.92)], [0.020, 0.024, 0.021, 0.021], 12)
    b.rod(mat("grip", "24282C", 0.7), (0, 0.86, 0.977), (0, 1.06, 0.906), 0.028)
    b.done("open_handle", (0, 0.06, 1.20))
    save("hand-pump")


def tap():
    """A brass tap on a standing pipe, 0.85 m."""
    b = Build()
    steel, brass, red = mat("pipe_steel", "A9B1B8", 0.35, 0.5), mat("brass", "DBA83C", 0.25, 0.7), main("tap")
    b.box(mat("base_concrete", "B9B2A4", 0.9), -0.14, 0.14, -0.14, 0.14, 0, 0.07, 0.02)
    b.rod(steel, (0, 0, 0.05), (0, 0, 0.78), 0.022)
    b.rod(steel, (0, 0, 0.72), (0, 0, 0.83), 0.032, seg=8, bevel=0.004)
    b.rod(brass, (0, 0, 0.775), (0, -0.07, 0.775), 0.024, seg=6)
    b.loft(brass, [(0, -0.06, 0.775), (0, -0.12, 0.778), (0, -0.165, 0.765), (0, -0.182, 0.725), (0, -0.182, 0.690)], [0.020, 0.027, 0.023, 0.020, 0.021], 16)
    b.rod(brass, (0, -0.182, 0.700), (0, -0.182, 0.684), 0.026, seg=16)
    b.rod(brass, (0, -0.115, 0.79), (0, -0.115, 0.845), 0.015)
    b.rod(red, (0, -0.115, 0.845), (0, -0.115, 0.858), 0.014)
    for k in range(4):
        a = math.tau * k / 4 + 0.4
        b.loft(red, [(0, -0.115, 0.852), (0.045 * math.cos(a), -0.115 + 0.045 * math.sin(a), 0.852)], [0.007, 0.010], 8)
        b.ball(red, (0.045 * math.cos(a), -0.115 + 0.045 * math.sin(a), 0.852), 0.013, 2)
    b.done("tap")
    save("tap")


def tube_wall(b, m, path, r, hole=0.82):
    """A pipe with open ends: outside, inside and the rims."""
    b.loft(m, path, [r] * len(path), 24)
    dark = mat("inside_dark", "20262B", 0.8)
    for a, c in ((path[0], path[1]), (path[-1], path[-2])):
        a, d = V(a), (V(a) - V(c)).normalized()
        b.rod(dark, a, a + d * 0.0015, r * hole, seg=24)


def pipe():
    """Two metres of pipe lying along X."""
    b, m, r = Build(), main("pipe", 0.35), 0.055
    tube_wall(b, m, [(-1.0, 0, r + 0.01), (0.9, 0, r + 0.01), (1.0, 0, r + 0.01)], r)
    b.rod(m, (0.84, 0, r + 0.01), (0.999, 0, r + 0.01), r + 0.010, seg=24, bevel=0.004)
    b.done("pipe")
    save("pipe")


def pipe_bend():
    """A corner for two pipes: one end looks to -X, the other straight up."""
    b, m, r = Build(), main("pipe-bend", 0.35), 0.055
    z = r + 0.01
    arc = [(-0.16, 0, z), (-0.10, 0, z)] + [(-0.06 + 0.10 * math.sin(a), 0, z + 0.10 - 0.10 * math.cos(a)) for a in (math.pi / 2 * i / 8 for i in range(1, 9))] + [(0.04, 0, z + 0.14), (0.04, 0, z + 0.20)]
    tube_wall(b, m, arc, r)
    b.rod(m, (-0.159, 0, z), (-0.08, 0, z), r + 0.010, seg=24, bevel=0.004)
    b.rod(m, (0.04, 0, z + 0.12), (0.04, 0, z + 0.199), r + 0.010, seg=24, bevel=0.004)
    b.done("bend")
    save("pipe-bend")


def water_tank():
    """The black roof tank, on four blocks, with its outlet."""
    b = Build()
    tank(b, 0, 0, 0)
    b.rod(mat("pipe_paint", "3E8EC4", 0.4), (0, -0.50, 0.46), (0, -0.74, 0.46), 0.026)
    b.loft(mat("pipe_paint", "3E8EC4", 0.4), [(0, -0.70, 0.46), (0, -0.74, 0.44), (0, -0.74, 0.02)], [0.026] * 3, 12)
    b.done("tank")
    save("water-tank")


def ladder():
    """2.8 m, standing upright; its steps run along X."""
    b, m = Build(), main("ladder", 0.6)
    for s in (-1, 1):
        b.loft(m, [(s * 0.23, 0, 0), (s * 0.215, 0, 1.4), (s * 0.20, 0, 2.8)], [0.026, 0.026, 0.024], 12)
    for i in range(10):
        z = 0.22 + i * 0.265
        b.rod(m, (-0.235, 0, z), (0.235, 0, z), 0.017, seg=12)
    rope = mat("rope", "E0C48A", 0.9)
    for i in (0, 4, 9):
        for s in (-1, 1):
            ring(b, rope, (s * 0.218, 0, 0.22 + i * 0.265), 0.032, 0.010, V((s * 0.5, 0, 0.9)).normalized(), 14)
    b.done("ladder")
    save("ladder")


def shovel():
    """Its blade is at the bottom and its front to -Y. Held in both hands."""
    b, wood = Build(), mat("handle_wood", "C48A4E", 0.6)
    steel, red = mat("steel", "9AA3AB", 0.3, 0.7), main("shovel")
    b.rod(wood, (0, 0, 0.26), (0, 0, 1.06), 0.0165)
    for s in (-1, 1):
        b.loft(red, [(0, 0, 1.03), (s * 0.052, 0, 1.085), (s * 0.058, 0, 1.15)], [0.015, 0.012, 0.012], 10, (0, 1, 0))
    b.rod(red, (-0.062, 0, 1.15), (0.062, 0, 1.15), 0.016)
    b.rod(steel, (0, 0, 0.24), (0, 0, 0.42), 0.024, 0.020)
    verts, faces, n, rows = [], [], 8, 7
    for side in (0.0, 0.007):
        for i in range(rows + 1):
            u = i / rows
            z, w = 0.30 - 0.30 * u, 0.112 * (1 - max(0.0, u - 0.55) ** 2 * 3.6)
            for k in range(n + 1):
                q = 2 * k / n - 1
                verts.append(V((w * q, side + 0.028 * (1 - q * q) * (1 - 0.4 * u) - 0.016 + 0.02 * u, z + 0.05 * u * q * q)))
    size = (rows + 1) * (n + 1)
    for i in range(rows):
        for k in range(n):
            a = i * (n + 1) + k
            faces += [(a, a + 1, a + n + 2, a + n + 1), (size + a, size + a + n + 1, size + a + n + 2, size + a + 1)]
    edge = [k for k in range(n + 1)] + [(i + 1) * (n + 1) + n for i in range(rows)] + [rows * (n + 1) + k for k in range(n - 1, -1, -1)] + [i * (n + 1) for i in range(rows - 1, 0, -1)]
    for a, c in zip(edge, edge[1:] + edge[:1]):
        faces.append((a, size + a, size + c, c))
    b.mesh(steel, verts, faces)
    b.done("shovel")
    save("shovel")


def hammer():
    """Its handle stands up from z = 0; the striking face looks to -Y. Held in the right hand."""
    b = Build()
    b.loft(mat("handle_wood", "C48A4E", 0.6), [(0, 0, 0), (0, 0, 0.02), (0, 0, 0.12), (0, 0, 0.34)], [(0.016, 0.020), (0.019, 0.024), (0.014, 0.019), (0.013, 0.017)], 14)
    b.loft(main("hammer"), [(0, 0, -0.003), (0, 0, 0.02), (0, 0, 0.115), (0, 0, 0.125)], [(0.019, 0.023), (0.022, 0.027), (0.018, 0.023), (0.015, 0.020)], 14)
    steel = mat("steel", "8A939B", 0.3, 0.7)
    b.box(steel, -0.026, 0.026, -0.050, 0.030, 0.300, 0.356, 0.008)
    b.rod(steel, (0, -0.045, 0.328), (0, -0.092, 0.328), 0.026, 0.031, 20, 0.004)
    b.prism(steel, [(-0.026, 0.302), (-0.026, 0.354), (0.026, 0.354), (0.026, 0.302)], 0.02, 0.055, 0.006)
    for s in (-1, 1):
        b.loft(steel, [(s * 0.014, 0.045, 0.335), (s * 0.017, 0.085, 0.325), (s * 0.020, 0.112, 0.298)], [(0.011, 0.014), (0.010, 0.010), (0.008, 0.004)], 10)
    b.done("hammer")
    save("hammer")


def barrel():
    b, m = Build(), main("barrel", 0.4)
    b.lathe(m, [(0, 0), (0.292, 0), (0.300, 0.012), (0.290, 0.030), (0.285, 0.28), (0.300, 0.295), (0.285, 0.31), (0.285, 0.57), (0.300, 0.585), (0.285, 0.60), (0.290, 0.850), (0.300, 0.868), (0.292, 0.880), (0.278, 0.880), (0.274, 0.862), (0, 0.862)], seg=40)
    b.rod(mat("cap", "E8E4DA", 0.5), (0.17, 0.05, 0.86), (0.17, 0.05, 0.888), 0.038, seg=18, bevel=0.004)
    b.done("barrel")
    save("barrel")


def cone():
    b = Build()
    orange, white = main("cone", 0.45), mat("band_white", "F8F6EE", 0.4)
    b.box(mat("cone_foot", "2A2D31", 0.7), -0.19, 0.19, -0.19, 0.19, 0, 0.032, 0.012)
    r = lambda z: 0.142 - 0.172 * (z - 0.03)
    for m, z0, z1, out in ((orange, 0.03, 0.70, 0.0), (white, 0.26, 0.37, 0.002), (white, 0.47, 0.55, 0.002)):
        b.lathe(m, [(0, z0), (r(z0) + out, z0), (r(z1) + out, z1), (0, z1)])
    b.done("cone")
    save("cone")


def sign_board():
    """An empty board on two posts. Put your own picture or label on it; its face is at y = -0.06."""
    b, wood = Build(), mat("post_wood", "8A5A34", 0.7)
    for s in (-1, 1):
        b.box(wood, s * 0.55 - 0.045, s * 0.55 + 0.045, -0.03, 0.06, 0, 2.02, 0.012)
    b.box(main("sign-board", 0.5), -0.80, 0.80, -0.06, -0.02, 1.02, 1.90, 0.02)
    for x0, x1, z0, z1 in ((-0.84, 0.84, 0.98, 1.05), (-0.84, 0.84, 1.87, 1.94), (-0.84, -0.77, 0.98, 1.94), (0.77, 0.84, 0.98, 1.94)):
        b.box(wood, x0, x1, -0.075, -0.015, z0, z1, 0.01)
    b.done("sign")
    save("sign-board")


def table():
    b, wood, dark = Build(), main("table", 0.5), mat("leg_wood", "7A4A2B", 0.55)
    b.box(wood, -0.70, 0.70, -0.40, 0.40, 0.70, 0.75, 0.015)
    b.box(dark, -0.62, 0.62, -0.33, 0.33, 0.61, 0.70, 0.01)
    for x in (-0.62, 0.62):
        for y in (-0.33, 0.33):
            b.loft(dark, [(x, y, 0), (x, y, 0.68)], [0.026, 0.038], 12, (1, 0, 0), 6)
    b.box(mat("drawer_wood", "A8703F", 0.5), -0.22, 0.22, -0.345, -0.32, 0.625, 0.69, 0.008)
    b.ball(mat("brass", "D9A93A", 0.3, 0.9), (0, -0.352, 0.658), 0.014, 2)
    b.done("table")
    save("table")


def chair():
    """The moulded plastic chair. Its seat is at 0.37, right for the people's sitting movement."""
    b, m = Build(), main("chair", 0.35)
    b.box(m, -0.23, 0.23, -0.24, 0.20, 0.345, 0.372, 0.012)
    for x0, y0, x1, y1 in ((-0.20, -0.20, -0.25, -0.26), (0.20, -0.20, 0.25, -0.26), (-0.20, 0.17, -0.24, 0.27), (0.20, 0.17, 0.24, 0.27)):
        b.loft(m, [(x1, y1, 0), (x0, y0, 0.36)], [(0.028, 0.022), (0.036, 0.028)], 12, (1, 0, 0), 4)
    lean = lambda z: 0.195 + (z - 0.36) * 0.22
    for s in (-1, 1):
        b.loft(m, [(s * 0.215, lean(0.36), 0.36), (s * 0.222, lean(0.6), 0.60), (s * 0.19, lean(0.80), 0.80)], [0.022, 0.020, 0.020], 12)
        b.loft(m, [(s * 0.235, -0.20, 0.36), (s * 0.255, -0.20, 0.56), (s * 0.262, -0.05, 0.585), (s * 0.245, 0.10, 0.585), (s * 0.222, lean(0.59), 0.585)], [(0.020, 0.018), (0.024, 0.016), (0.030, 0.013), (0.028, 0.013), (0.020, 0.013)], 12)
    b.loft(m, [(-0.20, lean(0.78), 0.78), (-0.10, lean(0.83) + 0.012, 0.825), (0.0, lean(0.84) + 0.016, 0.838), (0.10, lean(0.83) + 0.012, 0.825), (0.20, lean(0.78), 0.78)], [0.024] * 5, 12, (0, 0, 1))
    for k in range(5):
        x = -0.14 + k * 0.07
        b.loft(m, [(x * 1.05, lean(0.36), 0.36), (x * 1.08, lean(0.6) + 0.008, 0.60), (x, lean(0.80) + 0.012, 0.81 - abs(x) * 0.1)], [(0.022, 0.007)] * 3, 10, (1, 0, 0), 4)
    b.done("chair")
    save("chair")


def soft_box(b, m, x0, x1, y0, y1, z0, z1, round_=0.06):
    b.box(m, x0, x1, y0, y1, z0, z1, round_)


def sofa():
    """Two seats, 1.8 m wide. Its seat is at 0.38."""
    b, m = Build(), main("sofa", 0.85)
    foot, pillow = mat("leg_wood", "7A4A2B", 0.55), mat("pillow", "FFD166", 0.85)
    for x in (-0.80, 0.80):
        for y in (-0.36, 0.32):
            b.rod(foot, (x, y, 0), (x, y, 0.12), 0.022, 0.032)
    b.box(m, -0.88, 0.88, -0.40, 0.42, 0.10, 0.25, 0.04)
    for s in (-1, 1):
        b.box(m, min(s * 0.70, s * 0.92), max(s * 0.70, s * 0.92), -0.42, 0.42, 0.10, 0.56, 0.08)
        b.box(m, min(0.0, s * 0.70), max(0.0, s * 0.70), -0.43, 0.22, 0.23, 0.385, 0.05)
        b.box(m, min(0.0, s * 0.70), max(0.0, s * 0.70), 0.14, 0.36, 0.34, 0.84, 0.075, Matrix.Rotation(-0.10, 3, "X"))
    b.box(m, -0.88, 0.88, 0.26, 0.44, 0.12, 0.80, 0.06)
    b.box(pillow, 0.34, 0.70, -0.02, 0.10, 0.385, 0.72, 0.055, Matrix.Rotation(-0.32, 3, "X") @ Matrix.Rotation(0.12, 3, "Y"))
    b.done("sofa")
    save("sofa")


def shelf():
    """Five boards, 1 m wide and 1.8 m high, with books, a plant and boxes."""
    rnd = random.Random(7)
    b, m = Build(), main("shelf", 0.55)
    for s in (-1, 1):
        b.box(m, s * 0.48 - 0.02, s * 0.48 + 0.02, -0.16, 0.16, 0, 1.80, 0.006)
    b.box(mat("back_wood", "9A6638", 0.7), -0.48, 0.48, 0.145, 0.16, 0.04, 1.78, 0)
    for k in range(5):
        b.box(m, -0.48, 0.48, -0.155, 0.15, 0.06 + k * 0.425, 0.09 + k * 0.425, 0.006)
    books = [mat(f"book_{i}", c, 0.6) for i, c in enumerate(("D8432F", "2B6CB0", "F2B21F", "2E8B57", "7B4FA0", "F4E9D4"))]
    for k, (x0, x1) in ((3, (-0.44, 0.20)), (2, (-0.10, 0.44)), (1, (-0.44, 0.02))):
        x, z = x0, 0.09 + k * 0.425
        while x < x1 - 0.04:
            w = rnd.uniform(0.025, 0.05)
            b.box(books[rnd.randrange(6)], x, x + w, -0.10, 0.10, z, z + rnd.uniform(0.21, 0.29), 0.004)
            x += w + 0.002
    b.lathe(mat("pot", "C4593A", 0.7), [(0, 0), (0.055, 0), (0.075, 0.12), (0, 0.12)], (0.33, 0, 1.365), 16)
    b.ball(mat("pot_leaves", "3F9142", 0.6), (0.33, 0, 1.56), (0.11, 0.10, 0.10), 3)
    b.box(books[5], -0.42, -0.16, -0.12, 0.10, 0.94, 1.12, 0.01)
    for i, c in enumerate(("F07F3C", "57B0A0")):
        b.box(mat(f"box_{i}", c, 0.7), -0.44 + i * 0.46, -0.06 + i * 0.46, -0.13, 0.12, 0.09, 0.33, 0.015)
    b.box(books[1], 0.12, 0.42, -0.10, 0.10, 0.515, 0.56, 0.005)
    b.box(books[0], 0.14, 0.40, -0.09, 0.09, 0.56, 0.60, 0.005)
    b.done("shelf")
    save("shelf")


def bed():
    """1.5 m wide and 2 m long; its head is at the back (+Y)."""
    b, wood, cloth = Build(), mat("bed_wood", "9A5E34", 0.55), main("bed", 0.85)
    white = mat("sheet", "FBFAF5", 0.85)
    b.box(wood, -0.78, 0.78, 0.98, 1.05, 0, 1.00, 0.03)
    b.box(wood, -0.78, 0.78, -1.04, -0.98, 0, 0.50, 0.025)
    for s in (-1, 1):
        b.box(wood, s * 0.755 - 0.025, s * 0.755 + 0.025, -1.0, 1.0, 0.18, 0.34, 0.01)
        b.box(white, s * 0.36 - 0.29, s * 0.36 + 0.29, 0.58, 0.94, 0.49, 0.64, 0.07, Matrix.Rotation(0.14, 3, "X"))
    for x in (-0.46, 0.0, 0.46):
        b.box(mat("panel_wood", "B5763F", 0.55), x - 0.20, x + 0.20, 0.955, 0.99, 0.56, 0.90, 0.015)
    b.box(white, -0.73, 0.73, -0.97, 0.97, 0.28, 0.50, 0.06)
    b.box(cloth, -0.765, 0.765, -0.975, 0.42, 0.30, 0.535, 0.05)
    b.box(mat("fold", "FFF3DC", 0.85), -0.77, 0.77, 0.26, 0.45, 0.33, 0.55, 0.045)
    b.done("bed")
    save("bed")


def stove():
    """A gas stove with two burners, for a table or a kitchen counter."""
    b, m = Build(), mat("stove_glass", "22272C", 0.12)
    steel, iron, knob = mat("steel", "C9CED3", 0.25, 0.7), mat("iron", "15181B", 0.6), main("stove")
    b.box(steel, -0.35, 0.35, -0.19, 0.19, 0.025, 0.085, 0.012)
    b.box(m, -0.355, 0.355, -0.195, 0.195, 0.085, 0.097, 0.005)
    for x in (-0.30, 0.30):
        for y in (-0.15, 0.15):
            b.rod(iron, (x, y, 0), (x, y, 0.03), 0.018)
    for s in (-1, 1):
        c = V((s * 0.185, 0.02, 0.097))
        b.rod(steel, c, c + Z * 0.008, 0.105, seg=28, bevel=0.002)
        b.rod(mat("brass", "DBA83C", 0.3, 0.7), c, c + Z * 0.028, 0.042, 0.036, 20, 0.003)
        for k in range(4):
            a = math.tau * k / 4 + math.pi / 4
            d = V((math.cos(a), math.sin(a), 0))
            b.loft(iron, [c + d * 0.100 + Z * 0.004, c + d * 0.100 + Z * 0.048, c + d * 0.040 + Z * 0.048], [0.006] * 3, 8)
        b.rod(knob, (s * 0.185, -0.188, 0.055), (s * 0.185, -0.222, 0.055), 0.023, 0.020, 18, 0.003)
        b.box(mat("knob_mark", "FFFFFF", 0.4), s * 0.185 - 0.003, s * 0.185 + 0.003, -0.2245, -0.21, 0.055, 0.074, 0)
    b.done("stove")
    save("stove")


def fridge():
    b, m = Build(), main("fridge", 0.3)
    chrome, dark = mat("chrome", "DDE2E6", 0.25, 0.7), mat("dark_metal", "3A4046", 0.5)
    b.box(dark, -0.28, 0.28, -0.24, 0.30, 0, 0.08, 0.01)
    b.box(m, -0.30, 0.30, -0.26, 0.32, 0.05, 1.60, 0.035)
    b.box(m, -0.30, 0.30, -0.325, -0.27, 1.12, 1.60, 0.03)
    b.box(m, -0.30, 0.30, -0.325, -0.27, 0.07, 1.105, 0.03)
    for z0, z1 in ((1.17, 1.42), (0.66, 1.04)):
        b.loft(chrome, [(-0.235, -0.32, z0), (-0.235, -0.362, z0 + 0.025), (-0.235, -0.362, z1 - 0.025), (-0.235, -0.32, z1)], [0.011] * 4, 10)
    b.done("fridge")
    save("fridge")


def ceiling_fan():
    """Hangs from z = 0 down. Turn it with set(turn=...): a fast fan makes 4 rounds a second."""
    b, m = Build(), main("ceiling-fan", 0.4)
    steel = mat("steel", "C9CED3", 0.3, 0.6)
    b.lathe(m, [(0, -0.07), (0.035, -0.065), (0.062, -0.01), (0.062, 0), (0, 0)])
    b.rod(steel, (0, 0, -0.06), (0, 0, -0.30), 0.012)
    b.lathe(m, [(0, -0.43), (0.055, -0.425), (0.115, -0.395), (0.125, -0.35), (0.110, -0.315), (0.04, -0.285), (0, -0.28)])
    b.lathe(steel, [(0, -0.445), (0.035, -0.44), (0.040, -0.42), (0, -0.42)])
    for k in range(3):
        a = math.tau * k / 3
        turn = Matrix.Rotation(a, 3, "Z")
        b.loft(steel, [turn @ V((0.10, 0, -0.345)), turn @ V((0.24, 0, -0.345))], [(0.020, 0.005)] * 2, 8, turn @ Y, 4)
        tilt = turn @ V((0, 1, 0.20)).normalized()
        b.loft(m, [turn @ V((x, 0, -0.345)) for x in (0.18, 0.24, 0.50, 0.66, 0.70)], [(0.048, 0.005), (0.060, 0.005), (0.072, 0.005), (0.074, 0.005), (0.062, 0.004)], 14, tilt, 5)
    b.done("fan")
    save("ceiling-fan")


def lamp():
    """A standing lamp, 1.5 m."""
    b, wood = Build(), mat("leg_wood", "7A4A2B", 0.5)
    for k in range(3):
        a = math.tau * k / 3 + math.pi / 6
        b.rod(wood, (0.24 * math.cos(a), 0.24 * math.sin(a), 0), (0.025 * math.cos(a), 0.025 * math.sin(a), 1.10), 0.013, 0.016)
    b.rod(wood, (0, 0, 1.04), (0, 0, 1.14), 0.038, bevel=0.006)
    b.rod(mat("brass", "D9A93A", 0.3, 0.8), (0, 0, 1.12), (0, 0, 1.30), 0.010)
    b.ball(mat("lamp", "FFF3D0", 0.3), (0, 0, 1.33), 0.055, 3)
    b.lathe(main("lamp", 0.8), [(0.215, 1.18), (0.150, 1.52), (0.143, 1.52), (0.208, 1.18), (0.215, 1.18)], seg=36)
    b.done("lamp")
    save("lamp")


def window_frame():
    """A window without its wall, 1.3 m wide, that can be looked through. Its lower edge is at z = 0."""
    b, m = Build(), main("window-frame", 0.5)
    for x0, x1, z0, z1 in ((-0.65, 0.65, 0, 0.07), (-0.65, 0.65, 1.23, 1.30), (-0.65, -0.58, 0, 1.30), (0.58, 0.65, 0, 1.30), (-0.035, 0.035, 0.05, 1.25)):
        b.box(m, x0, x1, -0.05, 0.05, z0, z1, 0.012)
    b.box(m, -0.74, 0.74, -0.13, 0.06, -0.0, 0.045, 0.012)
    for s in (-1, 1):
        b.box(m, min(s * 0.04, s * 0.58), max(s * 0.04, s * 0.58), -0.02, 0.02, 0.63, 0.67, 0.006)
    grill = mat("grill", "F4F1EA", 0.4)
    for i in range(1, 10):
        if i != 5:
            b.rod(grill, (-0.58 + i * 0.116, 0.035, 0.06), (-0.58 + i * 0.116, 0.035, 1.24), 0.009, seg=8)
    b.done("window")
    save("window-frame")


def tyre(b, rubber, hub, at):
    """A car tyre lying flat."""
    r0, r1, h = 0.20, 0.33, 0.20
    prof = [(r0, 0.02), (r0 + 0.02, 0.0), (r1 - 0.03, 0.0), (r1, 0.04), (r1, h - 0.04), (r1 - 0.03, h), (r0 + 0.02, h), (r0, h - 0.02), (r0, 0.02)]
    b.lathe(rubber, prof, at, 36)
    b.lathe(hub, [(0, 0.06), (r0 + 0.005, 0.06), (r0 + 0.005, 0.14), (0, 0.14)], at, 24)


def workshop():
    """A mechanic's corner: floor, back and left walls, a tool board, a workbench with a vice and a toolbox, tyres, an
    oil drum and a low steel stand in the middle for a cut-open engine (its top: the catalogue's "stand"). Open to -Y."""
    b = Build()
    wall, floor = main("workshop", 0.8), mat("shop_floor", "9A9C98", 0.85)
    stain, steel, dark = mat("oil_stain", "5F625F", 0.5), mat("tool_steel", "C9CED3", 0.3, 0.8), mat("stand_dark", "2E3236", 0.5, 0.4)
    yellow, board = mat("hazard_yellow", "F2B21F", 0.5), mat("tool_board", "B98A55", 0.75)
    bench, red, rubber = mat("bench_wood", "8A5A34", 0.65), mat("toolbox_red", "C9402F", 0.4), mat("tyre_rubber", "2A2A2C", 0.8)
    # floor and walls
    b.box(floor, -3.0, 3.0, -0.4, 3.0, -0.03, 0.012, 0.01)  # a little over the place's ground: no flicker
    b.lathe(stain, [(0, 0.013), (0.45, 0.013), (0.45, 0.016), (0, 0.016)], (0.6, 1.25, 0), 40)
    b.box(wall, -3.0, 3.0, 3.0, 3.15, 0.0, 3.2, 0.01)
    b.box(wall, -3.15, -3.0, -0.4, 3.15, 0.0, 3.2, 0.01)
    b.box(mat("wall_base", "6E5A4A", 0.8), -3.0, 3.0, 2.98, 3.0, 0.0, 0.35, 0.0)
    # tool board with tools hanging on it
    b.box(board, -2.75, -0.55, 2.95, 2.98, 1.15, 2.35, 0.01)
    for k, x in enumerate((-2.55, -2.38, -2.21, -2.04)):  # spanners, smallest first
        ln = 0.26 + 0.05 * k
        b.box(steel, x - 0.016, x + 0.016, 2.92, 2.95, 1.95 - ln, 1.95, 0.006)
        b.box(steel, x - 0.04, x + 0.04, 2.92, 2.95, 1.95, 2.02, 0.01)  # the spanner's head
    b.box(red, -1.80, -1.74, 2.92, 2.95, 1.45, 1.95, 0.01)  # hammer handle
    b.box(steel, -1.86, -1.68, 2.91, 2.95, 1.95, 2.03, 0.012)  # hammer head
    for x, c in ((-1.45, "2F7FC1"), (-1.30, "F2B21F"), (-1.15, "2E8B57")):  # screwdrivers
        b.box(mat(f"grip_{c}", c, 0.5), x - 0.025, x + 0.025, 2.92, 2.95, 1.85, 2.05, 0.012)
        b.box(steel, x - 0.007, x + 0.007, 2.925, 2.945, 1.62, 1.85, 0.003)
    b.box(mat("saw_blade", "DDE3E8", 0.3, 0.7), -0.95, -0.62, 2.92, 2.945, 1.55, 1.70, 0.004)
    b.box(bench, -1.00, -0.92, 2.92, 2.95, 1.70, 1.80, 0.01)
    # workbench, vice and toolbox
    b.box(bench, -2.85, -0.45, 2.25, 2.92, 0.86, 0.94, 0.012)
    for x in (-2.75, -0.55):
        for y in (2.33, 2.84):
            b.box(bench, x - 0.04, x + 0.04, y - 0.04, y + 0.04, 0.0, 0.86, 0.006)
    b.box(bench, -2.79, -0.51, 2.30, 2.88, 0.22, 0.26, 0.008)  # lower shelf
    b.box(mat("vice_blue", "2F5E8C", 0.4, 0.5), -2.70, -2.40, 2.28, 2.48, 0.94, 1.10, 0.012)
    b.box(steel, -2.68, -2.42, 2.22, 2.28, 0.96, 1.08, 0.008)
    b.rod(steel, (-2.55, 2.20, 1.02), (-2.55, 2.10, 1.02), 0.012, seg=10)
    b.rod(steel, (-2.68, 2.10, 1.02), (-2.42, 2.10, 1.02), 0.012, seg=10)
    b.box(red, -1.55, -0.95, 2.45, 2.80, 0.94, 1.20, 0.02)
    b.box(mat("toolbox_lid", "A8322A", 0.4), -1.57, -0.93, 2.43, 2.82, 1.20, 1.25, 0.015)
    b.rod(steel, (-1.38, 2.62, 1.31), (-1.12, 2.62, 1.31), 0.014, seg=10)
    # tyres: a stack and one leaning on the wall
    for k in range(3):
        tyre(b, rubber, steel, (2.35, 2.35, 0.20 * k))
    b.rod(rubber, (1.55, 2.86, 0.33), (1.55, 2.66, 0.33), 0.33, seg=36, bevel=0.03)
    b.rod(steel, (1.55, 2.86, 0.33), (1.55, 2.62, 0.33), 0.205, seg=24)
    # oil drum
    b.lathe(mat("drum_blue", "2F7FC1", 0.4, 0.3), [(0, 0), (0.29, 0), (0.30, 0.02), (0.29, 0.30), (0.30, 0.32), (0.29, 0.58), (0.30, 0.60), (0.29, 0.86), (0.28, 0.88), (0, 0.88)], (2.45, 1.10, 0), 32)
    # the engine stand: a low steel frame with yellow edges
    b.box(dark, -0.45, 1.65, 0.85, 1.65, 0.0, 0.18, 0.02)
    for x0, x1, y0, y1 in ((-0.50, 1.70, 0.80, 0.88), (-0.50, 1.70, 1.62, 1.70), (-0.50, -0.42, 0.80, 1.70), (1.62, 1.70, 0.80, 1.70)):
        b.box(yellow, x0, x1, y0, y1, 0.0, 0.22, 0.01)
    # a hanging tube light
    b.box(mat("tube_light", "FFF6DC", 0.3), -1.9, -0.7, 2.86, 2.94, 2.75, 2.80, 0.01)
    b.done("workshop")
    save("workshop")


MAKERS = {"bucket": bucket, "pot": pot, "hand-pump": hand_pump, "tap": tap, "pipe": pipe, "pipe-bend": pipe_bend, "water-tank": water_tank, "ladder": ladder, "shovel": shovel, "hammer": hammer, "barrel": barrel, "cone": cone, "sign-board": sign_board,
          "table": table, "chair": chair, "sofa": sofa, "shelf": shelf, "bed": bed, "stove": stove, "fridge": fridge, "ceiling-fan": ceiling_fan, "lamp": lamp, "window-frame": window_frame, "workshop": workshop}
# held: how people hold it (cast.py); grip: metres from its z = 0 to the hand
INFO = {n: {"group": "things", "colours": c.split(), **more} for n, c, more in (
    ("bucket", "2F7FC1 D8432F 2E8B57", {"held": "hang", "grip": 0.456}), ("pot", "D3D8DC DBA445 C4703A", {"held": "arms", "grip": 0.17}), ("hand-pump", "2E7DB5 2E8B57 C9402F", {"swing": {"axis": "x", "closed": -9, "open": 21, "hinge": [0, 0.06, 1.2], "rest": -16.1}, "held": "handle", "spout": [0, -0.44, 0.74]}), ("tap", "C9402F 2F7FC1", {}),
    ("pipe", "2F7FC1 F4F1EA 8F979E", {"held": "arms", "grip": 0.065}), ("pipe-bend", "2F7FC1 F4F1EA 8F979E", {"held": "arms", "grip": 0.10}), ("water-tank", "", {}), ("ladder", "C9974F 9AA3AB D8432F", {}),
    ("shovel", "C9402F 2F7FC1 F2B21F", {"held": "pole", "grip": 1.13}), ("hammer", "C9402F 2F7FC1 F2B21F", {"held": "tool", "grip": 0.055}), ("barrel", "2F7FC1 C9402F 2E8B57", {}), ("cone", "F26A21", {}), ("sign-board", "F7F3E8 2E8B57 F7C531", {}),
    ("table", "C48A4E F4F1EA 8A5A34", {}), ("chair", "C9402F 2F7FC1 F4F1EA", {}), ("sofa", "3F8F8A D8734A 5B6FA8", {}), ("shelf", "B5763F F4F1EA 5B4636", {}), ("bed", "3E8EC4 D8734A 7BAF6A", {}), ("stove", "C9402F 20262B", {}),
    ("fridge", "C9402F DDE3E8 3E6FB0", {}), ("ceiling-fan", "F4F1EA 8A5A34 5B6FA8", {"hangs": True}), ("lamp", "FFE2A8 E88F6A 9CC3C9", {}), ("window-frame", "8A5A34 F4F1EA 2F7F86", {}),
    # stand: the top of the engine stand, where a cut-open engine (kit.engine, at its guide's scale) is put
    ("workshop", "D9D2BF 7FA7C0 E8C872", {"stand": [0.6, 1.0, 0.22]}),
)}
