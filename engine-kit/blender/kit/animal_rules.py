"""Pure rules for animals, no bpy. Held equal to mango-world/kit/animal-rules.js by tests/unit/animals.test.ts."""
import math

PLACES = ("street", "village", "beach", "city")  # where animals may be; in "home" only the dog
WHERE = "Animals go in street, village, beach or city; only the dog goes in home."
FPS = 24
FADE = 0.25  # seconds from one movement into the next, as for people


def animal_frame(frames, loops, seconds=None, metres=None, stride=None):
    """Which frame of a movement: by metres walked when given, else by time; looped or held at the end."""
    f = metres / stride * frames if metres is not None else max(0.0, seconds) * FPS
    return f % frames if loops else min(f, frames)


def _ease(x):
    k = max(0.0, min(1.0, x))
    return k * k * (3 - 2 * k)


def animal_going(path, t):
    """How much it is on its way (0 to 1). Stretches that follow on without a stop are one walk, so the legs never
    fade towards standing at a corner while the body still moves: that would slide the planted feet."""
    w, run = 0.0, None
    for (a, p), (b, q) in zip(path, path[1:]):
        if math.dist(p, q) >= 0.02:
            run = (run[0], b) if run and run[1] == a else (a, b)
        else:
            run = None
        if run and run[0] <= t <= run[1] + FADE:
            w = max(w, min(_ease((t - run[0]) / FADE), _ease((run[1] - t) / FADE + 0.2)))
    return w


RISE = 0.9  # seconds to get up from rest: an animal does not spring up


def run_share(speeds, run_from, scale=1.0):
    """How much the legs run (0 walk, 1 run), from speeds sampled over the last FADE seconds, oldest first: a change of
    pace blends over FADE instead of jumping in one frame."""
    share = sum(1 for v in speeds if v / scale > run_from) / len(speeds)
    return _ease(share)


def animal_acting(moves, t):
    """[move, seconds since it began, weight] for the moves showing at t (one, or two while fading). Moves sorted by
    time; leaving rest takes RISE, any other change FADE."""
    i = max((k for k, (a, _) in enumerate(moves) if a <= t), default=0)
    now = [moves[i][1], t - moves[i][0], 1]
    if i == 0:
        return [now]
    fade = RISE if moves[i - 1][1] == "rest" else FADE
    w = _ease((t - moves[i][0]) / fade)
    if w >= 1:
        return [now]
    return [[moves[i - 1][1], t - moves[i - 1][0], 1 - w], [moves[i][1], t - moves[i][0], w]]


def rise_check(moves, path):
    """A path may not start while the animal lies down or is still getting up: its legs would snap straight up."""
    moves = animal_moves(moves)
    for (a, p), (_, q) in zip(path, path[1:]):
        if math.dist(p, q) < 0.02:
            continue
        i = max((k for k, (s, _) in enumerate(moves) if s <= a), default=0)
        if moves[i][1] == "rest":
            raise ValueError(f'The animal is lying down at {a:g} s: give it "stand" before its path moves.')
        if i and moves[i - 1][1] == "rest" and a - moves[i][0] < RISE:
            raise ValueError(f"The animal is still getting up at {a:g} s: start its path {RISE:g} s after stand.")
    return None


def animal_moves(moves):
    """A film's moves by time; two at the same time keep the order given (the later one is the one that shows)."""
    return sorted(moves or [(0.0, "stand")], key=lambda m: m[0])


def animal_check(path, look):
    """What set() cannot follow, refused in words before it turns into a crash."""
    if path is not None and len(path) == 0:
        raise ValueError("An animal's path needs at least one [seconds, [x, y, z]].")
    if look is not None and not (len(look) == 3 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in look)):
        raise ValueError("An animal's look is a point [x, y, z].")
    return None


def animal_place(animal, place):
    if place in PLACES or (place == "home" and animal == "dog"):
        return None
    raise ValueError(f'"{animal}" cannot be in {place}. {WHERE}')


def animal_eye(t, seed, mood):
    """How tall the eyes are: shut in a blink, wide when alarmed."""
    if mood == "alarmed":
        return 1.15
    return 0.08 if (t + seed) % 4.1 < 0.12 else 1


def animal_look(target, place, facing, scale, head_z):
    """Degrees to turn the head towards a point: side (round the upright, within 70) and up (within 35)."""
    dx, dy, dz = (target[i] - place[i] for i in range(3))
    a = math.radians(-facing)
    x = (dx * math.cos(a) - dy * math.sin(a)) / scale
    y = (dx * math.sin(a) + dy * math.cos(a)) / scale
    z = dz / scale - head_z
    side = max(-70.0, min(70.0, math.degrees(math.atan2(x, -y))))
    up = max(-35.0, min(35.0, math.degrees(math.atan2(z, math.hypot(x, y)))))
    return (side + 0.0, up + 0.0)
