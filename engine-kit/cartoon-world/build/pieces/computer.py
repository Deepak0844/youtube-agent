"""A computer, cut open, in two forms: a desktop tower with its side cover off, and a server in its rack that slides out
and opens its lid. Both have the same parts and paths, laid on a board. Everything faces -Y; the camera looks from -y.

A board point is (a, b) from 0 to 1 across the board and w metres up from it, towards the camera (desktop) or the sky
(server). Every number the catalogue gives comes from the same functions that place the shapes."""
import math

from mathutils import Vector

from common import Build, mat, save

V = Vector
PARTS = "case board processor cooler memory storage power-supply fan network-port".split()
TRACE = 0.012  # paths run this far above the board


class Desk:
    """A desktop tower: the board stands upright against the back wall."""
    name, board = "desktop", (-0.50, 0.45, 0.55, 1.75)  # u0, u1, v0, v1: x across, z up
    back = 0.92  # y of the board's face
    big = 1.7  # parts are drawn this much bigger, so they read on the big board

    def p(self, a, b, w=0.0):
        u0, u1, v0, v1 = self.board
        return V((u0 + (u1 - u0) * a, self.back - w, v0 + (v1 - v0) * b))

    up = V((0, -1, 0))  # out of the board


class Rack:
    """A server lying in its rack at chest height: the board lies flat on the tray."""
    name, board = "server", (-0.62, 0.62, 0.88, 0.16)  # u across, y from the back to the front
    top = 1.06
    big = 1.0

    def p(self, a, b, w=0.0):
        u0, u1, v0, v1 = self.board
        return V((u0 + (u1 - u0) * a, v0 + (v1 - v0) * b, self.top + w))

    up = V((0, 0, 1))


def box(b, m, f, a0, a1, b0, b1, w0, w1, bevel=0.006):
    p, q = f.p(a0, b0, w0 * f.big), f.p(a1, b1, w1 * f.big)
    b.box(m, min(p.x, q.x), max(p.x, q.x), min(p.y, q.y), max(p.y, q.y), min(p.z, q.z), max(p.z, q.z), bevel)


def sized(f, a, b, du, dv):
    """Board fractions of a part du x dv metres centred on (a, b)."""
    u0, u1, v0, v1 = f.board
    ha, hb = du * f.big / abs(u1 - u0) / 2, dv * f.big / abs(v1 - v0) / 2
    return a - ha, a + ha, b - hb, b + hb


SPOTS = {"processor": (0.40, 0.62), "memory": (0.74, 0.60), "storage": (0.78, 0.14), "network-port": (0.93, 0.92), "middle": (0.45, 0.35), "power-supply": (0.14, 0.18)}


def route(f, src, dst):
    """A board trace: along a, then along b, just above the board."""
    (a0, b0), (a1, b1) = SPOTS[src], SPOTS[dst]
    return [list(f.p(a0, b0, TRACE)), list(f.p(a1, b0, TRACE)), list(f.p(a1, b1, TRACE))]


PATHS = {"network-board": ("network-port", "middle"), "storage-memory": ("storage", "memory"), "memory-processor": ("memory", "processor"), "processor-network": ("processor", "network-port")}


def points(f):
    """Where each part's label points: the same spots the shapes are placed on."""
    at = lambda k, w: [round(v, 4) for v in f.p(*SPOTS[k], w * f.big)]
    return {"board": at("middle", 0.0), "processor": at("processor", 0.03), "cooler": at("processor", 0.18), "fan": at("processor", FAN_W),
            "memory": at("memory", 0.13), "storage": at("storage", 0.03), "network-port": at("network-port", 0.07), "power-supply": at("power-supply", 0.24)}


FAN_W = 0.27  # the cooler's fan sits this far above the board


def inside(b, f):
    """Board and everything on it."""
    green, chip, metal, black = mat("board_main", "2E7D4F", 0.6), mat("chip_dark", "2A2D33", 0.4), mat("fin_steel", "B8C0C8", 0.3, 0.6), mat("plastic_dark", "30343A", 0.6)
    box(b, green, f, 0, 1, 0, 1, -0.02, 0.0, 0.004)
    gold = mat("trace_gold", "D9B44A", 0.3, 0.6)
    for k in range(9):  # printed lines on the board
        box(b, gold, f, 0.05, 0.95, 0.08 + k * 0.1, 0.085 + k * 0.1, 0.0, 0.002, 0)
    b.done("board")
    pa, pb = SPOTS["processor"]
    box(b, chip, f, *sized(f, pa, pb, 0.2, 0.2), 0.0, 0.03)
    box(b, mat("lid_steel", "C9CED3", 0.3, 0.7), f, *sized(f, pa, pb, 0.15, 0.15), 0.03, 0.04)
    b.done("processor")
    for k in range(9):
        a0, a1, b0, b1 = sized(f, pa, pb, 0.22, 0.22)
        a = a0 + (a1 - a0) * k / 8
        box(b, metal, f, a - 0.004, a + 0.004, b0, b1, 0.04, 0.24, 0.002)
    b.done("cooler")
    centre = f.p(pa, pb, FAN_W * f.big)
    fan = mat("fan_dark", "3A3F46", 0.5)
    hub = mat("hub_main", "4FA3D9", 0.4)
    axis = f.up
    big = f.big
    b.rod(fan, centre - axis * 0.015 * big, centre + axis * 0.015 * big, 0.025 * big, seg=24)
    side = V((1, 0, 0))
    other = axis.cross(side)
    for k in range(7):
        a = math.tau * k / 7
        d = side * math.cos(a) + other * math.sin(a)
        e = side * math.cos(a + 0.5) + other * math.sin(a + 0.5)
        b.loft(hub, [centre + d * 0.03 * big, centre + (d + e) / 2 * 0.07 * big + axis * 0.004 * big, centre + e * 0.11 * big], [0.012 * big, 0.02 * big, 0.012 * big], 8)
    b.done("fan", origin=tuple(centre))
    ma, mb = SPOTS["memory"]
    for k in (-1, 1):
        a0, a1, b0, b1 = sized(f, ma + k * 0.025 * f.big, mb, 0.012, 0.34)
        box(b, mat("stick_main", "2F5FA8", 0.5), f, a0, a1, b0, b1, 0.0, 0.13, 0.002)
        for j in range(6):
            box(b, chip, f, a0 - 0.002, a1 + 0.002, b0 + (b1 - b0) * (0.08 + j * 0.15), b0 + (b1 - b0) * (0.18 + j * 0.15), 0.03, 0.09, 0)
    b.done("memory")
    sa, sb = SPOTS["storage"]
    box(b, black, f, *sized(f, sa, sb, 0.26, 0.10), 0.0, 0.03)
    box(b, mat("label_main", "E8EDF2", 0.6), f, *sized(f, sa, sb, 0.14, 0.06), 0.03, 0.033, 0)
    b.done("storage")
    na, nb = SPOTS["network-port"]
    box(b, mat("port_steel", "A9B1B8", 0.3, 0.6), f, *sized(f, na, nb, 0.08, 0.06), 0.0, 0.07)
    box(b, mat("socket_dark", "15181C", 0.6), f, *sized(f, na, nb, 0.05, 0.035), 0.07, 0.072, 0)
    b.done("network-port")


