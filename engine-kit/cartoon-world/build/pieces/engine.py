"""A petrol engine, cut open: one cylinder, or four in a row. Built with every piston at the top (crank angle 0, the
start of intake for cylinder 1); the kit moves each part from there. Everything faces -Y; the camera looks from -y.

One cylinder: the crank turns about the y axis, so the rod swings left and right in view. Four cylinders stand along x
and share one crankshaft along x. Every number the catalogue gives is one the shapes are placed with."""
import math

from mathutils import Vector

from common import Build, mat, save

V = Vector
Y = 0.40  # the middle of the engine, front to back
OFFSETS = {1: 0, 2: 540, 3: 180, 4: 360}  # crank degrees each cylinder runs behind cylinder 1 (firing order 1-3-4-2)

SIZES = {  # crank radius, rod length, bore radius, crank centre height, valve lift, the cylinders' x, crank axis
    1: dict(r=0.30, l=1.00, bore=0.32, zc=0.55, lift=0.09, xs=[0.0], axis="y"),
    4: dict(r=0.22, l=0.78, bore=0.22, zc=0.45, lift=0.07, xs=[-1.05, -0.35, 0.35, 1.05], axis="x"),
}


def dims(n):
    d = dict(SIZES[n])
    d["pin"] = d["zc"] + d["r"] + d["l"]  # the piston pin's height at the top
    d["crown"] = d["pin"] + 0.45 * d["bore"]  # the piston's top at the top
    d["head"] = d["crown"] + 0.06  # the bottom of the cylinder head
    return d


def name(part, n, k):
    return part if n == 1 else f"{part}-{k}"


def build(n):
    d = dims(n)
    b = Build()
    see_mat, steel, iron, dark = mat("see_block", "9AA3AB", 0.3), mat("piston_steel", "C9CED3", 0.3, 0.6), mat("rod_steel", "8F979E", 0.35, 0.6), mat("crank_iron", "5B636B", 0.5, 0.5)
    see_through(see_mat, 0.22)
    gas = mat("gas_see", "9FD8F2", 0.2)
    see_through(gas, 0.4)
    r, l, bore, zc, lift = d["r"], d["l"], d["bore"], d["zc"], d["lift"]
    xs = d["xs"]
    lo, hi = xs[0] - bore - 0.25, xs[-1] + bore + 0.25
    # crankcase, see-through
    b.box(see_mat, lo, hi, Y - bore - 0.12, Y + bore + 0.12, 0.0, zc + r + 0.12, 0.02)
    b.done("crankcase")
    # the crank
    if d["axis"] == "y":
        b.rod(dark, (0, Y - 0.16, zc), (0, Y + 0.16, zc), 0.06, seg=24)
        b.rod(dark, (0, Y + 0.02, zc), (0, Y + 0.02, zc + r), 0.07, seg=16)
        b.rod(dark, (0, Y - 0.08, zc + r), (0, Y + 0.1, zc + r), 0.05, seg=20)
        b.rod(dark, (0, Y + 0.12, zc), (0, Y + 0.18, zc), r * 0.9, seg=40)  # the flywheel behind
    else:
        b.rod(dark, (lo + 0.1, Y, zc), (hi - 0.1, Y, zc), 0.05, seg=20)
        for k, x in enumerate(xs, 1):
            c = math.radians(-OFFSETS[k])
            py, pz = Y - r * math.sin(c), zc + r * math.cos(c)
            for side in (-1, 1):
                b.box(dark, x + side * 0.09 - 0.025, x + side * 0.09 + 0.025, min(Y, py) - 0.05, max(Y, py) + 0.05, min(zc, pz) - 0.05, max(zc, pz) + 0.05, 0.01)
            b.rod(dark, (x - 0.1, py, pz), (x + 0.1, py, pz), 0.045, seg=16)
    b.done("crank", origin=(0, Y, zc))
    for k, x in enumerate(xs, 1):
        pin0 = V((x, Y, zc + r))  # the crank pin at angle 0 (top)
        # cylinder: a see-through sleeve and the head above it
        b.lathe(see_mat, [(bore + 0.04, zc + r + 0.12), (bore + 0.04, d["head"]), (bore, d["head"]), (bore, zc + r + 0.12)], at=(x, Y, 0), seg=40)
        b.box(mat("head_iron", "7A828A", 0.5, 0.3), x - bore - 0.06, x + bore + 0.06, Y - bore - 0.06, Y + bore + 0.06, d["head"], d["head"] + 0.28, 0.02)
        b.done(name("cylinder", n, k))
        # piston, its origin at the pin
        b.lathe(steel, [(0, d["pin"] - 0.25 * bore), (bore - 0.01, d["pin"] - 0.25 * bore), (bore - 0.01, d["crown"]), (0, d["crown"])], at=(x, Y, 0), seg=40)
        for z in (d["crown"] - 0.04, d["crown"] - 0.08):
            b.lathe(dark, [(bore - 0.012, z), (bore - 0.004, z), (bore - 0.004, z + 0.015), (bore - 0.012, z + 0.015)], at=(x, Y, 0), seg=40)
        b.done(name("piston", n, k), origin=(x, Y, d["pin"]))
        # rod from the crank pin to the piston pin, origin at the crank pin
        b.loft(iron, [pin0, pin0 + V((0, 0, l * 0.5)), V((x, Y, d["pin"]))], [0.055, 0.04, 0.045], 16)
        b.rod(iron, (x, Y - 0.06, zc + r), (x, Y + 0.06, zc + r), 0.07, seg=20)
        b.done(name("connecting-rod", n, k), origin=tuple(pin0))
        # valves: intake left, exhaust right; each moves down to open
        for part, sx, colour in (("intake-valve", -1, "4FA3D9"), ("exhaust-valve", 1, "D9734F")):
            vx = x + sx * bore * 0.45
            m = mat(f"{part.split('-')[0]}_main", colour, 0.4, 0.3)
            b.rod(m, (vx, Y, d["head"] - 0.005), (vx, Y, d["head"] + 0.40), 0.018, seg=12)
            b.rod(m, (vx, Y, d["head"] - 0.01), (vx, Y, d["head"] + 0.015), bore * 0.3, r2=0.03, seg=24)
            b.rod(mat("spring_steel", "A9B1B8", 0.35, 0.6), (vx, Y, d["head"] + 0.30), (vx, Y, d["head"] + 0.34), 0.05, seg=16)
            b.done(name(part, n, k), origin=(vx, Y, d["head"]))
        b.rod(mat("plug_white", "F1EDE4", 0.5), (x, Y, d["head"] + 0.02), (x, Y, d["head"] + 0.40), 0.035, seg=16)
        b.rod(mat("plug_steel", "A9B1B8", 0.35, 0.6), (x, Y, d["head"] - 0.01), (x, Y, d["head"] + 0.06), 0.028, seg=12)
        b.done(name("spark-plug", n, k))
        # the gas over the piston: one metre tall from its origin; the kit stretches it to fill the space
        b.rod(gas, (x, Y, 0.0), (x, Y, 1.0), bore - 0.015, seg=32)
        b.done(name("gas", n, k), origin=(x, Y, 0.0))
    # manifolds: intake behind the valves on the left, exhaust on the right
    top = d["head"] + 0.14
    if n == 1:
        b.loft(mat("intake_pipe", "4FA3D9", 0.4, 0.2), [(-0.8, Y, top + 0.1), (-0.45, Y, top + 0.05), (-0.2, Y, top)], [0.07, 0.07, 0.06], 20)
        b.done("intake-pipe")
        b.loft(mat("exhaust_pipe", "8A5A4A", 0.5, 0.4), [(0.2, Y, top), (0.45, Y, top + 0.05), (0.8, Y, top + 0.1)], [0.06, 0.07, 0.07], 20)
        b.done("exhaust-pipe")
    else:
        b.rod(mat("intake_pipe", "4FA3D9", 0.4, 0.2), (lo, Y + bore + 0.2, top), (hi, Y + bore + 0.2, top), 0.07, seg=20)
        b.done("intake-pipe")
        b.rod(mat("exhaust_pipe", "8A5A4A", 0.5, 0.4), (lo, Y + bore + 0.2, top + 0.22), (hi, Y + bore + 0.2, top + 0.22), 0.07, seg=20)
        b.done("exhaust-pipe")
    save(f"piece-engine-{n}")


