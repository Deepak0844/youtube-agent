"""What an Indian street is made of. A material called main_* is the one a film may recolour; its last word (plaster,
bark, leaves ...) names the surface the film kit gives it."""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

from common import Build, add_ball, finish, mat, melt, save

V = Vector


def window(b, x, y, z, w=1.1, h=1.15, bars=True):
    """A wooden window in a wall that faces -Y at y, with a grill and a sunshade above."""
    frame, glass, grill = mat("window_wood", "6B4226", 0.5), mat("glass", "2F5873", 0.12), mat("grill", "EFE9DA", 0.4)
    b.box(glass, x - w / 2, x + w / 2, y - 0.02, y + 0.03, z, z + h, 0)
    for x0, x1, z0, z1 in ((x - w / 2 - 0.07, x - w / 2, z - 0.07, z + h + 0.07), (x + w / 2, x + w / 2 + 0.07, z - 0.07, z + h + 0.07), (x - w / 2, x + w / 2, z - 0.07, z), (x - w / 2, x + w / 2, z + h, z + h + 0.07), (x - 0.025, x + 0.025, z, z + h)):
        b.box(frame, x0, x1, y - 0.07, y + 0.05, z0, z1, 0.01)
    if bars:
        for i in range(1, 8):
            if i != 4:
                b.rod(grill, (x - w / 2 + i * w / 8, y - 0.10, z), (x - w / 2 + i * w / 8, y - 0.10, z + h), 0.011, seg=8)
        for k in (0.0, 0.33, 0.66, 1.0):
            b.rod(grill, (x - w / 2, y - 0.10, z + h * k), (x + w / 2, y - 0.10, z + h * k), 0.013, seg=8)
    b.box(mat("trim_concrete", "FFF4E0", 0.8), x - w / 2 - 0.22, x + w / 2 + 0.22, y - 0.5, y, z + h + 0.16, z + h + 0.24, 0.012)
    b.box(mat("trim_concrete", "FFF4E0", 0.8), x - w / 2 - 0.12, x + w / 2 + 0.12, y - 0.13, y, z - 0.15, z - 0.07, 0.012)


def door(b, x, y, colour):
    frame, leaf, panel = mat("door_wood", "5A3520", 0.5), mat("door", colour, 0.45), mat("door_panel", "%02X%02X%02X" % tuple(int(int(colour[i:i + 2], 16) * 0.82) for i in (0, 2, 4)), 0.45)
    b.box(frame, x - 0.6, x + 0.6, y - 0.07, y + 0.05, 0.15, 2.38, 0.015)
    b.box(leaf, x - 0.49, x + 0.49, y - 0.10, y, 0.16, 2.28, 0.012)
    for z in (0.32, 1.30):
        for s in (-1, 1):
            b.box(panel, x + s * 0.24 - 0.17, x + s * 0.24 + 0.17, y - 0.125, y - 0.06, z, z + 0.82, 0.015)
    b.ball(mat("brass", "D9A93A", 0.3, 0.9), (x + 0.40, y - 0.15, 1.22), 0.035, 2)


def tank(b, x, y, z):
    black = mat("tank", "20262B", 0.5)
    for s in ((-0.35, -0.35), (0.35, -0.35), (-0.35, 0.35), (0.35, 0.35)):
        b.box(mat("trim_concrete", "FFF4E0", 0.8), x + s[0] - 0.09, x + s[0] + 0.09, y + s[1] - 0.09, y + s[1] + 0.09, z, z + 0.35, 0.01)
    b.rod(black, (x, y, z + 0.35), (x, y, z + 1.42), 0.56, seg=28, bevel=0.09)
    for k in range(4):
        b.rod(black, (x, y, z + 0.53 + k * 0.21), (x, y, z + 0.58 + k * 0.21), 0.585, seg=28, bevel=0.015)
    b.rod(black, (x, y, z + 1.40), (x, y, z + 1.54), 0.24, seg=20, bevel=0.03)


