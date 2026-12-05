"""Pure rules for animals, no bpy. Held equal to mango-world/kit/animal-rules.js by tests/unit/animals.test.ts."""
import math

PLACES = ("street", "village", "beach", "city")  # where animals may be; in "home" only the dog
WHERE = "Animals go in street, village, beach or city; only the dog goes in home."
FPS = 24


def animal_frame(frames, loops, seconds=None, metres=None, stride=None):
    """Which frame of a movement: by metres walked when given, else by time; looped or held at the end."""
    f = metres / stride * frames if metres is not None else max(0.0, seconds) * FPS
    return f % frames if loops else min(f, frames)


def gait(speed, run_from):
    return "run" if speed > run_from else "walk"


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
