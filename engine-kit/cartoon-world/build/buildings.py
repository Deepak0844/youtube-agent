"""Houses that open, a village house, a shop, a block of flats and a hut. Their fronts face -Y, at y = 0."""
import math
import random

from mathutils import Matrix, Vector

from common import Build, mat, save
from street import door, pipe, tank, window

V = Vector
FLOOR = 3.1
THICK = 0.18


def trim():
    return mat("trim_concrete", "FFF4E0", 0.8)


def hollow(b, f, colour, w, d, floors, base, split, floor_colour="C98B5E"):
    """A house with rooms. `b` is what stays and `f` the front that swings open. `split` is where the wall between the
    rooms stands. Returns the height of the roof."""
    wall, inside = mat("main_plaster", colour, 0.85), mat("inside_plaster", "FBF1DE", 0.85)
    tiles, skirting = mat("floor_tile", floor_colour, 0.45), mat("skirting", "8A5A3C", 0.6)
    x, h, t = w / 2, FLOOR * floors, THICK
    for s in (-1, 1):
        b.box(wall, min(s * x, s * (x - t)), max(s * x, s * (x - t)), t, d, 0, h, 0.01)
        b.box(inside, min(s * (x - t), s * (x - t - 0.02)), max(s * (x - t), s * (x - t - 0.02)), t + 0.01, d - t, 0.02, h - 0.1, 0)
    b.box(wall, -x, x, d - t, d, 0, h, 0.01)
    b.box(inside, -x + t, x - t, d - t - 0.02, d - t, 0.02, h - 0.1, 0)
    b.box(mat("plinth_concrete", base, 0.85), -x - 0.05, x + 0.05, t, d + 0.05, 0, 0.20, 0.012)
    for k in range(floors + 1):
        z = FLOOR * k
        if k:
            b.box(trim(), -x - 0.10, x + 0.10, -0.12 if k == floors else t, d + 0.10, z - 0.12, z + 0.06, 0.012)
        if k < floors:
            b.box(tiles, -x + t, x - t, t, d - t, z + 0.06 if k else 0.18, z + 0.09 if k else 0.22, 0)
            floor = z + (0.09 if k else 0.22)
            b.box(skirting, -x + t, x - t, d - t - 0.04, d - t - 0.015, floor, floor + 0.12, 0.004)
            b.box(inside, split - 0.06, split + 0.06, t + 0.02, d - 1.35, floor, z + FLOOR - 0.1, 0.005)  # between the rooms, with a way through at the back
            b.box(inside, split - 0.06, split + 0.06, d - 1.36, d - t, floor + 2.1, z + FLOOR - 0.1, 0.005)
            for wx in ((-x + t + split) / 2, (split + x - t) / 2):  # a window in the back wall, light behind it
                b.box(mat("window_wood", "6B4226", 0.5), wx - 0.50, wx + 0.50, d - t - 0.06, d - t, floor + 1.0, floor + 2.05, 0.01)
                for q in (-1, 1):
                    b.box(mat("sky_glass", "BFE3F5", 0.2), wx + q * 0.225 - 0.20, wx + q * 0.225 + 0.20, d - t - 0.075, d - t, floor + 1.07, floor + 1.98, 0)
    for x0, x1, y0, y1 in ((-x, x, 0, 0.14), (-x, x, d - 0.14, d), (-x, -x + 0.14, 0, d), (x - 0.14, x, 0, d)):
        b.box(wall, x0, x1, y0, y1, h, h + 0.72, 0.01)
        b.box(trim(), x0 - 0.04, x1 + 0.04, y0 - 0.04, y1 + 0.04, h + 0.70, h + 0.79, 0.012)
    # the front
    f.box(wall, -x, x, 0, t, 0, h - 0.13, 0.01)
    f.box(inside, -x + t, x - t, t, t + 0.015, 0.05, h - 0.15, 0)
    f.box(mat("plinth_concrete", base, 0.85), -x - 0.05, x + 0.05, -0.05, t, 0, 0.42, 0.012)
    for k in range(1, floors):
        f.box(trim(), -x - 0.10, x + 0.10, -0.12, t, FLOOR * k - 0.10, FLOOR * k + 0.06, 0.012)
    return h


