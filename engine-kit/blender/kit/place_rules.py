"""Pure rules of the newer places, written again in engine-kit/mango-world/kit/place-rules.js and held equal by one test.

No Blender here: plain numbers in, plain numbers out. A wrong value raises ValueError with words for the film's AI."""
import math


def amount(name, value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
        raise ValueError(f"{name} must be a number from 0 to 1.")
    return value


def shown_count(share, n):
    """How many of n things show for a share 0 to 1: a half rounds up, the same in both looks."""
    return int(math.floor(share * n + 0.5))


def frac(x):
    return x - math.floor(x)


def shown_place(chosen, places):
    """Which of the film's places shows: the one kit.go chose this frame, else the first."""
    if chosen is None:
        return 0
    if not (isinstance(chosen, int) and 0 <= chosen < len(places)):
        raise ValueError("kit.go takes a place that kit.place returned.")
    return chosen


def lamp_on(t, index, busy):
    """Whether a data centre lamp is lit at t. Each lamp blinks at its own pace; busy is the share of time it is lit."""
    amount("busy", busy)
    rate = 1.5 + ((index * 53 + 7) % 41) / 41 * 2.5
    phase = ((index * 37 + 11) % 97) / 97
    return frac(t * rate + phase) < busy


# ---------------- underwater ----------------
SURFACE = 8.0  # the sea's surface above the seabed, metres
RAYS = ((-3.0, 4.0, 0.9), (-0.6, 6.5, 1.4), (1.9, 3.6, 0.7), (3.6, 8.0, 1.2), (-5.6, 9.0, 1.0), (0.9, 11.0, 1.6), (6.2, 5.5, 0.8))
SLANT = (-1.4, 1.8)  # how far a light ray's top lies from its foot: the sun is high, a little behind and to the right


def seabed_height(x, y):
    """The sand's height: low ripples, rising gently behind the open water the camera looks into."""
    d = max(0.0, y - 2.5)
    return 0.05 * math.sin(0.9 * x + 0.4 * y) + 0.04 * math.sin(1.7 * y - 0.6 * x) + min(3.0, 0.02 * d * d)


def cable_points():
    """The deep sea's cable, lying on the seabed along x at y 3."""
    return [[x, 3.0, seabed_height(x, 3.0) + 0.09] for x in range(-24, 25)]


def ray_quads():
    """Shafts of light from the surface down to the seabed: four corners each, foot first."""
    out = []
    for x, y, w in RAYS:
        out.append([[x - w / 2, y, 0.0], [x + w / 2, y, 0.0], [x + w / 2 + SLANT[0], y + SLANT[1], SURFACE], [x - w / 2 + SLANT[0], y + SLANT[1], SURFACE]])
    return out


CABLE_LENGTH = 48.0  # the cable runs from x -24 to 24
FISH, BUBBLES = 12, 18
BUBBLE_FROM = ((-2.6, 4.2, 0.9), (2.4, 5.0, 0.3), (-0.8, 6.5, 0.2))  # the rock, the kelp and a crack in the sand
RISE = 4.0  # how high a bubble goes before it is gone, metres


def signal_at(distance, length):
    """How far along a cable of this length a signal is (0 to 1) after so many metres: it wraps round."""
    return frac(distance / length)


def pulse_at(distance):
    """Where the signal's light is on the deep sea's cable after so many metres."""
    x = -CABLE_LENGTH / 2 + CABLE_LENGTH * signal_at(distance, CABLE_LENGTH)
    return [x, 3.0, seabed_height(x, 3.0) + 0.09]


def fish_at(t, index):
    """Where fish number `index` is at t: each swims its own slow ring, some one way, some the other."""
    speed = 0.25 + ((index * 29 + 3) % 17) / 17 * 0.25
    r = 1.5 + ((index * 13 + 5) % 7) * 0.4
    cx, cy, cz = -4.0 + ((index * 31 + 7) % 9), 4.0 + ((index * 17 + 2) % 7) * 1.1, 1.0 + ((index * 23 + 1) % 5) * 0.45
    a = (t * speed + index * 1.7) * (1 if index % 2 else -1)
    return [cx + r * math.cos(a), cy + 0.5 * r * math.sin(a), cz + 0.15 * math.sin(t * 1.3 + index)]


def bubble_at(t, index):
    """Where bubble number `index` is at t: rising from one of three places, wobbling, gone at RISE metres up."""
    x, y, z = BUBBLE_FROM[index % 3]
    k = frac(t * 0.6 / RISE + index * 0.137)
    return [x + 0.05 * math.sin(t * 5 + index), y + 0.04 * math.cos(t * 4 + index), z + RISE * k]


def check_set(place, light, key, value):
    """A value a film sets on a place, checked; what the place keeps."""
    if key == "signal":
        if place == "underwater" and light != "deep":
            raise ValueError('only "deep" has a cable: leave out signal.')
        if value is None:
            return None
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("signal is metres along the cable: a number.")
        return value
    if key == "face":
        globe_point(*city(value))
        return value
    if key == "routes":
        if value is None:
            return None
        if len(value) > 6:
            raise ValueError("at most 6 routes.")
        for r in value:
            if len(r) != 3:
                raise ValueError("a route is [from, to, amount].")
            arc(r[0], r[1], 2)
            if isinstance(r[2], bool) or not isinstance(r[2], (int, float)) or not 0 <= r[2] <= 1:
                raise ValueError("a route's amount must be from 0 to 1.")
        return [list(r) for r in value]
    if key == "satellites":
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 3:
            raise ValueError("satellites must be from 0 to 3.")
        return value
    if key == "clouds":
        if not isinstance(value, bool):
            raise ValueError("clouds is true or false.")
        return value
    if key == "spin":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("spin is a number of turns.")
        return value
    return amount(key, value)


# ---------------- space ----------------
EARTH, EARTH_RADIUS = (0.0, 12.0, 1.6), 4.5  # the globe's centre in the place, and its radius


def earth_spot(where, face, spin):
    """Where a city is in the place now, or None while it is on the far side of the Earth."""
    p = globe_spot(where, face, spin)
    return None if p is None else [EARTH[i] + EARTH_RADIUS * p[i] for i in range(3)]
CITIES = {"Chennai": (13.08, 80.27), "Mumbai": (19.08, 72.88), "Delhi": (28.61, 77.21), "Singapore": (1.35, 103.82), "Dubai": (25.20, 55.27),
          "London": (51.51, -0.13), "New York": (40.71, -74.01), "Tokyo": (35.68, 139.69), "Sydney": (-33.87, 151.21)}


def city(where):
    """[latitude, longitude] of a city from the list, or of a [latitude, longitude] given."""
    if isinstance(where, str):
        if where not in CITIES:
            raise ValueError(f'"{where}" is not a city here. Cities: {", ".join(CITIES)}. Or give [latitude, longitude].')
        return list(CITIES[where])
    if not (hasattr(where, "__len__") and len(where) == 2 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in where)):
        raise ValueError(f'A place on the Earth is a city ({", ".join(CITIES)}) or [latitude, longitude].')
    return [where[0], where[1]]


