"""Plants of fields and gardens. The street's trees are in street.py."""
import math
import random

from mathutils import Vector

from common import Build, mat, save

V = Vector


def fronds(b, top, count, length, wide, greens, rib, seed, steep=1.0, leaves=20):
    """Feathered palm leaves round the point `top`, the upper ones standing, the lower ones hanging."""
    rnd = random.Random(seed)
    for i in range(count):
        a = i * 2.39996
        rise, far = steep - 1.15 * steep * i / count + rnd.uniform(-0.08, 0.08), length * rnd.uniform(0.9, 1.1)
        d = V((math.cos(a), math.sin(a), 0))
        side = V((-d.y, d.x, 0))
        at = lambda u: top + d * (far * u * (1 - 0.18 * u)) + V((0, 0, far * (rise * u - 0.95 * u * u)))
        verts, tris = [], []
        for k in range(1, leaves + 1):
            u = k / (leaves + 0.5)
            w = wide * math.sin(math.pi * min(1.0, u * 0.86 + 0.12)) ** 0.75
            p, q = at(u), at(min(1.0, u + 0.8 / leaves))
            for s in (-1, 1):
                z = len(verts)
                mid = p.lerp(q, 0.5) + side * s * w * 0.55 + d * w * 0.17 + V((0, 0, -0.08 * w))
                verts += [p, q, mid + (q - p) * 0.35, p + side * s * w + d * w * 0.4 + V((0, 0, -0.42 * w))]
                tris += [(z, z + 1, z + 2), (z, z + 2, z + 3)]
        b.mesh(greens[i % len(greens)], verts, tris)
        b.loft(rib, [at(u) for u in (0, 0.25, 0.5, 0.75, 0.98)], [length * k for k in (0.012, 0.010, 0.008, 0.005, 0.002)], 6)


def blade(b, m, way, side, wide, n=14, dip=0.12, waves=0.0):
    """One undivided leaf along way(u), a little folded along its middle."""
    verts, faces = [], []
    for i in range(n + 1):
        u = i / n
        w = wide * math.sin(math.pi * min(1.0, 0.04 + u * 0.96)) ** 0.55 if u < 1 else 0.0
        w *= 1 - waves * (i % 2)
        p = way(u)
        verts += [p - side * w + V((0, 0, w * dip * 2)), p, p + side * w + V((0, 0, w * dip * 2))]
        if i:
            z = 3 * i
            faces += [(z - 3, z - 2, z + 1, z), (z - 2, z - 1, z + 2, z + 1)]
    b.mesh(m, verts, faces)


def banana():
    """About 3.2 m, with a bunch of fruit and a young plant beside it."""
    rnd = random.Random(5)
    b = Build()
    stem, stem2, rib = mat("stem", "A9B45A", 0.6), mat("stem_dry", "B08A52", 0.8), mat("leaf_rib", "C9D98A", 0.5)
    greens = [mat("leaf_a", "5DB03A", 0.45), mat("leaf_b", "79C44C", 0.45), mat("leaf_c", "489A33", 0.45)]

    def plant(at, high, count, long, wide, seed):
        b.loft(stem, [at + V((0, 0, -0.05)), at + V((0, 0, high * 0.3)), at + V((0.02, 0, high * 0.7)), at + V((0.03, 0, high))], [0.13 * high / 1.9, 0.11 * high / 1.9, 0.09 * high / 1.9, 0.055 * high / 1.9], 16)
        for k in range(3):
            b.loft(stem2, [at + V((0.10 * math.cos(k * 2.1) * high / 1.9, 0.10 * math.sin(k * 2.1) * high / 1.9, z)) for z in (0.0, high * 0.2, high * (0.35 + 0.1 * k))], [(0.05, 0.02), (0.045, 0.02), (0.008, 0.008)], 8)
        for i in range(count):
            a = i * 2.39996 + seed
            d, rise = V((math.cos(a), math.sin(a), 0)), 1.35 - 1.05 * i / count + rnd.uniform(-0.05, 0.05)
            side = V((-d.y, d.x, 0))
            far = long * rnd.uniform(0.9, 1.08)
            way = lambda u, d=d, rise=rise, far=far: at + V((0.03, 0, high - 0.08)) + d * far * u * (1 - 0.10 * u) + V((0, 0, far * (rise * u - 0.95 * u * u)))
            leaf = lambda u, way=way: way(0.16 + 0.84 * u)
            blade(b, greens[i % 3], leaf, side, wide, 18, 0.10, 0.06)
            b.loft(rib, [way(u) + V((0, 0, 0.006)) for u in (0, 0.2, 0.45, 0.7, 0.97)], [0.030 * long / 1.8, 0.026 * long / 1.8, 0.018 * long / 1.8, 0.012 * long / 1.8, 0.004], 8)

    plant(V((0, 0, 0)), 1.95, 9, 1.75, 0.30, 0.4)
    plant(V((0.55, 0.25, 0)), 0.75, 6, 0.80, 0.16, 1.7)
    hang = [V((0.03, -0.03, 1.90)), V((0.05, -0.26, 1.98)), V((0.06, -0.40, 1.78)), V((0.06, -0.43, 1.35)), V((0.06, -0.43, 1.05))]
    b.loft(stem, hang, [0.035, 0.030, 0.028, 0.022, 0.018], 10)
    b.ball(mat("flower", "8E2F4F", 0.5), (0.06, -0.43, 0.96), (0.065, 0.065, 0.12), 3)
    fruit = mat("fruit", "F3C93B", 0.5)
    for row in range(5):
        z = 1.74 - row * 0.125
        for k in range(9):
            a = math.tau * k / 9 + row * 0.35
            d = V((math.cos(a), math.sin(a), 0))
            c = V((0.06, -0.42, z))
            b.loft(fruit, [c + d * 0.03, c + d * 0.085 + V((0, 0, 0.005)), c + d * 0.112 + V((0, 0, 0.055)), c + d * 0.110 + V((0, 0, 0.11))], [0.012, 0.021, 0.021, 0.008], 8)
    b.done("banana")
    save("banana")