def rails(f, x0, x1, out, z, m, top, n):
    """A balcony's rails round three sides, standing at height z."""
    for i in range(n + 1):
        f.rod(m, (x0 + (x1 - x0) * i / n, -out, z), (x0 + (x1 - x0) * i / n, -out, z + 0.87), 0.022, seg=8)
    for x in (x0, x1):
        for k in range(1, 4):
            f.rod(m, (x, -out + k * out / 4, z), (x, -out + k * out / 4, z + 0.87), 0.022, seg=8)
        f.box(top, x - 0.045, x + 0.045, -out - 0.05, 0, z + 0.86, z + 0.94, 0.012)
    f.box(top, x0 - 0.06, x1 + 0.06, -out - 0.05, -out + 0.05, z + 0.86, z + 0.94, 0.012)


def house_a():
    """Two floors, a balcony with white rails, a water tank on the roof. Four rooms behind a front that opens."""
    b, f, w, d = Build(), Build(), 5.8, 5.0
    h = hollow(b, f, "F2A65A", w, d, 2, "8C5A44", 0.15)
    door(f, -1.25, 0, "2C8C88")
    f.box(trim(), -2.25, -0.25, -0.85, 0, 2.56, 2.66, 0.012)
    for k in range(2):
        f.box(mat("step_concrete", "BDB4A4", 0.85), -2.05 + k * 0.12, -0.45 - k * 0.12, -0.75 + k * 0.32, 0, 0, 0.09 + k * 0.08, 0.012)
    window(f, 1.35, 0, 1.0, 1.3, 1.2)
    f.box(trim(), -2.75, 0.75, -1.05, 0, 3.02, 3.18, 0.015)
    rails(f, -2.68, 0.68, 0.98, 3.18, mat("rail", "FFFFFF", 0.45), mat("rail_wood", "7A4A2B", 0.5), 15)
    window(f, -1.75, 0, 4.0, 1.05, 1.15)
    f.box(mat("door_wood", "5A3520", 0.5), -0.72, 0.22, -0.05, 0.05, 3.18, 5.28, 0.012)
    f.box(mat("door", "2C8C88", 0.45), -0.63, 0.13, -0.08, 0, 3.18, 5.2, 0.01)
    window(f, 1.85, 0, 4.0, 1.2, 1.15)
    tank(b, 1.7, 1.5, h + 0.02)
    pipe(b, 2.96, 0.3, 0.3, h)
    b.done("house")
    f.done("open_front", (-w / 2, 0, 0))
    save("house-a")