def shell(b, w, d, floors, base="8C5A44"):
    """Walls, floor bands, roof edge. Returns the roof height."""
    wall, trim = mat("main_plaster", "F2A65A", 0.85), mat("trim_concrete", "FFF4E0", 0.8)
    h = 3.1 * floors
    b.box(wall, -w / 2, w / 2, 0, d, 0, h, 0.02)
    b.box(mat("plinth_concrete", base, 0.85), -w / 2 - 0.05, w / 2 + 0.05, -0.05, d + 0.05, 0, 0.42, 0.015)
    for k in range(1, floors + 1):
        b.box(trim, -w / 2 - 0.10, w / 2 + 0.10, -0.12, d + 0.10, 3.1 * k - 0.10, 3.1 * k + 0.06, 0.015)
    for x0, x1, y0, y1 in ((-w / 2, w / 2, 0, 0.14), (-w / 2, w / 2, d - 0.14, d), (-w / 2, -w / 2 + 0.14, 0, d), (w / 2 - 0.14, w / 2, 0, d)):
        b.box(wall, x0, x1, y0, y1, h, h + 0.72, 0.01)
        b.box(trim, x0 - 0.04, x1 + 0.04, y0 - 0.04, y1 + 0.04, h + 0.70, h + 0.79, 0.012)
    return h


def pipe(b, x, y, z0, z1):
    m = mat("drain_pipe", "D8D2C4", 0.5)
    b.rod(m, (x, y, z0), (x, y, z1), 0.05, seg=12)
    for k in range(int((z1 - z0) / 1.5) + 1):
        b.rod(m, (x, y, z0 + k * 1.5), (x, y, z0 + k * 1.5 + 0.09), 0.066, seg=12)


def house_a():
    """Two floors, a balcony with white rails, a water tank on the roof."""
    b, w = Build(), 5.8
    h = shell(b, w, 5.0, 2)
    door(b, -1.25, 0, "2C8C88")
    trim, rail = mat("trim_concrete", "FFF4E0", 0.8), mat("rail", "FFFFFF", 0.45)
    b.box(trim, -2.25, -0.25, -0.85, 0, 2.56, 2.66, 0.012)
    for k in range(2):
        b.box(mat("step_concrete", "BDB4A4", 0.85), -2.05 + k * 0.12, -0.45 - k * 0.12, -0.75 + k * 0.32, 0, 0, 0.09 + k * 0.08, 0.012)
    window(b, 1.35, 0, 1.0, 1.3, 1.2)
    b.box(trim, -2.75, 0.75, -1.05, 0, 3.02, 3.18, 0.015)
    for i in range(16):
        b.rod(rail, (-2.68 + i * 3.36 / 15, -0.98, 3.18), (-2.68 + i * 3.36 / 15, -0.98, 4.05), 0.022, seg=8)
    for x in (-2.68, 0.68):
        for k in range(1, 4):
            b.rod(rail, (x, -0.98 + k * 0.245, 3.18), (x, -0.98 + k * 0.245, 4.05), 0.022, seg=8)
        b.box(mat("rail_wood", "7A4A2B", 0.5), x - 0.045, x + 0.045, -1.03, 0, 4.04, 4.12, 0.012)
    b.box(mat("rail_wood", "7A4A2B", 0.5), -2.74, 0.74, -1.03, -0.93, 4.04, 4.12, 0.012)
    window(b, -1.75, 0, 4.0, 1.05, 1.15)
    b.box(mat("door_wood", "5A3520", 0.5), -0.72, 0.22, -0.05, 0.05, 3.18, 5.28, 0.012)
    b.box(mat("door", "2C8C88", 0.45), -0.63, 0.13, -0.08, 0, 3.18, 5.2, 0.01)
    window(b, 1.85, 0, 4.0, 1.2, 1.15)
    tank(b, 1.7, 1.5, h + 0.02)
    pipe(b, 2.76, -0.07, 0.3, h)
    b.done("house")
    save("house-a")