def grass_patch():
    """A tuft of long grass, 1.2 m across. Put several together for a meadow."""
    rnd = random.Random(2)
    b = Build()
    greens = [mat("blade_a", "6DB944", 0.7), mat("blade_b", "8ACB57", 0.7), mat("blade_c", "559E38", 0.7)]
    parts = [([], []) for _ in greens]
    for i in range(420):
        a, r = rnd.uniform(0, math.tau), 0.55 * math.sqrt(rnd.random())
        p = V((r * math.cos(a), r * math.sin(a) * 0.8, 0))
        high = (0.36 - 0.28 * r) * rnd.uniform(0.7, 1.25)
        lean = V((math.cos(a), math.sin(a), 0)) * (0.10 + r * 0.25) * rnd.uniform(0.4, 1.3) + V((rnd.uniform(-0.05, 0.05), rnd.uniform(-0.05, 0.05), 0))
        s = V((math.cos(a * 3 + i), math.sin(a * 3 + i), 0)) * 0.013
        verts, faces = parts[i % 3]
        z = len(verts)
        verts += [p - s, p + s, p + lean * 0.45 + s * 0.8 + V((0, 0, high * 0.6)), p + lean * 0.45 - s * 0.8 + V((0, 0, high * 0.6)), p + lean + V((0, 0, high))]
        faces += [(z, z + 1, z + 2, z + 3), (z + 3, z + 2, z + 4)]
    for m, (verts, faces) in zip(greens, parts):
        b.mesh(m, verts, faces)
    flower, heart = mat("flower_white", "FFFFFF", 0.6), mat("flower_heart", "F7C531", 0.6)
    for x, y, z in ((-0.22, -0.20, 0.33), (0.18, -0.28, 0.28), (0.34, 0.08, 0.30), (-0.05, 0.14, 0.40), (-0.40, 0.10, 0.26)):
        b.rod(greens[0], (x, y, 0), (x, y, z), 0.005, seg=6)
        for k in range(5):
            a = math.tau * k / 5
            b.ball(flower, (x + 0.020 * math.cos(a), y + 0.020 * math.sin(a), z), (0.014, 0.014, 0.006), 2)
        b.ball(heart, (x, y, z + 0.004), (0.010, 0.010, 0.007), 2)
    b.done("grass")
    save("grass-patch")


def crop_row():
    """Three metres of a planted row on its ridge of earth, along X. Put rows 0.8 m apart for a field."""
    rnd = random.Random(8)
    b = Build()
    greens = [mat("crop_a", "5FB23C", 0.55), mat("crop_b", "7CC64E", 0.55), mat("crop_c", "4A9A35", 0.55)]
    n = 24
    pts = [(-1.5 + 3.0 * i / n, 0.02 * math.sin(i * 1.3), 0.0) for i in range(n + 1)]
    b.loft(mat("ridge_earth", "8A5A38", 0.95), pts, [(0.25 + 0.02 * math.sin(i * 2.1), 0.12 + 0.012 * math.sin(i * 1.7)) for i in range(n + 1)], 14, (0, 1, 0))
    for i in range(8):
        x = -1.32 + i * 2.64 / 7
        high = 0.62 * rnd.uniform(0.9, 1.12)
        p = V((x, rnd.uniform(-0.02, 0.02), 0.09))
        b.rod(greens[2], p, p + V((0, 0, high)), 0.016, 0.007, 8)
        for k in range(8):
            a = k * 2.6 + i
            d, up = V((math.cos(a), math.sin(a), 0)), 0.10 + high * 0.78 * k / 7
            far = 0.34 * (1 - 0.35 * k / 7) * rnd.uniform(0.9, 1.1)
            blade(b, greens[(k + i) % 3], lambda u, p=p, d=d, up=up, far=far: p + V((0, 0, up)) + d * far * u + V((0, 0, far * (1.25 * u - 1.15 * u * u))), V((-d.y, d.x, 0)), 0.034, 7, 0.25)
    b.done("crop")
    save("crop-row")


def palm_small():
    """A young palm for gardens and far rows, about 3 m."""
    b, bark = Build(), mat("trunk_bark", "8E7452", 0.9)
    b.loft(bark, [(0.03 * math.sin(i), 0, 1.45 * i / 8 - 0.03) for i in range(9)], [0.17 - 0.05 * i / 8 + 0.014 * (i % 2) for i in range(9)], 14)
    fronds(b, V((0.03, 0, 1.43)), 14, 1.70, 0.30, [mat("frond_a", "4C9E3A", 0.55), mat("frond_b", "67B647", 0.55), mat("frond_c", "39843A", 0.55)], mat("rib", "A9B456", 0.6), 6, 1.45)
    b.done("palm")
    save("palm-small")


MAKERS = {"banana": banana, "grass-patch": grass_patch, "crop-row": crop_row, "palm-small": palm_small}
INFO = {n: {"group": "plants"} for n in MAKERS}