def house_c():
    """A newer house: wide windows, a stone strip, a glass balcony over the porch. Four rooms behind a front that opens."""
    b, f, w, d = Build(), Build(), 6.6, 5.4
    h = hollow(b, f, "F3EEE4", w, d, 2, "5B5F66", -0.35, "B9A48A")
    stone, wood, glass = mat("stone", "8B6F5C", 0.85), mat("slat_wood", "A9683A", 0.6), mat("glass", "2F5873", 0.12)
    grey, steel = mat("frame", "3F444B", 0.5), mat("rail", "D9DEE2", 0.35)
    rnd = random.Random(1)
    f.box(stone, -3.28, -2.05, -0.14, 0, 0.0, h - 0.14, 0.01)
    for i in range(20):  # the strip's stones
        for k in range(3):
            z = 0.04 + i * 0.302
            x0 = -3.27 + k * 0.405 + (0.10 if i % 2 else 0)
            f.box(mat(f"stone_{(i * 2 + k) % 3}", ("9C7E69", "7D6250", "AA8D76")[(i * 2 + k) % 3], 0.85), x0, min(x0 + 0.39, -2.06), -0.165 - rnd.uniform(0, 0.02), -0.1, z, z + 0.285, 0.01)

    def wide(x, z, ww, hh):
        f.box(grey, x - ww / 2 - 0.06, x + ww / 2 + 0.06, -0.06, 0.02, z - 0.06, z + hh + 0.06, 0.01)
        n = max(2, round(ww / 0.75))
        for i in range(n):
            f.box(glass, x - ww / 2 + i * ww / n + 0.025, x - ww / 2 + (i + 1) * ww / n - 0.025, -0.075, 0, z, z + hh, 0)
        f.box(trim(), x - ww / 2 - 0.2, x + ww / 2 + 0.2, -0.45, 0, z + hh + 0.16, z + hh + 0.26, 0.012)

    wide(-0.95, 0.95, 1.6, 1.35)
    wide(-0.85, 3.95, 1.8, 1.45)
    door(f, 1.05, 0, "A4522D")
    f.box(wood, 1.85, 2.95, -0.05, 0, 0.45, 2.45, 0.01)
    for i in range(9):
        f.box(wood, 1.85, 2.95, -0.11, -0.04, 0.50 + i * 0.22, 0.62 + i * 0.22, 0.01)
    f.box(trim(), 0.15, 3.30, -1.45, 0, 2.86, 3.10, 0.02)
    for x in (0.32, 3.10):
        f.box(mat("main_plaster", "F3EEE4", 0.85), x - 0.13, x + 0.13, -1.40, -1.14, 0.0, 2.86, 0.015)
    f.box(mat("step_concrete", "BDB4A4", 0.85), 0.15, 3.30, -1.45, 0, 0, 0.16, 0.015)
    pane = mat("glass_clear", "A9D3E6", 0.08)
    for i in range(3):
        f.box(pane, 0.24 + i * 1.0, 1.16 + i * 1.0, -1.385, -1.365, 3.16, 3.92, 0)
    for i in range(4):
        f.rod(steel, (0.20 + i * 1.0, -1.375, 3.10), (0.20 + i * 1.0, -1.375, 4.0), 0.024, seg=10)
    f.box(steel, 0.16, 3.26, -1.41, -1.34, 3.98, 4.03, 0.008)
    for x in (0.20, 3.22):
        f.box(pane, x - 0.01, x + 0.01, -1.30, -0.06, 3.16, 3.92, 0)
        f.box(steel, x - 0.03, x + 0.03, -1.38, 0, 3.98, 4.03, 0.008)
    f.box(grey, 0.62, 2.72, -0.06, 0.02, 3.10, 5.42, 0.01)
    for i in range(3):
        f.box(glass, 0.68 + i * 0.67, 1.31 + i * 0.67, -0.075, 0, 3.16, 5.36, 0)
    for i in range(9):  # a wooden frame over the roof
        b.box(wood, 0.35 + i * 0.36, 0.43 + i * 0.36, -0.55, 2.4, h + 1.95, h + 2.07, 0.01)
    for y in (0.2, 2.1):
        b.box(wood, 0.25, 3.35, y - 0.05, y + 0.05, h + 1.83, h + 1.95, 0.01)
        for x in (0.40, 3.18):
            b.box(wood, x - 0.06, x + 0.06, y - 0.06, y + 0.06, h, h + 1.85, 0.01)
    tank(b, -1.9, 2.6, h + 0.02)
    pot, green = mat("pot", "C4593A", 0.7), mat("pot_leaves", "3F9142", 0.6)
    for x in (0.55, 2.90):
        f.rod(pot, (x, -1.05, 3.10), (x, -1.05, 3.40), 0.12, 0.16, 16)
        f.ball(green, (x, -1.05, 3.56), (0.22, 0.20, 0.22), 2)
    b.done("house")
    f.done("open_front", (-w / 2, 0, 0))
    save("house-c")


def tiles(b, m, x0, x1, low, high, pitch=0.24, rows=11, thick=0.07):
    """A sloping roof of round tiles between two level lines (y, z) at x0..x1: low edge and high edge."""
    cols = round((x1 - x0) / pitch) * 6
    up = V((0, high[0] - low[0], high[1] - low[1]))
    n = V((0, -up.z, up.y)).normalized()
    n = n if n.z > 0 else -n
    verts, faces = [], []
    for r in range(rows):
        for e, lift in ((0.0, 0.045), (1.12 if r < rows - 1 else 1.0, 0.0)):  # each row lies on the one below it
            for c in range(cols + 1):
                a = math.tau * c / 6
                verts.append(V((x0 + (x1 - x0) * c / cols, low[0], low[1])) + up * ((r + e) / rows) + n * (thick + lift + 0.045 * abs(math.cos(a / 2)) ** 0.8))
        z = r * 2 * (cols + 1)
        faces += [(z + c, z + c + 1, z + c + cols + 2, z + c + cols + 1) for c in range(cols)]
    b.mesh(m, verts, [f if up.y > 0 else f[::-1] for f in faces])
    q = [V((x, y, z)) for x in (x0, x1) for y, z in (low, high)]
    under = mat("roof_wood", "7A4E2E", 0.8)
    o = [p + n * k for k in (-0.03, thick + 0.03) for p in q]
    b.mesh(under, o, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 2, 6, 4), (1, 5, 7, 3), (0, 4, 5, 1), (2, 3, 7, 6)] if up.y > 0 else [(0, 2, 3, 1), (4, 5, 7, 6), (0, 4, 6, 2), (1, 3, 7, 5), (0, 1, 5, 4), (2, 6, 7, 3)])