def house_b():
    """Two floors, a porch on pillars, a stair room on the roof, a plant on the sill."""
    b, w = Build(), 5.4
    h = shell(b, w, 5.0, 2, "5E6B73")
    wall, trim = mat("main_plaster", "F2A65A", 0.85), mat("trim_concrete", "FFF4E0", 0.8)
    door(b, 1.15, 0, "9A3F2A")
    b.box(trim, 0.0, 2.75, -1.35, 0, 2.62, 2.82, 0.015)
    for x in (0.16, 2.59):
        b.box(trim, x - 0.11, x + 0.11, -1.28, -1.06, 0.12, 2.62, 0.02)
        b.box(mat("plinth_concrete", "5E6B73", 0.85), x - 0.15, x + 0.15, -1.32, -1.02, 0, 0.5, 0.015)
    b.box(mat("step_concrete", "BDB4A4", 0.85), 0.0, 2.75, -1.35, 0, 0, 0.14, 0.015)
    window(b, -1.35, 0, 1.0, 1.5, 1.2)
    window(b, -1.35, 0, 4.05, 1.5, 1.15)
    window(b, 1.35, 0, 4.05, 1.3, 1.15)
    for k in range(5):  # pierced blocks over the porch
        b.box(trim, 0.15 + k * 0.50, 0.50 + k * 0.50, -1.30, -1.20, 2.82, 3.30, 0.012)
    b.box(trim, 0.0, 2.75, -1.33, -1.17, 3.28, 3.36, 0.012)
    b.box(wall, -2.55, -0.45, 1.6, 3.9, h, h + 2.3, 0.02)
    b.box(trim, -2.72, -0.28, 1.40, 4.05, h + 2.26, h + 2.42, 0.015)
    tank(b, 1.55, 2.2, h + 0.02)
    pipe(b, -2.58, -0.07, 0.3, h)
    pot, green = mat("pot", "C4593A", 0.7), mat("pot_leaves", "3F9142", 0.6)
    for x in (-1.75, -1.35, -0.95):
        b.rod(pot, (x, -0.27, 3.92), (x, -0.27, 4.10), 0.075, 0.10, 14)
        b.ball(green, (x, -0.27, 4.20), (0.14, 0.13, 0.13), 2)
    b.done("house")
    save("house-b")


def wall():
    """Three metres of compound wall; its back is at y = 0.2."""
    b = Build()
    b.box(mat("main_plaster", "E8D9BE", 0.9), -1.5, 1.5, 0, 0.18, 0, 1.12, 0.012)
    b.box(mat("cap_concrete", "B5573B", 0.8), -1.5, 1.5, -0.05, 0.23, 1.12, 1.21, 0.015)
    for x in (-0.75, 0.0, 0.75):
        for z in (0.42, 0.72):
            b.box(mat("wall_hole", "6E6455", 0.9), x - 0.17, x + 0.17, -0.012, 0.05, z, z + 0.2, 0.01)
    b.done("wall")
    save("wall")


def crown(name, blobs, colour, faces, seed, leaf=0.085, leaves=900):
    """A leafy crown: soft lumps with real leaves standing out of them."""
    rnd = random.Random(seed)
    bm = bmesh.new()
    for at, r in blobs:
        c = V(at)
        for v in add_ball(bm, c, (r, r, r * 0.88), None, 4):
            d = v.co - c
            v.co = c + d * (1 + 0.16 * noise.fractal(d / r * 2.6 + c * 3.1, 1.0, 2.0, 3))
    o = melt(finish(name, bm, mat("crown_leaves", colour, 0.75)), 0.085, 1, faces)
    polys = [p for p in o.data.polygons if p.area > 1e-5]
    verts, quads = [], []
    for p in rnd.choices(polys, [p.area for p in polys], k=leaves):
        n = (V(p.normal) + V((rnd.uniform(-0.5, 0.5), rnd.uniform(-0.5, 0.5), rnd.uniform(-0.3, 0.6)))).normalized()
        side = n.orthogonal().normalized()
        side.rotate(Matrix.Rotation(rnd.uniform(0, math.tau), 3, n))
        up = n.cross(side)
        c, s = V(p.center) + n * 0.01, leaf * rnd.uniform(0.7, 1.25)
        k = len(verts)
        verts += [c - up * s * 0.2, c + side * s * 0.45 + up * s * 0.6 + n * s * 0.35, c + up * s * 1.6 + n * s * 0.55, c - side * s * 0.45 + up * s * 0.6 + n * s * 0.35]
        quads.append((k, k + 1, k + 2, k + 3))
    b = Build()
    half = len(quads) // 2
    for m, part in ((mat("leaf_light", "%02X%02X%02X" % tuple(min(255, int(int(colour[i:i + 2], 16) * 1.22 + 10)) for i in (0, 2, 4)), 0.6), quads[:half]), (mat("leaf_dark", colour, 0.6), quads[half:])):
        used = sorted({i for q in part for i in q})
        where = {v: i for i, v in enumerate(used)}
        b.mesh(m, [verts[i] for i in used], [tuple(where[i] for i in q) for q in part])
    b.done("leaf")


