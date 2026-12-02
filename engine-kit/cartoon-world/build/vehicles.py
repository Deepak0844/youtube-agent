"""Vehicles. Each is drawn from its left side, with its front to -X, and turned to face -Y at the end (turn_front).
No names, badges or words on any of them. A film may recolour main_paint."""
import math

import bmesh
from mathutils import Vector

from common import Build, add_loft, mat, save
from street import turn_front, wheel

V = Vector


def stuff(name="car"):
    return {"paint": mat("main_paint", INFO[name]["colours"][0], 0.30), "glass": mat("glass", "2F5873", 0.12), "black": mat("rubber", "1B1B1D", 0.8), "dark": mat("dark_metal", "3A4046", 0.5), "chrome": mat("chrome", "C9CED3", 0.25, 0.8),
            "light": mat("headlight", "FFF6D6", 0.15), "tail": mat("tail", "D3261E", 0.3), "signal": mat("signal", "FF8A1F", 0.3), "plate": mat("plate", "F7F7F2", 0.6), "seat": mat("seat", "6B4A3A", 0.6), "steel": mat("steel", "8F979E", 0.35, 0.6)}


def arch(x, r, z):
    """The edge over a wheel, for an outline that runs backwards along the bottom at height z."""
    a0 = math.asin(max(-1.0, min(1.0, (z - r * 0.9) / r)))
    return [(x + r * math.cos(a), r * 0.9 + r * math.sin(a)) for a in (a0 + (math.pi - 2 * a0) * i / 10 for i in range(11))]