def house_village():
    """One floor, a tiled roof, and a raised porch with wooden pillars."""
    b, w, d = Build(), 7.2, 4.4
    wall, base, wood = mat("main_plaster", "F6E7C8", 0.9), mat("plinth_concrete", "A8502F", 0.85), mat("pillar_wood", "6B4023", 0.6)
    clay = mat("roof_tile", "C65A32", 0.75)
    x = w / 2
    b.box(base, -x - 0.1, x + 0.1, -1.75, d + 0.1, 0, 0.45, 0.02)
    for k in range(2):
        b.box(mat("step_concrete", "BDB4A4", 0.85), -0.8, 0.8, -2.35 + 0.3 * k, -1.7, 0, 0.15 + 0.15 * k, 0.015)
    b.box(wall, -x, x, 0, d, 0.45, 3.0, 0.015)
    b.box(mat("band_plaster", "B4472E", 0.85), -x - 0.012, x + 0.012, -0.012, d + 0.012, 0.45, 1.0, 0.005)
    ridge, top = d / 2, 4.75
    for s in (-1, 1):  # gables
        y = s * x
        b.mesh(wall, [V((y, 0, 3.0)), V((y, d, 3.0)), V((y, ridge, top - 0.12))], [(0, 1, 2) if s > 0 else (0, 2, 1)])
        b.box(mat("window_wood", "6B4226", 0.5), y - 0.03, y + 0.03, ridge - 0.22, ridge + 0.22, 3.35, 3.85, 0.01)
    slope = (top - 3.0) / ridge
    tiles(b, clay, -x - 0.4, x + 0.4, (-2.05, 3.0 - 2.05 * slope * 0.52), (0.0, 3.02), rows=8)
    tiles(b, clay, -x - 0.4, x + 0.4, (-0.12, 3.0 - 0.12 * slope), (ridge, top), rows=9)
    tiles(b, clay, -x - 0.4, x + 0.4, (d + 0.45, 3.0 - 0.45 * slope), (ridge, top), rows=10)
    b.loft(mat("ridge_tile", "B04C2A", 0.75), [(-x - 0.45 + (w + 0.9) * i / 24, ridge, top + 0.10 + 0.012 * (i % 2)) for i in range(25)], [0.12] * 25, 12, (0, 1, 0))
    for px in (-3.35, -1.25, 1.25, 3.35):
        b.box(mat("step_concrete", "BDB4A4", 0.85), px - 0.15, px + 0.15, -1.67, -1.37, 0.45, 0.62, 0.02)
        b.loft(wood, [(px, -1.52, z) for z in (0.60, 0.72, 0.85, 1.6, 2.0, 2.12, 2.3)], [0.10, 0.12, 0.085, 0.075, 0.08, 0.11, 0.10], 16)
    b.box(wood, -x - 0.25, x + 0.25, -1.60, -1.44, 2.28, 2.42, 0.015)
    b.box(mat("seat_concrete", "8C3B26", 0.5), -x, -1.0, -0.62, 0, 0.45, 0.82, 0.02)  # the seat along the wall
    b.box(mat("seat_concrete", "8C3B26", 0.5), 1.0, x, -0.62, 0, 0.45, 0.82, 0.02)
    door(b, 0, 0, "2F7F86", 0.30)
    for wx in (-2.3, 2.3):
        frame, leaf, grill = mat("window_wood", "6B4226", 0.5), mat("shutter", "2F7F86", 0.5), mat("grill", "EFE9DA", 0.4)
        b.box(frame, wx - 0.52, wx + 0.52, -0.06, 0.03, 1.32, 2.36, 0.012)
        b.box(mat("glass", "2F5873", 0.12), wx - 0.44, wx + 0.44, -0.07, 0.0, 1.40, 2.28, 0)
        for i in range(1, 6):
            b.rod(grill, (wx - 0.44 + i * 0.147, -0.09, 1.40), (wx - 0.44 + i * 0.147, -0.09, 2.28), 0.012, seg=8)
        for s in (-1, 1):  # shutters folded back to the wall
            b.box(leaf, wx + s * 0.76 - 0.22, wx + s * 0.76 + 0.22, -0.06, -0.015, 1.34, 2.34, 0.01)
            for i in range(6):
                b.box(leaf, wx + s * 0.76 - 0.17, wx + s * 0.76 + 0.17, -0.085, -0.05, 1.42 + i * 0.145, 1.50 + i * 0.145, 0.008)
    b.done("house")
    save("house-village")


