"""Every movement and mood of the cow and the dog, side by side in the village: stand, walk, run, eat, rest, then up
and walking again, then calm, happy and alarmed while standing. Close shots of the feet while running and of the legs
at rest. 21 s. `npm run cartoon-world -- clip animal-moves`."""
DUR = 21.0
EV = []
TEXTS = []
S = {}
WAY = [(0.0, -5.0), (2.0, -5.0), (5.0, -3.95), (8.0, 0.85), (13.0, 0.85), (15.0, 1.55)]
MOVES = [(0.0, "stand"), (8.0, "eat"), (10.5, "rest"), (12.0, "stand")]  # up a second before it walks on at 13
MOODS = [(15.0, "calm"), (17.0, "happy"), (19.0, "alarmed")]


def path(y):
    return [(t, (x, y, 0.0)) for t, x in WAY]


def build(kit):
    kit.place("village", light="sunny")
    S["cow"] = kit.animal("cow", at=(WAY[0][1], 2.4, 0.0), turn=90)
    S["dog"] = kit.animal("dog", at=(WAY[0][1], 1.0, 0.0), turn=90)


def update(t, kit):
    mood = next((m for a, m in reversed(MOODS) if a <= t), "calm")
    S["cow"].set(t, path=path(2.4), turn=90, moves=MOVES, mood=mood)
    S["dog"].set(t, path=path(1.0), turn=90, moves=MOVES, mood=mood)
    x = kit.travel(path(1.0), t)[0].x
    if 6.0 <= t < 7.5:  # the feet while running
        kit.look((x, -1.4, 0.3), (x, 1.0, 0.25))
    elif 11.5 <= t < 12.8:  # the legs at rest
        kit.look((x + 0.6, -2.8, 0.6), (x, 1.7, 0.35))
    elif t >= 15.0:  # the moods
        kit.look((x - 0.4, -4.2, 1.2), (x - 0.4, 1.7, 0.8))
    else:
        kit.look((x, -7.5, 1.5), (x, 1.6, 0.6))
