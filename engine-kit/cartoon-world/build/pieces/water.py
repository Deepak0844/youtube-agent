"""Home water, cut open: a ground sump with its pump, the rising pipe to the roof tank, the down pipe to the kitchen tap,
the sink and its drain into the ground. Everything faces -Y; the cut face is y = 0; the ground's top is z = 0.

Every number the catalogue gives (label points, paths, rooms, levels) is one of the numbers that place the shapes."""
import math

from mathutils import Vector

from common import Build, mat, save

V = Vector
Y = 0.40  # the middle of the pipes, front to back
SUMP = (-1.30, -0.50, -1.30, -0.05)  # x0, x1, z0, z1 of its inside
SUMP_WATER = (-1.25, -0.15)  # lowest and highest water in it
TANK = (0.32, 0.92, 3.40, 4.05)  # x0, x1, z0, z1: round, 0.3 m across from its middle
TANK_WATER = (3.46, 3.96)
PUMP = (-0.90, Y, 0.0)
SUCK = [(-0.80, Y, -1.20), (-0.80, Y, 0.17)]
RISE = [(-0.80, Y, 0.17), (-0.50, Y, 0.17), (-0.50, Y, 4.25), (0.42, Y, 4.25), (0.42, Y, 4.02)]
DOWN = [(0.80, 0.58, 3.41), (0.80, 0.58, 1.20), (0.80, 0.42, 1.20)]
TAP = [(0.80, 0.34, 1.16), (0.80, 0.34, 0.90)]
DRAIN = [(0.80, 0.34, 0.86), (0.80, 0.34, 0.50), (0.80, 0.34, 0.40), (0.98, 0.34, 0.40), (0.98, 0.34, 0.55), (1.15, 0.34, 0.55), (1.15, 0.34, -0.60), (1.40, 0.34, -0.75)]
TRAP = 5  # the drain's first points, through the bend; the rest is the drain pipe
ROOMS = [[-1.36, -0.44, -1.36, 0.0], [1.02, 1.40, -0.92, 0.0]]
FLOAT_AT = (0.52, Y, sum(TANK_WATER) / 2)
R = 0.035  # pipe radius


def see(name, colour, alpha):
    """A see-through material: water and parts inside it stay in view."""
    m = mat(f"see_{name}", colour, 0.15)
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Alpha"].default_value = alpha
    m.surface_render_method = "BLENDED"
    return m


def water():
    return see("water", "1E78C8", 0.72)


def bend_path(b, m, pts, r):
    """A pipe along straight runs, with a ball at each corner so bends look joined."""
    for a, c in zip(pts, pts[1:]):
        b.rod(m, a, c, r, seg=16)
    for p in pts[1:-1]:
        b.ball(m, p, r, 2)


def house(b):
    wall, floor, slab = mat("wall_plaster", "F1E4CC", 0.9), mat("floor_concrete", "B9B2A4", 0.9), mat("roof_concrete", "C8C1B3", 0.9)
    b.box(floor, -0.30, 1.40, 0.0, 0.80, 0.0, 0.10, 0.01)
    b.box(wall, -0.30, 1.40, 0.68, 0.80, 0.10, 3.20, 0.01)  # back wall, the down pipe runs in front of it
    b.box(wall, -0.30, -0.18, 0.0, 0.80, 0.10, 3.20, 0.01)  # the outer wall, cut
    b.box(slab, -0.30, 1.40, 0.0, 0.80, 3.20, 3.35, 0.01)
    tile, wood = mat("counter_stone", "6E7B86", 0.4), mat("cabinet_wood", "B5763F", 0.7)
    b.box(tile, 0.20, 0.46, 0.10, 0.68, 0.80, 0.86, 0.01)
    b.box(tile, 1.14, 1.40, 0.10, 0.68, 0.80, 0.86, 0.01)
    for x in (0.22, 1.36):
        b.box(wood, x - 0.02, x + 0.02, 0.12, 0.66, 0.10, 0.80, 0.0)
    b.done("house")


def sump(b):
    x0, x1, z0, z1 = SUMP
    walls, lid = see("sump", "9AA3AB", 0.28), mat("lid_concrete", "8F979E", 0.9)
    t = 0.05
    b.box(walls, x0 - t, x1 + t, 0.05, 0.75, z0 - t, z0, 0.0)
    for a, c in ((x0 - t, x0), (x1, x1 + t)):
        b.box(walls, a, c, 0.05, 0.75, z0, z1, 0.0)
    b.box(walls, x0, x1, 0.70, 0.75, z0, z1, 0.0)
    b.box(lid, x0 - t, x1 + t, 0.05, 0.75, z1, 0.0, 0.0)
    b.done("sump")
    lo, hi = SUMP_WATER
    b.box(water(), x0 + 0.01, x1 - 0.01, 0.08, 0.68, lo, hi, 0.0)
    b.done("sump-water", origin=((x0 + x1) / 2, Y, lo))  # the kit stretches it up from its bottom