def neem():
    """A round street tree, about 5.4 m."""
    b, bark = Build(), mat("trunk_bark", "76563A", 0.9)
    b.loft(bark, [(0, 0, -0.1), (0.02, 0, 0.25), (0.07, 0.02, 1.2), (0.02, 0, 2.2), (0, 0.02, 3.2)], [0.30, 0.20, 0.155, 0.14, 0.09], 16)
    for a, up, out in ((0.4, 3.3, 1.0), (2.4, 3.5, 1.05), (4.3, 3.2, 1.0), (5.5, 3.9, 0.6)):
        c, s = math.cos(a), math.sin(a)
        b.loft(bark, [(0.04, 0, 1.75), (c * out * 0.45, s * out * 0.45, 2.45), (c * out, s * out, up)], [0.10, 0.075, 0.045], 10)
    b.done("trunk")
    blobs = [((1.15 * math.cos(i * 1.047 + 0.3), 1.10 * math.sin(i * 1.047 + 0.3), 3.35 + 0.22 * math.sin(i * 2.2)), 0.98) for i in range(6)]
    blobs += [((0.62 * math.cos(i * 1.57 + 0.8), 0.6 * math.sin(i * 1.57 + 0.8), 4.22 + 0.12 * (i % 2)), 0.88) for i in range(4)] + [((0.05, 0, 4.72), 0.72), ((0, 0, 3.4), 1.05)]
    crown("crown", blobs, "4E9A34", 9000, 4, 0.10, 1500)
    save("neem")


def bush():
    crown("crown", [((0, 0, 0.30), 0.42), ((0.34, 0.05, 0.25), 0.32), ((-0.33, 0.02, 0.27), 0.34), ((0.05, 0.02, 0.50), 0.30)], "4E9A34", 2200, 9, 0.06, 420)
    save("bush")


def coconut():
    """About 8 m, leaning to the right."""
    rnd = random.Random(3)
    b, bark = Build(), mat("trunk_bark", "9C8464", 0.9)
    h, lean = 7.2, 0.95
    way = lambda u: V((lean * u ** 1.7, 0.05 * math.sin(u * 3), h * u))
    b.loft(bark, [way(i / 14) for i in range(15)], [0.15 + 0.12 * (1 - i / 14) ** 5 - 0.035 * i / 14 + 0.010 * (i % 2) for i in range(15)], 14)
    top = way(1.0)
    for i in range(7):
        a = i * 0.9
        b.ball(mat("nut", "8FA83E" if i % 2 else "B98B3A", 0.5), top + V((0.21 * math.cos(a), 0.21 * math.sin(a), -0.20 - 0.07 * (i % 3))), (0.125, 0.125, 0.155), 2)
    greens = [mat("frond_a", "4C9E3A", 0.55), mat("frond_b", "67B647", 0.55), mat("frond_c", "39843A", 0.55)]
    rib = mat("rib", "A9B456", 0.6)
    for i in range(19):
        a = i * 2.39996
        rise, length = 1.02 - 0.088 * i + rnd.uniform(-0.08, 0.08), 2.75 + rnd.uniform(-0.25, 0.3)
        d = V((math.cos(a), math.sin(a), 0))
        side = V((-d.y, d.x, 0))
        at = lambda u: top + d * (length * u * (1 - 0.18 * u)) + V((0, 0, length * (rise * u - 1.12 * u * u)))
        verts, tris, n = [], [], 26
        for k in range(1, n + 1):
            u = k / (n + 0.5)
            wide = 0.60 * math.sin(math.pi * min(1.0, u * 0.86 + 0.12)) ** 0.75
            p, q = at(u), at(min(1.0, u + 0.030))
            for s in (-1, 1):
                z = len(verts)
                mid = p.lerp(q, 0.5) + side * s * wide * 0.55 + d * 0.10 + V((0, 0, -0.05 * wide))
                verts += [p, q, mid + (q - p) * 0.35, p + side * s * wide + d * 0.24 + V((0, 0, -0.36 * wide - 0.04))]
                tris += [(z, z + 1, z + 2), (z, z + 2, z + 3)]
        b.mesh(greens[i % 3], verts, tris)
        b.loft(rib, [at(u) for u in (0, 0.25, 0.5, 0.75, 0.98)], [0.034, 0.028, 0.021, 0.014, 0.006], 6)
    b.done("palm")
    save("coconut")