def shop():
    """A small street shop, open at the front: counter, shelves full of goods, a striped awning and an empty board."""
    rnd = random.Random(11)
    b, w, d = Build(), 3.8, 2.8
    wall, inside, paint = mat("main_plaster", "57B0A0", 0.85), mat("inside_plaster", "FBF1DE", 0.85), mat("shelf_wood", "B5763F", 0.6)
    x = w / 2
    for s in (-1, 1):
        b.box(wall, min(s * x, s * (x - 0.16)), max(s * x, s * (x - 0.16)), 0, d, 0, 3.05, 0.012)
    b.box(wall, -x, x, d - 0.16, d, 0, 3.05, 0.012)
    b.box(inside, -x + 0.16, x - 0.16, d - 0.18, d - 0.16, 0.1, 2.95, 0)
    b.box(mat("plinth_concrete", "8D8478", 0.85), -x - 0.1, x + 0.1, -0.25, d, 0, 0.16, 0.015)
    b.box(trim(), -x - 0.12, x + 0.12, -0.15, d + 0.1, 2.98, 3.16, 0.015)
    for i in range(7):  # the shutter, rolled up
        b.rod(mat("shutter_steel", "B9C0C6", 0.35, 0.5), (-x + 0.16, 0.14, 2.50 + i * 0.062), (x - 0.16, 0.14, 2.50 + i * 0.062), 0.034, seg=10)
    b.box(mat("board_paint", "F7C531", 0.5), -x - 0.02, x + 0.02, -0.14, 0.02, 3.16, 3.92, 0.02)
    b.box(mat("board_edge", "C9402F", 0.5), -x - 0.08, x + 0.08, -0.10, 0.04, 3.10, 3.98, 0.02)
    red, white = mat("awning_red", "E24B36", 0.7), mat("awning_white", "FFF6E6", 0.7)
    n = 10
    for i in range(n):
        x0, x1 = -x - 0.1 + i * (w + 0.2) / n, -x - 0.1 + (i + 1) * (w + 0.2) / n
        m = white if i % 2 else red
        o = [V((a, y, z)) for a in (x0, x1) for y, z in ((-0.08, 2.92), (-1.15, 2.40), (-1.15, 2.22), (-1.12, 2.22), (-1.12, 2.38), (-0.08, 2.88))]
        b.mesh(m, o, [(0, 6, 7, 1), (1, 7, 8, 2), (2, 8, 9, 3), (3, 9, 10, 4), (4, 10, 11, 5), (0, 1, 2, 3, 4, 5), (11, 10, 9, 8, 7, 6)])
    for s in (-1, 1):
        b.rod(mat("pole", "D9DEE2", 0.4), (s * (x + 0.02), 0, 2.0), (s * (x + 0.02), -1.12, 2.34), 0.022, seg=8)
    b.box(paint, -x + 0.18, x - 0.75, 0.12, 0.62, 0.16, 1.0, 0.02)  # the counter, with a way in at the right
    b.box(mat("counter_top", "7A4A2B", 0.4), -x + 0.15, x - 0.70, 0.04, 0.68, 1.0, 1.07, 0.015)
    for i in range(4):
        b.box(mat("counter_panel", "D08C4D", 0.6), -1.62 + i * 0.64, -1.10 + i * 0.64, 0.09, 0.14, 0.28, 0.88, 0.012)
    colours = ["E24B36", "F7B531", "3E8EC4", "55A84A", "8A4FA3", "F07F3C", "F4F1EA", "2C8C88"]
    goods = [mat(f"goods_{i}", c, 0.4) for i, c in enumerate(colours)]
    lid = mat("lid", "D23B2E", 0.4)
    for k in range(5):  # shelves on the back wall
        z = 0.60 + k * 0.46
        b.box(paint, -x + 0.18, x - 0.18, d - 0.55, d - 0.18, z - 0.03, z, 0.006)
        at = -x + 0.28
        while at < x - 0.42:
            m, r = goods[rnd.randrange(8)], rnd.uniform(0.07, 0.11)
            high = rnd.uniform(0.18, 0.34)
            if rnd.random() < 0.5:
                b.rod(m, (at + r, d - 0.38, z), (at + r, d - 0.38, z + high), r, seg=12, bevel=0.01)
                b.rod(lid, (at + r, d - 0.38, z + high), (at + r, d - 0.38, z + high + 0.035), r * 0.85, seg=12)
            else:
                b.box(m, at, at + r * 2, d - 0.50, d - 0.28, z, z + high, 0.01)
            at += r * 2 + rnd.uniform(0.02, 0.05)
    for s in (-1.2, -0.75, -0.3):  # glass jars on the counter
        b.rod(goods[rnd.randrange(6)], (s, 0.34, 1.07), (s, 0.34, 1.24), 0.085, seg=14, bevel=0.01)
        b.rod(mat("jar_glass", "D8EEF4", 0.1), (s, 0.34, 1.24), (s, 0.34, 1.33), 0.085, seg=14)
        b.rod(lid, (s, 0.34, 1.33), (s, 0.34, 1.38), 0.075, seg=14, bevel=0.008)
    for i in range(6):  # strips of small packets hanging at the front
        px = -1.55 + i * 0.25
        for k in range(6):
            b.box(goods[(i * 3) % 8], px - 0.05, px + 0.05, -0.02, 0.0, 2.32 - k * 0.115, 2.42 - k * 0.115, 0.004)
    for i, (sx, c) in enumerate(((-1.45, "E0A13A"), (-0.85, "C8B07A"), (-0.25, "B5402F"))):  # open sacks
        sack = mat("sack", "C9A46B", 0.95)
        b.loft(sack, [(sx, -0.55, 0.0), (sx, -0.55, 0.10), (sx, -0.55, 0.34), (sx, -0.55, 0.48)], [0.20, 0.25, 0.24, 0.21], 18)
        b.loft(sack, [(sx + 0.21 * math.cos(a), -0.55 + 0.21 * math.sin(a), 0.48) for a in (math.tau * q / 20 for q in range(21))], [0.035] * 21, 8)
        b.ball(mat(f"grain_{i}", c, 0.9), (sx, -0.55, 0.47), (0.20, 0.20, 0.09), 3)
    b.done("shop")
    save("shop")