def globe_point(lat, lon):
    """Where a latitude and longitude lie on a globe of radius 1 that has not turned: 0/0 faces the camera (-y),
    the north pole is up (+z), east is to the right (+x)."""
    if not -90 <= lat <= 90:
        raise ValueError("latitude must be from -90 to 90.")
    a, b = math.radians(lat), math.radians(lon)
    return [math.cos(a) * math.sin(b), -math.cos(a) * math.cos(b), math.sin(a)]


def globe_turn(where, spin):
    """How the globe turns (a quaternion w, x, y, z) so `where` faces the camera: about the pole by -longitude plus
    `spin` whole turns, then tilted about x by +latitude."""
    lat, lon = city(where)
    globe_point(lat, lon)
    a, b = -math.radians(lon) + spin * math.tau, math.radians(lat)
    cz, sz, cx, sx = math.cos(a / 2), math.sin(a / 2), math.cos(b / 2), math.sin(b / 2)
    return [cx * cz, sx * cz, -sx * sz, cx * sz]


def turned(q, p):
    """The point p turned by the quaternion q (w, x, y, z)."""
    w, x, y, z = q
    tx, ty, tz = 2 * (y * p[2] - z * p[1]), 2 * (z * p[0] - x * p[2]), 2 * (x * p[1] - y * p[0])
    return [p[0] + w * tx + (y * tz - z * ty), p[1] + w * ty + (z * tx - x * tz), p[2] + w * tz + (x * ty - y * tx)]


def globe_spot(where, face, spin):
    """Where a city is on the turned globe (radius 1), or None while it is on the far side."""
    p = turned(globe_turn(face, spin), globe_point(*city(where)))
    return None if p[1] > 0 else p


def arc(a, b, n):
    """n points of the shortest way over the globe (radius 1) from a to b, raised in the middle."""
    p, q = globe_point(*city(a)), globe_point(*city(b))
    d = max(-1.0, min(1.0, sum(i * j for i, j in zip(p, q))))
    angle = math.acos(d)
    if angle < 1e-6 or math.pi - angle < 1e-6:
        raise ValueError("a route needs two different points that are not exactly opposite.")
    out, s = [], math.sin(angle)
    for i in range(n):
        u = i / (n - 1)
        k0, k1 = math.sin((1 - u) * angle) / s, math.sin(u * angle) / s
        up = 1 + (0.04 + 0.10 * angle / math.pi) * math.sin(math.pi * u)
        out.append([(k0 * p[j] + k1 * q[j]) * up for j in range(3)])
    return out


def satellite_at(t, index):
    """Where satellite number `index` (0 to 2) is at t, round a globe of radius 1 (it does not turn with the globe)."""
    period, tilt, node = 20.0 + index * 6.0, math.radians((25, 55, 80)[index % 3]), math.radians(index * 120.0)
    a = t * math.tau / period + index * 2.1
    x, y = 1.35 * math.cos(a), 1.35 * math.sin(a)
    y, z = y * math.cos(tilt), y * math.sin(tilt)
    return [x * math.cos(node) - y * math.sin(node), x * math.sin(node) + y * math.cos(node), z]


def cloud_spots():
    """The clouds on the globe: [latitude, longitude, size] each, size on a globe of radius 1."""
    return [[-60 + ((i * 37 + 11) % 97) / 97 * 120, -180 + ((i * 61 + 5) % 113) / 113 * 360, 0.04 + ((i * 13 + 3) % 7) * 0.008] for i in range(40)]