def auto():
    """The three-wheeler. Its front looks to -Y; it is 2.65 m long."""
    b = Build()
    body, yellow, black, glass = mat("main_paint", "1F8A4C", 0.32), mat("hood_paint", "FFC928", 0.38), mat("rubber", "1B1B1D", 0.8), mat("glass_clear", "A9D3E6", 0.08)
    chrome, seat = mat("chrome", "C9CED3", 0.25, 0.8), mat("seat", "7A2E22", 0.6)
    # seen from its left: x here is along the car (front is -), turned round at the end
    lower = [(-1.28, 0.42), (-1.36, 0.62), (-1.22, 0.98), (-0.98, 1.06), (-0.64, 1.02), (-0.56, 0.46), (0.28, 0.44), (0.36, 0.98), (1.22, 0.98), (1.30, 0.86), (1.28, 0.40), (1.12, 0.30), (-1.10, 0.30)]
    b.prism(body, lower, -0.60, 0.60, 0.045)
    b.prism(yellow, [(-0.96, 1.62), (-0.74, 1.79), (-0.30, 1.86), (0.70, 1.86), (1.14, 1.80), (1.30, 1.62), (1.34, 0.99), (1.20, 0.99), (1.14, 1.60), (1.00, 1.70), (-0.60, 1.70), (-0.86, 1.56)], -0.64, 0.64, 0.03)
    for s in (-1, 1):
        b.loft(yellow, [(-0.97, s * 0.57, 1.02), (-0.84, s * 0.58, 1.62)], [0.028, 0.028], 10)
        b.loft(yellow, [(0.34, s * 0.60, 0.95), (0.34, s * 0.60, 1.74)], [0.028, 0.028], 10)
        b.prism(yellow, [(0.62, 0.98), (1.24, 0.98), (1.18, 1.66), (0.66, 1.72)], s * 0.60 - 0.02, s * 0.60 + 0.02, 0.012)
        b.prism(mat("glass", "2F5873", 0.12), [(0.76, 1.16), (1.08, 1.16), (1.04, 1.52), (0.79, 1.54)], s * 0.615 - 0.02, s * 0.615 + 0.02, 0.01)
    b.prism(glass, [(-0.985, 1.05), (-0.955, 1.05), (-0.825, 1.62), (-0.855, 1.62)], -0.55, 0.55, 0.004)
    b.box(seat, 0.62, 1.14, -0.54, 0.54, 0.66, 0.84, 0.05)
    b.box(seat, 1.02, 1.17, -0.54, 0.54, 0.80, 1.40, 0.05)
    b.box(seat, -0.22, 0.16, -0.30, 0.30, 0.72, 0.84, 0.04)
    b.rod(black, (-0.02, 0, 0.44), (-0.02, 0, 0.74), 0.07)
    b.rod(black, (-0.80, 0, 0.95), (-0.66, 0, 1.20), 0.025)
    b.rod(black, (-0.66, -0.30, 1.20), (-0.66, 0.30, 1.20), 0.022)
    b.ball(chrome, (-1.295, 0, 0.82), (0.07, 0.13, 0.13), 3)
    b.ball(mat("headlight", "FFF6D6", 0.15), (-1.325, 0, 0.82), (0.055, 0.105, 0.105), 3)
    for s in (-1, 1):
        b.ball(mat("signal", "FF8A1F", 0.3), (-1.20, s * 0.42, 0.86), 0.045, 2)
        b.ball(mat("tail", "D3261E", 0.3), (1.31, s * 0.46, 0.72), (0.03, 0.06, 0.08), 2)
    b.prism(body, [(-1.46, 0.50), (-1.36, 0.60), (-1.10, 0.62), (-0.86, 0.52), (-0.90, 0.46), (-1.12, 0.55), (-1.34, 0.53)], -0.13, 0.13, 0.015)
    b.box(black, 1.26, 1.36, -0.55, 0.55, 0.34, 0.46, 0.02)
    b.box(chrome, -0.50, 0.26, -0.625, -0.60, 0.36, 0.42, 0.008)
    b.box(chrome, -0.50, 0.26, 0.60, 0.625, 0.36, 0.42, 0.008)
    wheels = [(-1.12, 0.0), (0.82, -0.52), (0.82, 0.52)]
    objs = b.done("auto")
    for i, (x, y) in enumerate(wheels):
        w = Build()
        wheel(w, 0.225, 0.11)
        objs += w.done(f"wheel{i}")
        for o in objs[-3:]:
            o.location = (x, y, 0.225)
    turn_front(objs)
    save("auto")


