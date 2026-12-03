"""The sea in motion: the beach, then under the water's edge. `npm run cartoon-world -- clip waves`."""
DUR = 6.0
EV = []
TEXTS = []
S = {}


def build(kit):
    kit.place("beach", cut=8.0)
    S["hero"] = kit.person("hero", at=(-0.55, 0.9, 0), turn=8)


def update(t, kit):
    S["hero"].set(t, moves=[(0.0, "wave"), (3.0, "point")])
    u = kit.ease((t - 2.5) / 1.5)
    mix = lambda a, b: tuple(p + (q - p) * u for p, q in zip(a, b))
    kit.look(mix((1.0, -9.5, 2.2), (4.6, -9.6, 0.8)), mix((0.6, 0.5, 0.9), (4.0, 0, -0.7)))