def see_through(m, alpha):
    b = next(x for x in m.node_tree.nodes if x.type == "BSDF_PRINCIPLED")
    b.inputs["Alpha"].default_value = alpha
    m.surface_render_method = "BLENDED"


def parts(n):
    d = dims(n)
    out = {"crank": [d["xs"][0] if n == 1 else 0.0, Y, d["zc"]], "intake-pipe": [d["xs"][0] - d["bore"] - 0.3, Y, d["head"] + 0.2], "exhaust-pipe": [d["xs"][-1] + d["bore"] + 0.3, Y, d["head"] + 0.2]}
    for k, x in enumerate(d["xs"], 1):
        out[name("cylinder", n, k)] = [x + d["bore"] + 0.04, Y, (d["head"] + d["zc"]) / 2 + 0.3]
        out[name("piston", n, k)] = [x, Y, d["crown"] - 0.1]
        out[name("connecting-rod", n, k)] = [x, Y, d["zc"] + d["r"] + d["l"] * 0.5]
        out[name("intake-valve", n, k)] = [x - d["bore"] * 0.45, Y, d["head"]]
        out[name("exhaust-valve", n, k)] = [x + d["bore"] * 0.45, Y, d["head"]]
        out[name("spark-plug", n, k)] = [x, Y, d["head"] + 0.3]
    return out


def entry(n):
    d = dims(n)
    return {"file": f"piece-engine-{n}.glb", "what": f"a petrol engine with {'one cylinder' if n == 1 else 'four cylinders'}: piston, rod, crank, valves, spark plug, the four strokes", "kit": "engine", "guide": "engine",
            "rooms": [], "parts": parts(n), "paths": {}, "values": {"crank": d["r"], "rod": d["l"], "valve": d["lift"], "head": d["head"], "crown": round(d["crown"] - d["pin"], 4), "middle": d["zc"], "y": Y, "axis": d["axis"], "cylinders": d["xs"]}}


MAKERS = {"piece-engine-1": lambda: build(1), "piece-engine-4": lambda: build(4)}
PIECES = {"engine-1": entry(1), "engine-4": entry(4)}