def wheel(b, r, wide):
    """A wheel round the Y axis, at the origin."""
    b.rod(mat("rubber", "1B1B1D", 0.8), (0, -wide / 2, 0), (0, wide / 2, 0), r, seg=32, bevel=min(0.03, wide * 0.3))
    b.rod(mat("rim", "D5D8DB", 0.35, 0.4), (0, -wide / 2 - 0.006, 0), (0, wide / 2 + 0.006, 0), r * 0.60, seg=28, bevel=0.008)
    for s in (-1, 1):
        for i in range(5):
            a = math.tau * i / 5
            b.ball(mat("rim_dark", "5A6066", 0.5), (r * 0.37 * math.cos(a), s * (wide / 2 + 0.006), r * 0.37 * math.sin(a)), (r * 0.10, 0.006, r * 0.10), 2)
    b.rod(mat("rim_dark", "5A6066", 0.5), (0, -wide / 2 - 0.016, 0), (0, wide / 2 + 0.016, 0), r * 0.16, seg=14, bevel=0.005)


def turn_front(objs):
    """From "front is -X", as a side view is drawn, to "front is -Y"."""
    r = Matrix.Rotation(math.radians(90), 4, "Z")
    for o in objs:
        o.data.transform(r)
        o.location = r @ o.location


def light_pole():
    b, steel = Build(), mat("pole_paint", "4F6B5F", 0.5)
    b.rod(steel, (0, 0, 0), (0, 0, 0.5), 0.12, 0.10, 18, 0.015)
    b.loft(steel, [(0, 0, 0.4), (0, 0, 5.0), (0, -0.10, 5.65), (0, -0.48, 5.95), (0, -1.15, 6.0)], [0.075, 0.055, 0.050, 0.045, 0.042], 14)
    b.loft(steel, [(0, -0.98, 6.0), (0, -1.2, 6.01), (0, -1.62, 5.98)], [(0.09, 0.045), (0.15, 0.06), (0.10, 0.035)], 16, (1, 0, 0), 2.6)
    b.ball(mat("lamp", "FFF3D0", 0.3), (0, -1.32, 5.945), (0.115, 0.22, 0.035), 3)
    b.done("pole")
    save("light-pole")


MAKERS = {"house-a": house_a, "house-b": house_b, "wall": wall, "neem": neem, "bush": bush, "coconut": coconut, "auto": auto, "light-pole": light_pole}