def pump(b):
    blue, steel = mat("pump_main", "2E7DB5", 0.4), mat("pump_steel", "A9B1B8", 0.35, 0.5)
    x, y, z = PUMP
    b.box(mat("base_concrete", "B9B2A4", 0.9), x - 0.18, x + 0.18, y - 0.14, y + 0.14, z, z + 0.05, 0.01)
    b.rod(blue, (x - 0.12, y, z + 0.15), (x + 0.06, y, z + 0.15), 0.09, seg=24, bevel=0.01)
    b.rod(steel, (x + 0.06, y, z + 0.15), (x + 0.10, y, z + 0.15), 0.07, seg=24)
    for k in range(6):
        a = math.tau * k / 6
        b.rod(steel, (x - 0.12, y + 0.08 * math.cos(a), z + 0.15 + 0.08 * math.sin(a)), (x + 0.04, y + 0.08 * math.cos(a), z + 0.15 + 0.08 * math.sin(a)), 0.012, seg=6)
    b.done("pump", origin=(x, y, z + 0.15))


def pipes(b):
    pvc = see("pipe", "D9E4EA", 0.35)
    bend_path(b, pvc, SUCK, R)
    bend_path(b, pvc, RISE[1:], R)
    b.done("rising-pipe")
    bend_path(b, pvc, DOWN, R)
    b.done("down-pipe")
    bend_path(b, pvc, DRAIN[:TRAP], R * 1.2)
    b.done("drain-bend")
    bend_path(b, pvc, DRAIN[TRAP - 1:], R * 1.2)
    b.done("drain-pipe")


def tank(b):
    x0, x1, z0, z1 = TANK
    shell, top = see("tank", "6A7B8C", 0.18), mat("tank_lid", "2A333C", 0.6)
    b.lathe(shell, [(0, z0), (0.30, z0), (0.30, z1), (0, z1)], at=((x0 + x1) / 2, Y, 0), seg=36)
    b.lathe(top, [(0, z1), (0.16, z1), (0.16, z1 + 0.06), (0, z1 + 0.06)], at=((x0 + x1) / 2 + 0.12, Y, 0), seg=24)
    b.rod(mat("rod_steel", "A9B1B8", 0.35, 0.5), (FLOAT_AT[0], Y, z0 + 0.02), (FLOAT_AT[0], Y, z1 - 0.02), 0.008, seg=8)
    b.done("tank")
    lo, hi = TANK_WATER
    b.lathe(water(), [(0, lo), (0.285, lo), (0.285, hi), (0, hi)], at=((x0 + x1) / 2, Y, 0), seg=36)
    b.done("tank-water", origin=((x0 + x1) / 2, Y, lo))
    b.ball(mat("float_main", "F2B21F", 0.5), FLOAT_AT, (0.06, 0.06, 0.05))
    b.done("float", origin=FLOAT_AT)


def tap_and_sink(b):
    brass = mat("tap_brass", "DBA83C", 0.25, 0.7)
    a, c = V(DOWN[-1]), V(TAP[0])
    b.rod(brass, a, (c.x, c.y, a.z), 0.022, seg=16)
    b.loft(brass, [(c.x, c.y, a.z), (c.x, c.y - 0.02, a.z - 0.02), (c.x, c.y, c.z)], [0.022, 0.022, 0.02], 16)
    b.rod(brass, (c.x, a.y - 0.03, a.z), (c.x, a.y - 0.03, a.z + 0.07), 0.012, seg=8)
    b.rod(mat("knob_main", "C9402F", 0.5), (c.x - 0.04, a.y - 0.03, a.z + 0.07), (c.x + 0.04, a.y - 0.03, a.z + 0.07), 0.012, seg=8)
    b.done("tap")
    steel = mat("sink_steel", "C3CAD0", 0.25, 0.8)
    x, z = DRAIN[0][0], DRAIN[0][2]
    # an open basin: a floor and four sides
    b.box(steel, x - 0.32, x + 0.32, 0.12, 0.62, z - 0.02, z + 0.0, 0.004)
    for x0, x1, y0, y1 in ((x - 0.32, x - 0.30, 0.12, 0.62), (x + 0.30, x + 0.32, 0.12, 0.62), (x - 0.32, x + 0.32, 0.12, 0.14), (x - 0.32, x + 0.32, 0.60, 0.62)):
        b.box(steel, x0, x1, y0, y1, z, z + 0.14, 0.004)
    b.done("sink")


def water_home():
    b = Build()
    house(b)
    sump(b)
    pump(b)
    pipes(b)
    tank(b)
    tap_and_sink(b)
    save("piece-water-home")


MAKERS = {"piece-water-home": water_home}
PIECES = {"water-home": {
    "file": "piece-water-home.glb", "what": "how water goes from the ground sump to the roof tank, the kitchen tap and the drain", "kit": "water_home", "guide": "water-home",
    "rooms": ROOMS,
    "parts": {"sump": [-0.90, Y, -0.70], "pump": [PUMP[0], Y, 0.15], "rising-pipe": [-0.50, Y, 2.00], "tank": [0.62, Y, 3.75], "float": list(FLOAT_AT),
              "down-pipe": [0.80, 0.58, 2.20], "tap": [0.80, 0.42, 1.20], "sink": [0.80, 0.34, 0.92], "drain-bend": [0.89, 0.34, 0.42], "drain-pipe": [1.15, 0.34, -0.40]},
    "paths": {"rising": [list(p) for p in SUCK[:1] + RISE], "down": [list(p) for p in DOWN], "tap": [list(p) for p in TAP], "drain": [list(p) for p in DRAIN]},
    "values": {"sump": list(SUMP_WATER), "tank": list(TANK_WATER)},
}}
