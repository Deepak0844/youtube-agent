"""The data centre: one aisle between two rows of server racks, seen from its front end. The floor is at z = 0.

The film moves it with place.set(t, busy=0.5, door=0.0): busy is the share of time each lamp is lit, door opens one
rack's door (0 shut, 1 open). The browser side is engine-kit/mango-world/kit/places/datacentre.js."""
import math

import bpy

import place_rules
from cast import lin

LIGHTS = {
    "bright": {"sun": (2.0, "F2F6FF", 62, -24, 8.0), "fill": ("CBD6E3", 0.82), "sky": ("C9D3DE", "AEB9C6", "8A96A6"), "clouds": (0.5, 0.68, "FFFFFF"), "glow": 0.0, "wet": 0.0},
    "dim": {"sun": (0.7, "9DB4E8", 62, -24, 10.0), "fill": ("3E4C6A", 0.8), "sky": ("2A3344", "1F2735", "141A24"), "clouds": (0.5, 0.68, "2A3344"), "glow": 1.0, "wet": 0.0},
}
AISLE, ROW, DEEP, HIGH, BACK, ROOF, SIDE = 1.2, 0.62, 1.0, 2.1, 9.5, 3.2, 4.4  # half the aisle; a rack's width, depth, height
FIRST, RACKS, DOOR_RACK = 1.5, 12, 2  # where the rows start, racks in a row, the right row's rack with a door
BAY = (1.75, 0.3, 0.0)  # where kit.computer("server") stands, in front of the right row
LAMP = 0.035
LAMP_COLOURS = ("39E07A", "3AA8FF")
SWING = -100.0  # degrees the rack door turns when open: hinged at its far edge, it opens away from the camera


def boxes(w, name, bs, material):
    """Many boxes as one object: (x0, x1, y0, y1, z0, z1) each."""
    import world as W  # here, not above: world imports this file
    verts, faces = [], []
    for x0, x1, y0, y1, z0, z1 in bs:
        k = len(verts)
        verts += [(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
        faces += [tuple(k + i for i in f) for f in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))]
    return W.mesh(w, name, verts, faces, material)


def shine(m, hex_colour, strength):
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Emission Color"].default_value, b.inputs["Emission Strength"].default_value = (*lin(hex_colour), 1), strength
    return m


def lamp_places():
    """Every blinking lamp: (x, y, z, colour), the same list in both looks."""
    out = []
    for s in (-1, 1):
        for i in range(RACKS):
            if s == 1 and i == DOOR_RACK:
                continue
            y0 = FIRST + i * ROW
            for k, z in enumerate((1.65, 1.15, 0.65)):
                for j, dy in enumerate((0.18, 0.44)):
                    out.append((s * (AISLE - 0.015), y0 + dy, z, LAMP_COLOURS[(i + j + k) % 2]))
    return out