def apartment():
    """Five floors of flats, two on each floor, with balconies and washing lines."""
    b, w, d, floors = Build(), 11.0, 8.0, 5
    wall, accent = mat("main_plaster", "F2C879", 0.85), mat("accent_plaster", "C8674A", 0.85)
    x, h = w / 2, FLOOR * floors
    b.box(wall, -x, x, 0, d, 0, h, 0.02)
    b.box(mat("plinth_concrete", "6E6A66", 0.85), -x - 0.06, x + 0.06, -0.06, d + 0.06, 0, 0.5, 0.015)
    b.box(accent, -0.95, 0.95, -0.32, 0.5, 0, h + 1.9, 0.02)
    b.box(trim(), -1.10, 1.10, -0.45, 0.8, h + 1.85, h + 2.02, 0.015)
    glass, frame, rail = mat("glass", "2F5873", 0.12), mat("frame", "FFFFFF", 0.5), mat("rail", "5E6B73", 0.45)
    clothes = [mat(f"cloth_{i}", c, 0.8) for i, c in enumerate(("E24B36", "3E8EC4", "F7C531", "55A84A", "F4F1EA"))]
    for k in range(floors):
        z = FLOOR * k
        for x0, x1, y0, y1 in ((-x - 0.08, -0.95, -0.08, 0.02), (0.95, x + 0.08, -0.08, 0.02), (-x - 0.08, -x + 0.02, 0, d + 0.08), (x - 0.02, x + 0.08, 0, d + 0.08)):
            b.box(trim(), x0, x1, y0, y1, z + FLOOR - 0.12, z + FLOOR + 0.02, 0.01)
        if k:
            b.box(glass, -0.45, 0.45, -0.36, -0.3, z + 0.9, z + 2.2, 0)
            for q in (-0.48, 0.0, 0.48):
                b.box(frame, q - 0.03, q + 0.03, -0.38, -0.3, z + 0.86, z + 2.24, 0.006)
        for s in (-1, 1):
            b.box(frame, s * 4.45 - 0.58, s * 4.45 + 0.58, -0.04, 0.02, z + 0.97, z + 2.20, 0.01)
            for q in (-1, 1):
                b.box(glass, s * 4.45 + q * 0.26 - 0.235, s * 4.45 + q * 0.26 + 0.235, -0.055, 0, z + 1.03, z + 2.14, 0)
            b.box(trim(), s * 4.45 - 0.75, s * 4.45 + 0.75, -0.45, 0, z + 2.34, z + 2.42, 0.01)
            bx = s * 2.35
            b.box(mat("door", "8A4B2D", 0.5), bx - 0.80, bx + 0.80, -0.04, 0.02, z + 0.12, z + 2.28, 0.01)
            for q in (-1, 1):
                b.box(glass, bx + q * 0.39 - 0.33, bx + q * 0.39 + 0.33, -0.055, 0, z + 0.22, z + 2.18, 0)
            if k == 0:
                continue
            b.box(trim(), bx - 1.15, bx + 1.15, -1.25, 0, z - 0.10, z + 0.06, 0.012)
            for i in range(13):
                b.rod(rail, (bx - 1.09 + i * 2.18 / 12, -1.19, z + 0.06), (bx - 1.09 + i * 2.18 / 12, -1.19, z + 1.0), 0.018, seg=6)
            for q in (-1, 1):
                for i in range(1, 5):
                    b.rod(rail, (bx + q * 1.09, -1.19 + i * 0.24, z + 0.06), (bx + q * 1.09, -1.19 + i * 0.24, z + 1.0), 0.018, seg=6)
                b.box(rail, bx + q * 1.09 - 0.03, bx + q * 1.09 + 0.03, -1.22, 0, z + 0.98, z + 1.04, 0.008)
            b.box(rail, bx - 1.12, bx + 1.12, -1.22, -1.16, z + 0.98, z + 1.04, 0.008)
            if (k + (s > 0)) % 2:
                for i in range(4):
                    cx = bx - 0.75 + i * 0.48
                    b.box(clothes[(k * 2 + i) % 5], cx - 0.19, cx + 0.19, -1.265, -1.235, z + 0.42 + 0.06 * (i % 2), z + 1.06, 0.01)
            else:
                for q in (-0.7, 0.0, 0.7):
                    b.rod(mat("pot", "C4593A", 0.7), (bx + q, -1.02, z + 0.06), (bx + q, -1.02, z + 0.30), 0.09, 0.13, 12)
                    b.ball(mat("pot_leaves", "3F9142", 0.6), (bx + q, -1.02, z + 0.46), (0.19, 0.17, 0.20), 2)
    b.box(mat("door", "8A4B2D", 0.5), -0.6, 0.6, -0.38, -0.3, 0.12, 2.4, 0.015)
    for q in (-1, 1):
        b.box(glass, q * 0.28 - 0.22, q * 0.28 + 0.22, -0.40, -0.3, 0.3, 2.2, 0)
    b.box(trim(), -1.3, 1.3, -1.5, 0, 2.62, 2.78, 0.015)
    for x0, x1, y0, y1 in ((-x, x, 0, 0.16), (-x, x, d - 0.16, d), (-x, -x + 0.16, 0, d), (x - 0.16, x, 0, d)):
        b.box(wall, x0, x1, y0, y1, h, h + 0.85, 0.01)
        b.box(trim(), x0 - 0.04, x1 + 0.04, y0 - 0.04, y1 + 0.04, h + 0.83, h + 0.92, 0.012)
    for tx in (-3.6, -2.1, 3.0):
        tank(b, tx, 2.2, h + 0.02)
    b.done("flats")
    save("apartment")