def desktop():
    f, b = Desk(), Build()
    shell = mat("case_main", "D5DCE3", 0.45, 0.2)
    for x0, x1, y0, y1, z0, z1 in ((-0.65, -0.60, 0.0, 0.97, 0.0, 1.95), (0.60, 0.65, 0.0, 0.97, 0.0, 1.95), (-0.65, 0.65, 0.0, 0.97, 0.0, 0.05), (-0.65, 0.65, 0.0, 0.97, 1.90, 1.95), (-0.65, 0.65, 0.94, 0.97, 0.0, 1.95)):
        b.box(shell, x0, x1, y0, y1, z0, z1, 0.01)
    b.done("case")
    b.box(mat("cover_see", "B8C4CF", 0.2), -0.65, 0.65, -0.03, 0.0, 0.0, 1.95, 0.01)
    b.done("cover", origin=(-0.65, 0.0, 0.0))  # swings open about its left edge
    inside(b, f)
    b.box(mat("psu_dark", "3A3F46", 0.5), -0.55, -0.05, 0.35, 0.92, 0.06, 0.42, 0.01)
    b.box(mat("grill_steel", "8F979E", 0.4, 0.5), -0.50, -0.10, 0.34, 0.35, 0.10, 0.38, 0.0)
    b.done("power-supply")
    save("piece-desktop")


def server():
    f, b = Rack(), Build()
    steel, dark = mat("rack_steel", "4A525A", 0.4, 0.5), mat("front_dark", "2A2F35", 0.5)
    for x in (-0.9, 0.86):
        for y in (0.0, 0.96):
            b.box(steel, x, x + 0.04, y, y + 0.04, 0.0, 2.4, 0.004)
    for z0, z1 in ((0.15, 0.95), (1.45, 2.3)):  # the other servers, closed
        for k in range(int((z1 - z0) / 0.18)):
            z = z0 + k * 0.18
            b.box(dark, -0.84, 0.84, 0.02, 0.95, z, z + 0.16, 0.006)
            b.box(mat("led_green", "52D273", 0.3), 0.7, 0.74, 0.015, 0.02, z + 0.06, z + 0.09, 0)
    b.done("rack")
    tray = mat("case_main", "C3CAD0", 0.4, 0.4)
    for x0, x1, y0, y1, z0, z1 in ((-0.7, 0.7, 0.05, 0.95, 1.0, 1.04), (-0.7, -0.66, 0.05, 0.95, 1.0, 1.34), (0.66, 0.7, 0.05, 0.95, 1.0, 1.34), (-0.7, 0.7, 0.91, 0.95, 1.0, 1.34), (-0.7, 0.7, 0.03, 0.07, 1.0, 1.34)):
        b.box(tray, x0, x1, y0, y1, z0, z1, 0.006)
    b.done("case")
    b.box(mat("cover_see", "B8C4CF", 0.2), -0.7, 0.7, 0.05, 0.95, 1.34, 1.37, 0.006)
    b.done("cover", origin=(0.0, 0.95, 1.37))  # lifts about its back edge
    inside(b, f)
    a0, a1, b0, b1 = sized(f, *SPOTS["power-supply"], 0.3, 0.22)
    box(b, mat("psu_dark", "3A3F46", 0.5), f, a0, a1, b0, b1, 0.0, 0.24, 0.01)
    b.done("power-supply")
    save("piece-server")


def entry(f, extra):
    return {"file": f"piece-{f.name}.glb", "what": WHAT[f.name], "kit": "computer", "guide": "computer", "rooms": [], "parts": {**points(f), **extra},
            "paths": {k: route(f, *v) for k, v in PATHS.items()}, "values": {"out": 0.9 if f.name == "server" else 0.0}}


WHAT = {"desktop": "a desktop computer with its side cover off: board, processor, memory, storage, fan", "server": "a server that slides out of its rack and opens: board, processor, memory, storage, fan"}
MAKERS = {"piece-desktop": desktop, "piece-server": server}
PIECES = {"desktop": entry(Desk(), {"case": [0.62, 0.3, 1.7], "power-supply": [-0.3, 0.34, 0.24]}), "server": entry(Rack(), {"case": [0.68, 0.5, 1.3]})}
