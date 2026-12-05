"""The Earth from space: the globe (the library's "globe" model, land and sea, no borders) in front of the stars.

One light, "space". A film sets which part of the Earth faces the camera: face (a city or [latitude, longitude]) and
spin (extra turns about the pole). The browser side is engine-kit/mango-world/kit/places/space.js."""
import math
import random

import bpy
from mathutils import Vector

import place_rules as R
from cast import lin

LIGHTS = {
    "space": {"sun": (3.2, "FFF8EE", 68, -35, 0.6), "fill": ("1C2A48", 0.35), "sky": ("010207", "02040C", "050A1A"), "clouds": (1.0, 1.0, "FFFFFF"), "glow": 0.0, "wet": 0.0},
}
EARTH = (0.0, 12.0, 1.6)  # the globe's centre
RADIUS = 4.5
STARS = 500


def make(w):
    import world as W
    w.height, w.low, w.rain = (lambda x, y: 0.0), 0.0, (-10, 10, 0.0)
    w.points = {"earth": EARTH}
    w.defaults = {"face": "Chennai", "spin": 0.0}
    w.sky()
    top = w.put("globe", EARTH[0], EARTH[1], z=EARTH[2], scale=RADIUS)
    w.moving.append(Globe(w, top))
    stars(w)


def stars(w):
    """Small white points all round, far away: one mesh."""
    import world as W
    rnd = random.Random(11)
    verts, faces = [], []
    for _ in range(STARS):
        d = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized()
        c, s = Vector(EARTH) + d * 90.0, rnd.uniform(0.12, 0.38)
        a, b = d.orthogonal().normalized(), d.cross(d.orthogonal()).normalized()
        k = len(verts)
        verts += [c + a * s, c + b * s, c - a * s, c - b * s, c + d * s, c - d * s]
        faces += [(k, k + 1, k + 4), (k + 1, k + 2, k + 4), (k + 2, k + 3, k + 4), (k + 3, k, k + 4), (k + 1, k, k + 5), (k + 2, k + 1, k + 5), (k + 3, k + 2, k + 5), (k, k + 3, k + 5)]
    m = W.colour("star_light", "FFFFFF", 0.5)
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Emission Color"].default_value, b.inputs["Emission Strength"].default_value = (*lin("FFFFFF"), 1), 6.0
    o = W.mesh(w, "stars", verts, faces, m)
    o.visible_shadow = False


class Globe:
    """Turns the globe so the city the film chose faces the camera."""

    def __init__(self, w, top):
        self.w, self.top = w, top

    def at(self, t):
        q = R.globe_turn(self.w.state["face"], self.w.state["spin"])
        self.top.rotation_mode = "QUATERNION"
        self.top.rotation_quaternion = q