def hut():
    """A round mud hut with a roof of dry leaves, 4.6 m across."""
    rnd = random.Random(4)
    b = Build()
    wall, wood = mat("main_plaster", "C98A55", 0.95), mat("post_wood", "6B4023", 0.8)
    straw = [mat("straw_a_wood", "D9AC55", 0.9), mat("straw_b_wood", "C4933F", 0.9), mat("straw_c_wood", "E6C06E", 0.9)]
    b.lathe(wall, [(0, 0.0), (1.74, 0.0), (1.72, 0.3), (1.66, 1.2), (1.62, 2.1), (0, 2.1)], seg=40)
    b.lathe(mat("band_plaster", "8E4B2C", 0.95), [(0, 0.0), (1.86, 0.0), (1.84, 0.24), (1.75, 0.30), (0, 0.30)], seg=40)
    white = mat("pattern_paint", "FBF3E2", 0.8)
    for i in range(26):  # a painted pattern round the wall
        a = math.tau * i / 26
        if math.sin(a) < -0.55:
            continue
        for z, r in ((1.10, 0.035), (1.24, 0.05), (1.38, 0.035)):
            b.ball(white, (1.655 * math.cos(a), 1.655 * math.sin(a), z), (r, r, r), 2)
    b.box(wood, -0.52, 0.52, -1.86, -1.50, 0.02, 1.92, 0.02)
    b.box(mat("inside_dark", "2E1D14", 0.9), -0.42, 0.42, -1.875, -1.6, 0.08, 1.80, 0.01)
    for i in range(5):  # a door of planks, half open
        a = math.radians(62)
        p = V((0.42 - math.cos(a) * (0.08 + 0.16 * i), -1.88 - math.sin(a) * (0.08 + 0.16 * i), 0.95))
        b.box(mat("door_wood", "9A6236", 0.7), p.x - 0.075, p.x + 0.075, p.y - 0.02, p.y + 0.02, 0.10, 1.80, 0.008, Matrix.Rotation(a, 3, "Z"))
    for s in (-1, 1):
        n = V((math.sin(s * 0.80), -math.cos(s * 0.80), 0))
        side = V((-n.y, n.x, 0))
        b.rod(mat("inside_dark", "2E1D14", 0.9), n * 1.5 + V((0, 0, 1.28)), n * 1.668 + V((0, 0, 1.28)), 0.20, seg=24)
        b.loft(wood, [n * 1.665 + side * 0.215 * math.cos(q) + V((0, 0, 1.28 + 0.215 * math.sin(q))) for q in (math.tau * k / 24 for k in range(25))], [0.030] * 25, 8, n)
    layers = 6
    for k in range(layers):  # each layer of leaves hangs over the one below it
        r0, z0 = 2.42 * (1 - k / layers) + 0.10, 1.78 + 2.05 * k / layers
        r1, z1 = max(0.04, r0 - 0.78), z0 + 0.70
        n = max(18, round(r0 * 44))
        for c, m in enumerate(straw):
            verts, faces = [], []
            for i in range(c, n, 3):
                a, half = math.tau * i / n + rnd.uniform(-0.02, 0.02), math.tau / n * 1.15
                down, out = rnd.uniform(-0.12, 0.05), rnd.uniform(-0.02, 0.05)
                z = len(verts)
                ro = r0 + out - down * 0.5
                for rr, zz, hh in ((ro, z0 + down, half * 0.75), ((r0 + r1) / 2 + 0.07, (z0 + z1) / 2 + 0.04, half), (r1, z1, half)):
                    verts += [V((rr * math.cos(a - hh), rr * math.sin(a - hh), zz)), V((rr * math.cos(a), rr * math.sin(a), zz + 0.035)), V((rr * math.cos(a + hh), rr * math.sin(a + hh), zz))]
                for q in (0, 3):
                    faces += [(z + q, z + q + 1, z + q + 4, z + q + 3), (z + q + 1, z + q + 2, z + q + 5, z + q + 4)]
            b.mesh(m, verts, faces)
    b.lathe(straw[1], [(0, 1.74), (2.34, 1.74), (2.30, 1.86), (0.12, 3.90), (0, 3.92)], seg=40)
    b.lathe(straw[1], [(0, 3.75), (0.20, 3.78), (0.13, 3.95), (0.17, 4.02), (0.05, 4.22), (0, 4.24)], seg=16)
    for i in range(8):  # posts under the edge, none before the door
        a = -math.pi / 2 + math.radians(38 + 284 * i / 7)
        b.rod(wood, (2.12 * math.cos(a), 2.12 * math.sin(a), 0), (2.10 * math.cos(a), 2.10 * math.sin(a), 1.86), 0.055, seg=10)
    b.done("hut")
    save("hut")