def make(w):
    import world as W
    dim = w.light_name == "dim"
    w.height, w.low, w.rain = (lambda x, y: 0.0), 0.0, (-SIDE, SIDE, 0.0)
    w.defaults = {"busy": 0.5, "door": 0.0}
    w.points = {"empty-bay": BAY, "door-rack": (AISLE, FIRST + (DOOR_RACK + 0.5) * ROW, 1.1), "cooling": (-0.6, BACK - 0.65, 1.2), "door": (0.6, BACK, 1.05)}
    w.sky()
    shell = [
        W.slab(w, "floor", -SIDE, SIDE, -14, BACK, -0.1, 0, W.colour("floor_paving", "B8C0C8", 0.5)),
        W.slab(w, "ceiling", -SIDE, SIDE, -14, BACK, ROOF, ROOF + 0.1, W.colour("ceiling_plaster", "D3D9E0", 0.9)),
        W.slab(w, "side", -SIDE - 0.12, -SIDE, -14, BACK, 0, ROOF, W.colour("side_plaster", "BFC8D2", 0.9)),
        W.slab(w, "side", SIDE, SIDE + 0.12, -14, BACK, 0, ROOF, W.colour("side_plaster", "BFC8D2", 0.9)),
        W.slab(w, "back", -SIDE, SIDE, BACK, BACK + 0.12, 0, ROOF, W.colour("wall_plaster", "D9DEE4", 0.9)),
    ]
    for o in shell:  # the sun comes in from the open front; the hall itself must not stand in its way
        o.visible_shadow = False
    # the raised floor's tiles, and a few that let cold air up into the aisle
    joints = [(-SIDE + i * 0.6, -SIDE + i * 0.6 + 0.012, -14, BACK, 0, 0.002) for i in range(15)]
    joints += [(-SIDE, SIDE, BACK - i * 0.6, BACK - i * 0.6 + 0.012, 0, 0.002) for i in range(1, 39)]
    boxes(w, "joint", joints, W.colour("floor_line", "8E98A2", 0.6))
    boxes(w, "vent", [(-0.6, 0.0, y, y + 0.58, 0, 0.003) for y in (2.11, 4.51, 6.91)] + [(0.0, 0.6, y, y + 0.58, 0, 0.003) for y in (3.31, 5.71)], W.colour("vent_paving", "6F7A86", 0.6))
    # the racks
    metal, front, stripe = W.colour("rack_metal", "23272E", 0.5, 0.3), W.colour("rack_front", "2E333B", 0.45, 0.3), W.colour("rack_stripe", "414854", 0.4, 0.3)
    bodies, fronts, stripes = [], [], []
    for s in (-1, 1):
        for i in range(RACKS):
            y0, y1 = FIRST + i * ROW + 0.01, FIRST + (i + 1) * ROW - 0.01
            near = s * (AISLE + (0.25 if s == 1 and i == DOOR_RACK else 0.0))
            bodies.append((min(near, s * (AISLE + DEEP)), max(near, s * (AISLE + DEEP)), y0, y1, 0, HIGH))
            if s == 1 and i == DOOR_RACK:
                continue
            fx = s * AISLE
            fronts.append((min(fx, fx - s * 0.01), max(fx, fx - s * 0.01), y0 + 0.02, y1 - 0.02, 0.05, HIGH - 0.05))
            stripes += [(min(fx, fx - s * 0.012), max(fx, fx - s * 0.012), y0 + 0.04, y1 - 0.04, z, z + 0.03) for z in (0.4, 0.9, 1.4, 1.9)]
    boxes(w, "rack", bodies, metal)
    boxes(w, "rack_front", fronts, front)
    boxes(w, "rack_stripe", stripes, stripe)
    # inside the rack with a door: servers stacked on rails, each with its own steady lamp
    y0 = FIRST + DOOR_RACK * ROW
    boxes(w, "rack_server", [(AISLE + 0.02, AISLE + 0.25, y0 + 0.04, y0 + ROW - 0.04, z, z + 0.24) for z in (0.12, 0.42, 0.72, 1.02, 1.32, 1.62)], W.colour("server_metal", "3A404A", 0.45, 0.3))
    boxes(w, "rack_server_lamp", [(AISLE + 0.012, AISLE + 0.02, y0 + 0.08, y0 + 0.11, z + 0.1, z + 0.13) for z in (0.12, 0.42, 0.72, 1.02, 1.32, 1.62)], shine(W.colour("server_lamp", "39E07A", 0.3), "39E07A", 5.0))
    door = W.slab(w, "rackdoor", -0.03, 0.0, -(ROW - 0.02), 0.0, 0.04, HIGH - 0.04, W.colour("rack_door", "343B47", 0.4, 0.4))
    door.location = (AISLE, y0 + ROW - 0.01, 0.0)
    handle = W.slab(w, "rackdoor_handle", -0.06, -0.03, -(ROW - 0.08), -(ROW - 0.12), 0.9, 1.25, W.colour("handle", "AEB6C0", 0.3, 0.8))
    handle.parent = door
    w.moving.append(RackDoor(w, door))
    # cable trays over both rows, hung from the ceiling
    trays, cables = [], {c: [] for c in ("2F6FD1", "E2A23A", "3FAF6A")}
    for s in (-1, 1):
        a, b = sorted((s * (AISLE + 0.1), s * (AISLE + 0.9)))
        trays.append((a, b, FIRST, BACK, 2.40, 2.43))
        trays += [(x, x + 0.02, FIRST, BACK, 2.43, 2.52) for x in (a, b - 0.02)]
        trays += [(x - 0.01, x + 0.01, y - 0.01, y + 0.01, 2.52, ROOF) for x in (a + 0.05, b - 0.05) for y in (2.0, 5.0, 8.0)]
        for k, c in enumerate(cables):
            cables[c].append((a + 0.12 + k * 0.2, a + 0.26 + k * 0.2, FIRST, BACK, 2.43, 2.49))
    boxes(w, "tray", trays, W.colour("tray_metal", "C9B037", 0.4, 0.6))
    for c, bs in cables.items():
        boxes(w, "cable", bs, W.colour(f"cable_{c}", c, 0.6))
    # long lights along the aisle
    boxes(w, "strip", [(-0.15, 0.15, y, y + 2.2, ROOF - 0.03, ROOF) for y in (0.2, 3.0, 5.8)], shine(W.colour("strip", "FFFFFF", 0.5), "F4F8FF", 1.2 if dim else 1.6))
    # the end of the aisle: a cooling unit and the door out
    W.slab(w, "cooling", -1.15, -0.05, BACK - 0.65, BACK, 0, 2.3, W.colour("cooling_metal", "EEF1F4", 0.4, 0.2))
    boxes(w, "grille", [(-1.07, -0.13, BACK - 0.66, BACK - 0.65, z, z + 0.03) for z in (0.3 + 0.09 * i for i in range(14))], W.colour("grille", "8E9AA6", 0.5))
    W.slab(w, "display", -0.8, -0.4, BACK - 0.67, BACK - 0.65, 1.85, 2.05, shine(W.colour("display", "2B8FE0", 0.3), "2B8FE0", 2.0))
    W.slab(w, "door_frame", 0.15, 1.05, BACK - 0.05, BACK, 0, 2.15, W.colour("door_frame", "6B7785", 0.4, 0.5))
    W.slab(w, "door_glass", 0.22, 0.98, BACK - 0.06, BACK - 0.05, 0.05, 2.08, W.colour("door_glass", "9FC3DA", 0.15))
    W.slab(w, "exit", 0.4, 0.8, BACK - 0.06, BACK - 0.02, 2.25, 2.45, shine(W.colour("exit_sign", "2BD46B", 0.4), "2BD46B", 3.0))
    # the lamps that blink, one object each
    lamps = []
    for x, y, z, c in lamp_places():
        m = bpy.data.materials.get(f"dc_lamp_{c}") or shine(W.colour(f"dc_lamp_{c}", c, 0.3), c, 6.0)
        lamps.append(W.slab(w, "dc_lamp", x - LAMP / 2, x + LAMP / 2, y - LAMP / 2, y + LAMP / 2, z - LAMP / 2, z + LAMP / 2, m))
    w.moving.append(Lamps(w, lamps))
    # the hall's own lights
    for y in (1.5, 4.5, 7.5):
        l = bpy.data.lights.new("room", "POINT")
        l.energy, l.color, l.shadow_soft_size = (35 if dim else 60) * w.size ** 2, lin("9FB8F0" if dim else "F4F8FF"), 0.4 * w.size
        o = bpy.data.objects.new("room", l)
        bpy.context.scene.collection.objects.link(o)
        o.parent, o.location = w.root, (0, y, 2.9)


class Lamps:
    def __init__(self, w, objects):
        self.w, self.objects = w, objects

    def at(self, t):
        busy = self.w.state["busy"]
        for i, o in enumerate(self.objects):
            o.hide_render = not place_rules.lamp_on(t, i, busy)


class RackDoor:
    def __init__(self, w, o):
        self.w, self.o = w, o

    def at(self, t):
        self.o.rotation_euler.z = math.radians(SWING * self.w.state["door"])
