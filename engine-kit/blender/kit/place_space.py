"""The Earth from space: the globe (the library's "globe" model, land and sea, no borders) in front of the stars.

One light, "space". A film sets which part of the Earth faces the camera (face: a city or [latitude, longitude];
spin: extra turns about the pole), routes drawn over it (at most 6 of [from, to, amount]), signal (how many times a
light has run along each route), satellites (0 to 3) and clouds (on or off). The browser side is
engine-kit/mango-world/kit/places/space.js, made from the same rules."""
import math
import random

import bpy
from mathutils import Vector

import place_rules as R
from cast import lin
from place_underwater import Leave

LIGHTS = {
    "space": {"sun": (3.2, "FFF8EE", 68, -35, 0.6), "fill": ("1C2A48", 0.35), "sky": ("010207", "02040C", "050A1A"), "clouds": (1.0, 1.0, "FFFFFF"), "glow": 0.0, "wet": 0.0},
}
EARTH, RADIUS = R.EARTH, R.EARTH_RADIUS
STARS = 500
ROUTE_POINTS = 48
ROUTE_WIDTH = 0.012  # on a globe of radius 1


def make(w):
    import world as W
    w.height, w.low, w.rain = (lambda x, y: 0.0), 0.0, (-10, 10, 0.0)
    w.points = {"earth": EARTH}
    w.defaults = {"face": "Chennai", "spin": 0.0, "routes": None, "signal": None, "satellites": 0.0, "clouds": True}
    w.sky()
    top = w.put("globe", EARTH[0], EARTH[1], z=EARTH[2], scale=RADIUS)
    w.moving.append(Globe(w, top))
    stars(w)
    life(w)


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


def shiny(w, name, colour, strength):
    import world as W
    m = W.colour(name, colour, 0.4)
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Emission Color"].default_value, b.inputs["Emission Strength"].default_value = (*lin(colour), 1), strength
    return m


def life(w):
    """The clouds, the routes, the signal's lights and the satellites: moved every frame from the shared rules."""
    import bmesh
    import world as W
    white = W.colour("cloud_white", "FFFFFF", 0.9)
    clouds = []
    for i, (_, _, size) in enumerate(R.cloud_spots()):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
        for v in bm.verts:
            v.co = Vector((v.co.x * size, v.co.y * size * 0.7, v.co.z * size * 0.05)) * RADIUS
        me = bpy.data.meshes.new("cloud")
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        me.materials.append(white)
        o = bpy.data.objects.new("cloud", me)
        bpy.context.scene.collection.objects.link(o)
        o.parent, o.rotation_mode = w.root, "QUATERNION"
        o.visible_shadow = False
        clouds.append(o)
    gold = shiny(w, "route_light", "FFD23F", 3.0)
    routes = []
    for i in range(6):
        c = bpy.data.curves.new("route", "CURVE")
        c.dimensions, c.bevel_depth, c.bevel_resolution = "3D", ROUTE_WIDTH * RADIUS, 2
        sp = c.splines.new("POLY")
        sp.points.add(ROUTE_POINTS - 1)
        c.materials.append(gold)
        o = bpy.data.objects.new("route", c)
        bpy.context.scene.collection.objects.link(o)
        o.parent = w.root
        o.visible_shadow = False
        routes.append(o)
    flash = shiny(w, "signal_flash", "FFFFFF", 10.0)
    pulses = []
    for i in range(6):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.035 * RADIUS)
        me = bpy.data.meshes.new("pulse")
        bm.to_mesh(me)
        bm.free()
        me.materials.append(flash)
        o = bpy.data.objects.new("pulse", me)
        bpy.context.scene.collection.objects.link(o)
        o.parent = w.root
        o.visible_shadow = False
        pulses.append(o)
    body, panel = W.colour("satellite_metal", "C9CED6", 0.35, 0.6), W.colour("satellite_panel", "2D4FA8", 0.3, 0.2)
    satellites = []
    for i in range(3):
        o = W.slab(w, "satellite", -0.12, 0.12, -0.12, 0.12, -0.12, 0.12, body)
        o.visible_shadow = False  # as in the browser: a satellite casts no shadow
        for s in (-1, 1):
            wing = W.slab(w, "satellite_panel", min(s * 0.16, s * 0.6), max(s * 0.16, s * 0.6), -0.1, 0.1, -0.01, 0.01, panel)
            wing.parent = o
            wing.visible_shadow = False
        satellites.append(o)
    w.moving.append(Life(w, clouds, routes, pulses, satellites))


def spot(w, where):
    """Where a city is in the place now (place units), or None on the far side."""
    return R.earth_spot(where, w.state["face"], w.state["spin"])


class Life(Leave):
    """Moved here; the browser makes its own from the same rules."""

    def __init__(self, w, clouds, routes, pulses, satellites):
        parts = [p for s in satellites for p in s.children]
        super().__init__(clouds + routes + pulses + parts + satellites)
        self.w, self.clouds, self.routes, self.pulses, self.satellites = w, clouds, routes, pulses, satellites

    def at(self, t):
        s = self.w.state
        q = R.globe_turn(s["face"], s["spin"])
        on = lambda p, lift=1.0: Vector(EARTH) + Vector(R.turned(q, p)) * RADIUS * lift
        for o, (lat, lon, _) in zip(self.clouds, R.cloud_spots()):
            o.hide_render = not s["clouds"]
            n = R.turned(q, R.globe_point(lat, lon))
            o.location = Vector(EARTH) + Vector(n) * RADIUS * 1.006
            o.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(Vector(n))
        routes = s["routes"] or []
        for i, (o, pulse) in enumerate(zip(self.routes, self.pulses)):
            if i >= len(routes):
                o.hide_render = pulse.hide_render = True
                continue
            a, b, amount = routes[i]
            pts = R.arc(a, b, ROUTE_POINTS)
            for p, k in zip(o.data.splines[0].points, pts):
                p.co = (*on(k, 1.01), 1.0)
            o.data.bevel_factor_end = amount
            o.hide_render = amount <= 0
            u = None if s["signal"] is None else R.frac(s["signal"])
            pulse.hide_render = u is None or u > amount
            if not pulse.hide_render:
                f = u * (ROUTE_POINTS - 1)
                j = min(int(f), ROUTE_POINTS - 2)
                p0, p1 = Vector(pts[j]), Vector(pts[j + 1])
                pulse.location = on(p0.lerp(p1, f - j), 1.01)
        shown = R.shown_count(s["satellites"], 1)
        for i, o in enumerate(self.satellites):
            o.hide_render = i >= shown
            for c in o.children:
                c.hide_render = o.hide_render
            o.location = Vector(EARTH) + Vector(R.satellite_at(t, i)) * RADIUS
            o.rotation_euler = (0.0, 0.0, t * 0.3 + i)


class Globe:
    """Turns the globe so the city the film chose faces the camera."""

    def __init__(self, w, top):
        self.w, self.top = w, top

    def at(self, t):
        q = R.globe_turn(self.w.state["face"], self.w.state["spin"])
        self.top.rotation_mode = "QUATERNION"
        self.top.rotation_quaternion = q
