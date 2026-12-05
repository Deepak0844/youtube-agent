"""The four animals beside the main person, for the still sheet: line-up, each side on, each three-quarter, all walking.
`npm run cartoon-world -- sheet animals`. Each animal must be known at once at phone size."""
DUR = 12.0
EV = []
TEXTS = []
S = {}
NAMES = ("cow", "buffalo", "goat", "dog")
LINE = {"cow": (-2.0, 2.2), "buffalo": (0.4, 2.6), "goat": (1.4, 1.1), "dog": (-1.0, 0.8)}
HERO = (0.3, 0.6, 0)
AWAY = (-30.0, 30.0)


def build(kit):
    kit.place("village", light="sunny")
    S["hero"] = kit.person("hero", at=HERO)
    for n in NAMES:
        S[n] = kit.animal(n, at=(*LINE[n], 0.0), turn=50)


def update(t, kit):
    k = int(t)
    S["hero"].set(t, at=HERO if k < 2 else (9, 1.6, 0), turn=-20)
    if k < 2 or k >= 10:  # line-up, then all walking
        for i, n in enumerate(NAMES):
            x, y = LINE[n]
            if k >= 10:
                S[n].set(t, path=[(10.0, (x - 0.6, y, 0)), (12.0, (x + 0.6, y, 0))], turn=90)
            else:
                S[n].set(t, at=(x, y, 0), turn=50)
        kit.look((0.3, -10.5, 2.0), (0.3, 1.6, 0.8))
        return
    who = NAMES[(k - 2) % 4]
    turn = 90 if k < 6 else 35
    for n in NAMES:
        S[n].set(t, at=(0.0, 1.4, 0) if n == who else (*AWAY, 0), turn=turn)
    size = kit.library.catalog["animals"][who]["size"]
    far = 1.0 + 2.4 * max(size[1], size[2])  # the whole animal, nose to tail, in the tall picture
    kit.look((0.0, 1.4 - far, 0.55 * size[2]), (0.0, 1.4, 0.45 * size[2]))