SWING = {"axis": "z", "closed": 0, "open": -135}
MAKERS = {"house-a": house_a, "house-c": house_c, "house-village": house_village, "shop": shop, "apartment": apartment, "hut": hut}
INFO = {
    # rooms: [x from, x to, y from, y to, floor height] of each room behind the front
    "house-a": {"group": "buildings", "colours": ["F2A65A", "E88080", "8FBF8A"], "swing": {**SWING, "hinge": [-2.9, 0, 0]}, "rooms": [[-2.7, 0.05, 0.25, 4.75, 0.22], [0.25, 2.7, 0.25, 4.75, 0.22], [-2.7, 0.05, 0.25, 4.75, 3.19], [0.25, 2.7, 0.25, 4.75, 3.19]]},
    "house-c": {"group": "buildings", "colours": ["F3EEE4", "9CC3C9", "E9B48A"], "swing": {**SWING, "hinge": [-3.3, 0, 0]}, "rooms": [[-3.1, -0.45, 0.25, 5.15, 0.22], [-0.25, 3.1, 0.25, 5.15, 0.22], [-3.1, -0.45, 0.25, 5.15, 3.19], [-0.25, 3.1, 0.25, 5.15, 3.19]]},
    "house-village": {"group": "buildings", "colours": ["F6E7C8", "BFD9C6", "F0B98D"]}, "shop": {"group": "buildings", "colours": ["57B0A0", "E88F6A", "8AA7D6"]},
    "apartment": {"group": "buildings", "colours": ["F2C879", "A9C7B0", "E3A79A"]}, "hut": {"group": "buildings", "colours": ["C98A55", "D9C29A", "B5673F"]},
}