def shape(b, m, outline, half, bevel=0.05, top=None, z0=0.0, z1=1.0, segments=3):
    """An outline seen from the side, as wide as `half` to each side; `top` is the half width at height z1."""
    bm = bmesh.new()
    wide = lambda z: half if top is None else half + (top - half) * max(0.0, min(1.0, (z - z0) / (z1 - z0)))
    a, c = [bm.verts.new((x, -wide(z), z)) for x, z in outline], [bm.verts.new((x, wide(z), z)) for x, z in outline]
    bm.faces.new(a)
    bm.faces.new(c[::-1])
    for i in range(len(a)):
        j = (i + 1) % len(a)
        bm.faces.new((a[i], c[i], c[j], a[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=segments, affect="EDGES", profile=0.5, clamp_overlap=True)
    b._take(m, bm)


def finish(name, b, wheels, r, wide, moving=()):
    """Joins the parts, adds the wheels [(x, y), ...] and the moving parts [(name, Build, origin), ...], and stores it."""
    objs = b.done("body")
    for i, (x, y) in enumerate(wheels):
        w = Build()
        wheel(w, r, wide)
        new = w.done(f"wheel{i}")
        for o in new:
            o.location = (x, y, r)
        objs += new
    for n, part, origin in moving:
        objs += part.done(n, origin)
    turn_front(objs)
    save(name)


def car():
    b, s = Build(), stuff("car")
    r = 0.30
    low = [(-1.86, 0.30), (-1.97, 0.46), (-1.95, 0.76), (-1.82, 0.86), (-1.02, 1.00), (1.62, 1.02), (1.90, 0.94), (1.97, 0.60), (1.90, 0.30)]
    shape(b, s["paint"], low + arch(1.20, 0.37, 0.30) + arch(-1.22, 0.37, 0.30), 0.82, 0.07, 0.79, 0.3, 1.0)
    b.box(s["black"], -1.7, 1.7, -0.70, 0.70, 0.26, 0.62, 0.02)
    shape(b, s["glass"], [(-1.02, 0.98), (-0.42, 1.48), (1.12, 1.50), (1.66, 1.00)], 0.755, 0.04, 0.615, 1.0, 1.5)
    shape(b, s["paint"], [(-0.56, 1.44), (-0.40, 1.535), (0.35, 1.57), (1.10, 1.555), (1.30, 1.44)], 0.645, 0.035)
    for k in (-1, 1):
        side = lambda z: k * (0.765 + (0.63 - 0.765) * (z - 1.0) / 0.5)
        for a, c, w in (((-1.03, 0.98), (-0.45, 1.48), 0.032), ((0.22, 1.0), (0.22, 1.48), 0.032), ((1.62, 0.98), (1.16, 1.48), 0.065)):
            b.loft(s["paint"], [(a[0], side(a[1]), a[1]), (c[0], side(c[1]), c[1])], [w, w], 10)
        for x in (-0.86, 0.22, 1.14 - 0.10):  # doors
            b.box(s["dark"], x - 0.006, x + 0.006, k * 0.80, k * 0.825, 0.46, 0.99, 0)
        for x in (0.02, 0.86):
            b.box(s["chrome"], x - 0.08, x + 0.08, k * 0.80, k * 0.842, 0.83, 0.865, 0.008)
        b.ball(s["light"], (-1.90, k * 0.57, 0.74), (0.085, 0.16, 0.095), 3)
        b.ball(s["signal"], (-1.955, k * 0.62, 0.54), (0.03, 0.07, 0.035), 2)
        b.box(s["tail"], 1.90, 1.97, k * 0.64 - 0.11, k * 0.64 + 0.11, 0.70, 0.90, 0.02)
        b.ball(s["paint"], (-0.74, k * 0.90, 1.07), (0.06, 0.10, 0.07), 3)
        b.box(s["dark"], -0.86, 0.84, k * 0.79, k * 0.835, 0.33, 0.40, 0.015)
    shape(b, s["dark"], [(-2.01, 0.34), (-2.02, 0.50), (-1.90, 0.52), (-1.90, 0.34)], 0.74, 0.02)
    b.box(s["dark"], -1.99, -1.90, -0.36, 0.36, 0.62, 0.76, 0.015)
    shape(b, s["dark"], [(1.90, 0.34), (1.90, 0.52), (2.02, 0.50), (2.01, 0.34)], 0.74, 0.02)
    b.box(s["plate"], -2.035, -2.00, -0.22, 0.22, 0.37, 0.48, 0.005)
    b.box(s["plate"], 1.95, 1.99, -0.22, 0.22, 0.62, 0.74, 0.005)
    finish("car", b, [(x, y) for x in (-1.22, 1.20) for y in (-0.70, 0.70)], r, 0.20)


def bus():
    b, s = Build(), stuff("bus")
    cream, r = mat("trim_paint", "FFF3DC", 0.4), 0.46
    low = [(-4.35, 0.42), (-4.50, 0.60), (-4.46, 1.45), (4.45, 1.45), (4.45, 0.50), (4.35, 0.42)]
    shape(b, s["paint"], low + arch(2.55, 0.57, 0.42) + arch(-2.75, 0.57, 0.42), 1.22, 0.06)
    shape(b, cream, [(-4.46, 1.42), (-4.28, 2.72), (-4.02, 2.92), (4.25, 2.92), (4.44, 2.74), (4.45, 1.42)], 1.20, 0.10)
    b.box(s["black"], -4.2, 4.2, -1.05, 1.05, 0.40, 0.95, 0.02)
    shape(b, s["paint"], [(-4.0, 2.88), (-3.85, 2.98), (4.0, 2.98), (4.1, 2.88)], 0.95, 0.03)
    for k in (-1, 1):
        for i in range(7):
            x = -2.75 + i * 1.03
            b.box(s["glass"], x - 0.43, x + 0.43, k * 1.16, k * 1.215, 1.60, 2.40, 0.02)
            b.box(s["dark"], x - 0.43, x + 0.43, k * 1.16, k * 1.222, 1.98, 2.01, 0)
            for z in (1.72, 1.85):
                b.rod(s["chrome"], (x - 0.43, k * 1.235, z), (x + 0.43, k * 1.235, z), 0.011, seg=8)
        b.box(s["paint"], -4.2, 4.4, k * 1.16, k * 1.212, 2.52, 2.62, 0.01)
        b.ball(s["light"], (-4.50, k * 0.88, 0.88), (0.07, 0.15, 0.15), 3)
        b.ball(s["signal"], (-4.50, k * 0.88, 1.14), (0.04, 0.09, 0.05), 2)
        b.box(s["tail"], 4.42, 4.48, k * 1.0 - 0.10, k * 1.0 + 0.10, 0.75, 1.10, 0.02)
        b.loft(s["dark"], [(-4.36, k * 1.12, 2.35), (-4.66, k * 1.28, 2.30), (-4.68, k * 1.30, 2.12)], [0.018] * 3, 8)
        b.box(s["dark"], -4.73, -4.64, k * 1.30 - 0.11, k * 1.30 + 0.11, 1.72, 2.14, 0.02)
    for x in (-3.80, 4.0 - 0.14):  # doors on the left
        b.box(s["dark"], x - 0.42, x + 0.42, -1.235, -1.16, 0.46, 2.46, 0.02)
        for q in (-1, 1):
            b.box(s["glass"], x + q * 0.20 - 0.16, x + q * 0.20 + 0.16, -1.250, -1.2, 0.95, 2.36, 0.02)
    b.box(s["glass"], -4.10, -3.40, 1.16, 1.215, 1.60, 2.40, 0.02)
    shape(b, s["glass"], [(-4.475, 1.52), (-4.335, 2.42), (-4.25, 2.42), (-4.39, 1.52)], 1.06, 0.015)
    b.box(s["dark"], -4.46, -4.30, -0.02, 0.02, 1.52, 2.42, 0)
    shape(b, mat("board", "FFB52E", 0.4), [(-4.345, 2.50), (-4.305, 2.74), (-4.2, 2.74), (-4.2, 2.50)], 0.72, 0.01)
    b.box(s["glass"], 4.40, 4.47, -0.80, 0.80, 1.65, 2.40, 0.02)
    b.box(s["dark"], -4.52, -4.42, -0.60, 0.60, 0.78, 1.18, 0.02)
    for z in (0.86, 0.96, 1.06):
        b.box(s["chrome"], -4.54, -4.50, -0.55, 0.55, z, z + 0.035, 0.005)
    b.box(s["dark"], -4.62, -4.42, -1.18, 1.18, 0.42, 0.64, 0.04)
    b.box(s["dark"], 4.42, 4.58, -1.18, 1.18, 0.42, 0.62, 0.04)
    b.box(s["plate"], -4.64, -4.60, -0.25, 0.25, 0.47, 0.59, 0.005)
    finish("bus", b, [(x, y) for x in (-2.75, 2.55) for y in (-1.02, 1.02)], r, 0.30)


def cab(b, s, x0, high=2.45, bonnet=0.0):
    """A lorry's cab; its front is at x0 and its back at x0 + 1.7."""
    trim = mat("trim_paint", "FFD23F", 0.4)
    shape(b, s["paint"], [(x0, 0.72), (x0 - 0.04, 1.45), (x0 + 0.10, high - 0.12), (x0 + 0.26, high), (x0 + 1.70, high), (x0 + 1.70, 0.72)], 1.12, 0.07)
    shape(b, s["glass"], [(x0 - 0.045, 1.52), (x0 + 0.075, high - 0.22), (x0 + 0.16, high - 0.22), (x0 + 0.05, 1.52)], 0.97, 0.015)
    b.box(s["dark"], x0 - 0.03, x0 + 0.09, -0.02, 0.02, 1.52, high - 0.2, 0)
    shape(b, trim, [(x0 - 0.10, high - 0.06), (x0 - 0.14, high + 0.02), (x0 + 0.3, high + 0.06), (x0 + 0.3, high - 0.02)], 1.10, 0.015)
    b.box(s["dark"], x0 - 0.09, x0 + 0.02, -0.62, 0.62, 0.92, 1.34, 0.02)
    for i in range(5):
        b.box(s["chrome"], x0 - 0.115, x0 - 0.07, -0.56, 0.56, 0.965 + i * 0.075, 0.995 + i * 0.075, 0.005)
    b.box(trim, x0 - 0.22, x0 + 0.08, -1.16, 1.16, 0.50, 0.76, 0.04)
    b.box(s["plate"], x0 - 0.245, x0 - 0.20, -0.25, 0.25, 0.56, 0.69, 0.005)
    for k in (-1, 1):
        b.ball(s["light"], (x0 - 0.06, k * 0.86, 1.02), (0.07, 0.14, 0.14), 3)
        b.ball(s["signal"], (x0 - 0.06, k * 0.88, 1.28), (0.045, 0.09, 0.05), 2)
        b.box(s["glass"], x0 + 0.42, x0 + 1.28, k * 1.07, k * 1.135, 1.55, high - 0.24, 0.02)
        b.box(s["dark"], x0 + 0.34, x0 + 0.355, k * 1.09, k * 1.128, 0.80, high - 0.16, 0)
        b.box(s["dark"], x0 + 1.36, x0 + 1.375, k * 1.09, k * 1.128, 0.80, high - 0.16, 0)
        b.box(s["chrome"], x0 + 1.10, x0 + 1.28, k * 1.09, k * 1.155, 1.36, 1.40, 0.008)
        b.box(trim, x0 + 0.02, x0 + 1.68, k * 1.09, k * 1.128, 1.14, 1.24, 0.005)
        b.loft(s["dark"], [(x0 + 0.1, k * 1.08, high - 0.35), (x0 - 0.18, k * 1.26, high - 0.40), (x0 - 0.20, k * 1.28, high - 0.55)], [0.018] * 3, 8)
        b.box(s["dark"], x0 - 0.25, x0 - 0.16, k * 1.28 - 0.10, k * 1.28 + 0.10, high - 0.95, high - 0.52, 0.02)
        b.box(s["black"], x0 + 0.40, x0 + 0.95, k * 1.0, k * 1.14, 0.48, 0.54, 0.01)


def guards(b, s, x, r, long=1):
    for k in (-1, 1):
        pts = [(x + (r + 0.09) * math.cos(a), r + (r + 0.09) * math.sin(a)) for a in (math.pi * i / 12 for i in range(13))]
        b.loft(s["black"], [(px, k * 0.98, pz) for px, pz in pts], [(0.17, 0.018)] * 13, 10, (0, 1, 0), 4)


def lorry():
    b, s = Build(), stuff("lorry")
    wood, band, r = mat("side_wood", "B9713B", 0.7), mat("band_paint", "2C7DA0", 0.4), 0.48
    cab(b, s, -3.45)
    b.box(s["dark"], -3.2, 3.35, -0.42, 0.42, 0.58, 0.82, 0.02)
    x0, x1 = -1.62, 3.45
    b.box(wood, x0, x1, -1.18, 1.18, 0.98, 1.10, 0.01)
    for k in (-1, 1):
        for i in range(5):
            b.box(wood, x0, x1, k * 1.15 - 0.03, k * 1.15 + 0.03, 1.12 + i * 0.27, 1.36 + i * 0.27, 0.012)
        for i in range(7):
            x = x0 + 0.04 + i * (x1 - x0 - 0.08) / 6
            b.box(band, x - 0.045, x + 0.045, k * 1.21 - 0.03, k * 1.21 + 0.03, 1.0, 2.50, 0.01)
        b.box(s["paint"], x0, x1, k * 1.19 - 0.05, k * 1.19 + 0.05, 2.44, 2.54, 0.012)
        b.box(s["dark"], -1.3, 0.9, k * 0.95 - 0.02, k * 0.95 + 0.02, 0.60, 0.66, 0.01)
        b.box(s["tail"], 3.45, 3.50, k * 0.98 - 0.10, k * 0.98 + 0.10, 0.82, 0.96, 0.015)
    for x in (x0, x1):
        for i in range(5):
            b.box(wood, x - 0.03, x + 0.03, -1.15, 1.15, 1.12 + i * 0.27, 1.36 + i * 0.27, 0.012)
        b.box(s["paint"], x - 0.05, x + 0.05, -1.22, 1.22, 2.44, 2.54, 0.012)
    b.box(band, x1 + 0.02, x1 + 0.07, -0.05, 0.05, 1.0, 2.46, 0.01)
    b.box(s["plate"], 3.44, 3.49, -0.25, 0.25, 0.62, 0.76, 0.005)
    guards(b, s, 2.0, r)
    finish("lorry", b, [(x, y) for x in (-2.55, 2.0) for y in (-0.95, 0.95)], r, 0.30)


def drill_lorry():
    """Its mast is stored standing up; the kit lays it over the cab (catalogue: swing). The drill stands on the ground."""
    b, s = Build(), stuff("drill-lorry")
    frame, r = mat("frame_paint", "F4C430", 0.4), 0.48
    cab(b, s, -4.3)
    b.box(s["dark"], -4.0, 3.75, -0.45, 0.45, 0.58, 0.84, 0.02)
    b.box(s["steel"], -2.35, 3.85, -1.15, 1.15, 0.96, 1.08, 0.012)
    b.box(s["paint"], -2.20, -0.10, -0.95, 0.95, 1.08, 2.15, 0.05)  # the engine
    for i in range(6):
        b.box(s["dark"], -2.0 + i * 0.30, -1.85 + i * 0.30, -0.97, 0.97, 1.35, 1.95, 0.01)
    b.rod(s["dark"], (-0.45, 0.45, 2.12), (-0.45, 0.45, 2.36), 0.06)
    b.rod(s["steel"], (0.55, -0.85, 1.42), (0.55, 0.85, 1.42), 0.34, seg=28, bevel=0.03)  # the winch
    for k in (-1, 1):
        b.rod(frame, (0.55, k * 0.86, 1.42), (0.55, k * 0.94, 1.42), 0.42, seg=28, bevel=0.02)
        for i in range(3):  # spare rods
            b.rod(s["steel"], (1.10, k * (0.74 + 0.15 * i), 1.15), (3.35, k * (0.74 + 0.15 * i), 1.15), 0.062, seg=12)
        b.box(frame, 1.35, 1.43, k * 0.90 - 0.28, k * 0.90 + 0.28, 1.06, 1.26, 0.01)
        b.box(frame, 2.95, 3.03, k * 0.90 - 0.28, k * 0.90 + 0.28, 1.06, 1.26, 0.01)
        for x in (3.45, -2.50):  # jacks that hold the lorry up
            b.box(frame, x - 0.09, x + 0.09, k * 1.22 - 0.09, k * 1.22 + 0.09, 0.52, 1.30, 0.015)
            b.rod(s["steel"], (x, k * 1.22, 0.06), (x, k * 1.22, 0.60), 0.05)
            b.rod(s["dark"], (x, k * 1.22, 0.0), (x, k * 1.22, 0.07), 0.19, 0.15, 20)
        b.prism(frame, [(3.05, 1.06), (3.72, 2.22), (3.90, 2.22), (3.88, 1.06)], k * 0.52 - 0.05, k * 0.52 + 0.05, 0.015)
        b.loft(s["steel"], [(1.9, k * 0.34, 1.20), (3.40, k * 0.34, 1.95)], [0.06, 0.06], 12)
        b.box(s["tail"], 3.83, 3.89, k * 0.75 - 0.10, k * 0.75 + 0.10, 0.66, 0.80, 0.015)
        b.box(frame, -2.36, -2.30, k * 0.7 - 0.04, k * 0.7 + 0.04, 1.06, 2.66, 0.01)
    b.box(frame, -2.40, -2.26, -0.75, 0.75, 2.60, 2.70, 0.015)  # where the mast rests
    b.rod(s["dark"], (3.80, -0.62, 2.10), (3.80, 0.62, 2.10), 0.07)
    guards(b, s, 2.45, r)
    guards(b, s, 1.35, r)

    m, x = Build(), 4.40
    foot, top = 0.75, 9.2
    for dx in (-0.21, 0.21):
        for dy in (-0.21, 0.21):
            m.box(frame, x + dx - 0.04, x + dx + 0.04, dy - 0.04, dy + 0.04, foot, top, 0.008)
    n = 13
    for i in range(n):
        z, h = foot + i * (top - foot) / n, (top - foot) / n
        for k in (-1, 1):
            up = i % 2 * 2 - 1
            m.rod(frame, (x - 0.21, k * 0.21, z + (h if up > 0 else 0)), (x + 0.21, k * 0.21, z + (0 if up > 0 else h)), 0.022, seg=8)
            m.box(frame, x - 0.21, x + 0.21, k * 0.21 - 0.02, k * 0.21 + 0.02, z - 0.02, z + 0.02, 0)
        m.box(frame, x - 0.23, x - 0.19, -0.21, 0.21, z - 0.02, z + 0.02, 0)
    m.box(s["paint"], x - 0.28, x + 0.28, -0.28, 0.28, top - 0.04, top + 0.10, 0.02)
    for k in (-1, 1):
        m.rod(s["dark"], (x, k * 0.10 - 0.02, top + 0.20), (x, k * 0.10 + 0.02, top + 0.20), 0.16, seg=24)
    m.box(s["paint"], x - 0.30, x + 0.30, -0.30, 0.30, 7.45, 8.15, 0.04)  # the head that turns the rod
    m.rod(s["steel"], (x, 0, 7.15), (x, 0, 7.5), 0.13)
    m.box(frame, x - 0.28, x + 0.28, -0.28, 0.28, foot - 0.02, foot + 0.08, 0.015)
    for k in (-1, 1):
        m.prism(frame, [(3.74, 1.98), (3.74, 2.24), (4.22, 2.5), (4.22, 1.7)], k * 0.40 - 0.04, k * 0.40 + 0.04, 0.012)
        m.box(frame, 4.14, 4.24, k * 0.31 - 0.13, k * 0.31 + 0.13, 1.7, 2.5, 0.01)
    rod, bit = Build(), Build()
    rod.rod(s["steel"], (x, 0, 0.18), (x, 0, 7.25), 0.065, seg=18)
    bit.rod(s["dark"], (x, 0, 0.12), (x, 0, 0.34), 0.115, 0.075, 20, 0.01)
    bit.rod(s["dark"], (x, 0, 0.0), (x, 0, 0.13), 0.085, 0.115, 20, 0.01)
    for i in range(6):
        a = math.tau * i / 6
        bit.ball(s["chrome"], (x + 0.085 * math.cos(a), 0.085 * math.sin(a), 0.035), 0.022, 2)
    finish("drill-lorry", b, [(wx, y) for wx in (-3.4, 1.35, 2.45) for y in (-0.95, 0.95)], r, 0.30, [("open_mast", m, (3.80, 0, 2.10)), ("reach_rod", rod, (x, 0, 7.25)), ("reach_bit", bit, (x, 0, 0.0))])


def spoked(r, tyre, spokes, hub=0.03):
    """A thin wheel with spokes, round the Y axis."""
    s, w = stuff(), Build()
    ring = lambda q: [(q * math.cos(a), 0, q * math.sin(a)) for a in (math.tau * i / 36 for i in range(37))]
    w.loft(s["black"], ring(r - tyre), [tyre] * 37, 10, (0, 1, 0))
    w.loft(s["chrome"], ring(r - tyre * 2.0), [tyre * 0.62] * 37, 8, (0, 1, 0))
    w.rod(s["chrome"], (0, -hub * 1.4, 0), (0, hub * 1.4, 0), hub, seg=14)
    for i in range(spokes):
        a, side = math.tau * i / spokes, hub * (1 if i % 2 else -1)
        w.rod(s["chrome"], (hub * 0.8 * math.cos(a + 0.5), side, hub * 0.8 * math.sin(a + 0.5)), ((r - tyre * 2) * math.cos(a), 0, (r - tyre * 2) * math.sin(a)), 0.0035 if tyre < 0.03 else 0.005, seg=6)
    return w


def two_wheels(name, b, at, r, tyre, spokes, hub):
    objs = b.done("body")
    for i, x in enumerate(at):
        new = spoked(r, tyre, spokes, hub).done(f"wheel{i}")
        for o in new:
            o.location = (x, 0, r)
        objs += new
    turn_front(objs)
    save(name)


def motorbike():
    b, s = Build(), stuff("motorbike")
    r = 0.30
    f, back = -0.66, 0.64
    for k in (-1, 1):
        b.rod(s["chrome"], (f, k * 0.085, r), (f + 0.24, k * 0.085, 0.86), 0.024)
        b.rod(s["dark"], (back, k * 0.095, r), (0.10, k * 0.095, 0.36), 0.024)
        b.rod(s["chrome"], (back - 0.02, k * 0.12, r + 0.03), (back - 0.16, k * 0.12, 0.70), 0.022)
        for i in range(6):
            p = V((back - 0.02, k * 0.12, r + 0.09)).lerp(V((back - 0.16, k * 0.12, 0.70)), i / 6)
            b.ball(s["dark"], p, (0.036, 0.036, 0.014), 2)
        b.rod(s["black"], (0.04, k * 0.12, 0.34), (0.04, k * 0.27, 0.34), 0.020)
        b.rod(s["black"], (f + 0.30, k * 0.20, 1.02), (f + 0.36, k * 0.34, 1.01), 0.024)
        b.rod(s["chrome"], (f + 0.27, k * 0.22, 1.03), (f + 0.22, k * 0.29, 1.20), 0.008, seg=8)
        b.ball(s["dark"], (f + 0.22, k * 0.30, 1.22), (0.016, 0.065, 0.045), 3)
        b.ball(s["signal"], (f + 0.12, k * 0.17, 0.88), 0.032, 2)
        b.ball(s["signal"], (back + 0.22, k * 0.14, 0.66), 0.030, 2)
    b.rod(s["dark"], (f + 0.24, 0, 0.98), (f + 0.22, 0, 0.72), 0.045)
    b.rod(s["dark"], (f + 0.24, 0, 0.90), (0.20, 0, 0.66), 0.035)
    b.rod(s["dark"], (f + 0.24, 0, 0.76), (-0.16, 0, 0.28), 0.030)
    b.loft(s["chrome"], [(f + 0.31, -0.22, 1.02), (f + 0.27, -0.08, 0.97), (f + 0.27, 0.08, 0.97), (f + 0.31, 0.22, 1.02)], [0.015] * 4, 10)
    b.ball(s["dark"], (f + 0.12, 0, 0.90), (0.10, 0.105, 0.105), 3)
    b.ball(s["light"], (f + 0.055, 0, 0.90), (0.055, 0.088, 0.088), 3)
    b.loft(s["paint"], [(-0.40, 0, 0.83), (-0.32, 0, 0.83), (-0.12, 0, 0.82), (0.06, 0, 0.78), (0.16, 0, 0.75)], [(0.07, 0.05), (0.14, 0.095), (0.15, 0.10), (0.11, 0.065), (0.07, 0.03)], 20, (0, 1, 0), 2.4)
    b.loft(s["black"], [(0.06, 0, 0.80), (0.18, 0, 0.785), (0.40, 0, 0.80), (0.66, 0, 0.84), (0.76, 0, 0.85)], [(0.09, 0.03), (0.125, 0.045), (0.13, 0.05), (0.12, 0.045), (0.07, 0.025)], 18, (0, 1, 0), 2.8)
    b.prism(s["paint"], [(0.12, 0.50), (0.08, 0.72), (0.66, 0.80), (0.74, 0.76), (0.42, 0.56)], -0.10, 0.10, 0.03)
    b.box(s["steel"], -0.22, 0.14, -0.11, 0.11, 0.22, 0.46, 0.04)  # engine
    b.rod(s["steel"], (-0.06, 0, 0.44), (-0.12, 0, 0.70), 0.085)
    for i in range(5):
        b.rod(s["dark"], (-0.065 - i * 0.011, 0, 0.47 + i * 0.045), (-0.069 - i * 0.011, 0, 0.485 + i * 0.045), 0.105)
    b.rod(s["chrome"], (0.04, -0.16, 0.33), (0.04, -0.11, 0.33), 0.085)
    b.loft(s["chrome"], [(-0.15, 0.06, 0.58), (-0.28, 0.12, 0.42), (-0.20, 0.17, 0.25), (0.10, 0.18, 0.23), (0.36, 0.18, 0.27), (0.92, 0.19, 0.36)], [0.022, 0.024, 0.024, 0.028, 0.044, 0.048], 14)
    for x, a0, a1 in ((f, 72, 192), (back, 20, 165)):
        n = 10
        b.loft(s["paint"], [(x - (r + 0.035) * math.cos(a), 0, r + (r + 0.035) * math.sin(a)) for a in (math.radians(a0 + (a1 - a0) * i / n - (40 if x < 0 else 0) + (0 if x < 0 else 10)) for i in range(n + 1))], [(0.075, 0.010)] * (n + 1), 12, (0, 1, 0), 3)
    b.box(s["tail"], back + 0.20, back + 0.25, -0.06, 0.06, 0.70, 0.77, 0.012)
    b.box(s["plate"], back + 0.30, back + 0.315, -0.09, 0.09, 0.48, 0.60, 0.004)
    b.rod(s["dark"], (0.08, -0.10, 0.28), (0.20, -0.24, 0.02), 0.014, seg=8)
    two_wheels("motorbike", b, (f, back), r, 0.050, 18, 0.06)


def bicycle():
    b, s = Build(), stuff("bicycle")
    r, f, back = 0.33, -0.55, 0.52
    head, seat, crank = V((f + 0.17, 0, 0.82)), V((0.20, 0, 0.78)), V((0.06, 0, 0.29))
    for a, c in ((head + V((0, 0, -0.03)), seat), (head + V((0.02, 0, -0.14)), crank), (crank, seat + V((0.05, 0, 0.10)))):
        b.rod(s["paint"], a, c, 0.019)
    b.rod(s["paint"], head + V((0.045, 0, -0.20)), head + V((-0.012, 0, 0.05)), 0.024)
    for k in (-1, 1):
        b.loft(s["paint"], [(f, k * 0.055, r), (f + 0.09, k * 0.05, 0.56), (f + 0.125, k * 0.02, 0.66)], [0.013, 0.015, 0.016], 10)
        b.rod(s["paint"], (back, k * 0.062, r), (crank.x, k * 0.035, crank.z), 0.011)
        b.rod(s["paint"], (back, k * 0.062, r), (seat.x + 0.02, k * 0.02, seat.z + 0.01), 0.010)
        b.loft(s["chrome"], [head + V((-0.02, 0, 0.13)), head + V((-0.04, k * 0.10, 0.15)), head + V((0.05, k * 0.25, 0.17)), head + V((0.18, k * 0.27, 0.13))], [0.012] * 4, 10)
        b.rod(s["black"], head + V((0.11, k * 0.26, 0.152)), head + V((0.22, k * 0.275, 0.118)), 0.019)
        c = crank + V((0.11 * k, k * 0.07, -0.12 * k))
        b.rod(s["chrome"], crank + V((0, k * 0.055, 0)), c, 0.011)
        b.box(s["black"], c.x - 0.05, c.x + 0.05, c.y + (0.0 if k > 0 else -0.09), c.y + (0.09 if k > 0 else 0.0), c.z - 0.013, c.z + 0.013, 0.005)
        b.rod(s["chrome"], (back, k * 0.07, r), (0.60, k * 0.07, 0.735), 0.006, seg=8)
        b.rod(s["chrome"], (0.22, k * 0.07, 0.745), (0.76, k * 0.07, 0.735), 0.008, seg=8)
    b.rod(s["chrome"], head, head + V((-0.02, 0, 0.14)), 0.014)
    b.rod(s["chrome"], crank + V((0, -0.062, 0)), crank + V((0, -0.055, 0)), 0.095, seg=32)
    for z in (0.088, -0.088):
        b.rod(s["dark"], crank + V((0, -0.058, z)), (back, -0.058, r + z * 0.4), 0.006, seg=6)
    for x in (0.28, 0.45, 0.62, 0.75):
        b.rod(s["chrome"], (x, -0.07, 0.74), (x, 0.07, 0.74), 0.007, seg=8)
    b.rod(s["chrome"], seat, seat + V((0.06, 0, 0.16)), 0.013)
    b.loft(s["seat"], [(0.08, 0, 0.955), (0.16, 0, 0.965), (0.28, 0, 0.965), (0.37, 0, 0.975)], [(0.022, 0.018), (0.035, 0.026), (0.085, 0.034), (0.092, 0.028)], 14, (0, 1, 0))
    for x, lo, hi in ((f, 35, 135), (back, 20, 160)):
        b.loft(s["paint"], [(x + (r + 0.022) * math.cos(a), 0, r + (r + 0.022) * math.sin(a)) for a in (math.radians(lo + (hi - lo) * i / 12) for i in range(13))], [(0.028, 0.005)] * 13, 10, (0, 1, 0), 3)
    b.ball(s["chrome"], head + V((-0.10, 0, 0.0)), (0.05, 0.048, 0.048), 3)
    b.ball(s["light"], head + V((-0.128, 0, 0.0)), (0.026, 0.040, 0.040), 2)
    b.rod(s["dark"], (0.38, 0.06, 0.28), (0.44, 0.17, 0.01), 0.010, seg=8)
    two_wheels("bicycle", b, (f, back), r, 0.019, 24, 0.024)


def boat():
    """An open fishing boat, 6.4 m, with raised ends. It stands on its keel."""
    b, s = Build(), stuff("boat")
    cream, wood = mat("trim_paint", "FFF3DC", 0.4), mat("plank_wood", "B57A45", 0.7)
    L, n, m = 6.4, 28, 12

    def section(u, inner=0.0, lift=0.0):
        """Points from one rim over the keel to the other, at u from 0 (bow) to 1."""
        x = -L / 2 + L * u
        wide = 0.86 * max(0.0, math.sin(math.pi * 0.93 * u ** 0.80)) ** 0.62 - inner
        rim = 0.86 + 0.62 * (1 - u) ** 3.0 + 0.30 * u ** 5
        keel = 0.50 * (1 - u) ** 5 + 0.06 * u ** 6 + inner + lift
        out = []
        for i in range(m + 1):
            v = 2 * i / m - 1
            out.append(V((x, max(0.012, wide) * math.copysign(abs(v) ** 0.62, v), keel + (rim - keel) * abs(v) ** 2.3)))
        return out

    def skin(mtl, lo, hi, push=0.0, inside=False):
        """The part of the side between two of the strips, 0 at the rim."""
        rows = [section(u / n, 0.055 if inside else -push) for u in range(n + 1)]
        bm = bmesh.new()
        for a, c in ((lo, hi), (m - hi, m - lo)) if (lo, hi) != (0, m) else ((0, m),):
            vs = [[bm.verts.new(p) for p in r[a:c + 1]] for r in rows]
            for p, q in zip(vs, vs[1:]):
                for i in range(len(p) - 1):
                    f = (p[i], p[i + 1], q[i + 1], q[i])
                    bm.faces.new(f if inside else f[::-1])
        b._take(mtl, bm, False)

    skin(s["paint"], 0, m)
    skin(cream, 1, 2, 0.006)
    skin(wood, 0, m, inside=True)
    for k in (0, m):  # the rims
        b.loft(cream, [V(section(u / n, 0.027)[k]) + V((0, 0, 0.01)) for u in range(n + 1)], [(0.055, 0.035)] * (n + 1), 12, (0, 1, 0), 3)
    end = section(1.0)
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(p) for p in end])
    b._take(s["paint"], bm, False)
    back = section(1.0, 0.02)
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(p + V((-0.04, 0, 0))) for p in back][::-1])
    b._take(wood, bm, False)
    for u in (0.28, 0.50, 0.74):
        side = min(max(abs(p.y) for p in section(v, 0.05) if p.z <= 0.56) for v in (u - 0.025, u + 0.025))  # inside the boat at the seat's height
        x = -L / 2 + L * u
        b.box(wood, x - 0.13, x + 0.13, -side, side, 0.56, 0.61, 0.012)
    b.box(wood, -1.3, 2.3, -0.30, 0.30, 0.17, 0.20, 0.008)
    for k in (-1, 1):  # oars
        b.rod(wood, (-0.5, k * 0.36, 0.66), (2.1, k * 0.30, 0.68), 0.024)
        b.loft(cream, [(-0.45, k * 0.36, 0.66), (-0.65, k * 0.36, 0.66), (-1.05, k * 0.36, 0.66)], [(0.03, 0.02), (0.085, 0.012), (0.075, 0.010)], 12, (0, 1, 0), 3)
    turn_front(b.done("boat"))
    save("boat")


MAKERS = {"car": car, "bus": bus, "lorry": lorry, "drill-lorry": drill_lorry, "motorbike": motorbike, "bicycle": bicycle, "boat": boat}
INFO = {
    "car": {"group": "vehicles", "colours": ["D8432F", "3E8EC4", "F4F1EA", "F2B21F"]}, "bus": {"group": "vehicles", "colours": ["D8432F", "2E8B57", "2B6CB0"]}, "lorry": {"group": "vehicles", "colours": ["E8742C", "2E8B57", "3E6FB0"]},
    "drill-lorry": {"group": "vehicles", "colours": ["2E7DB5", "D8432F", "2E8B57"], "swing": {"axis": "x", "closed": 90, "open": 0, "hinge": [0, 3.8, 2.1]}},
    "motorbike": {"group": "vehicles", "colours": ["C92A2A", "2B4C8C", "2A2D31"]}, "bicycle": {"group": "vehicles", "colours": ["2E7D5B", "C92A2A", "2B4C8C"]}, "boat": {"group": "vehicles", "colours": ["2E7DB5", "D8432F", "2E8B57"]},
}
