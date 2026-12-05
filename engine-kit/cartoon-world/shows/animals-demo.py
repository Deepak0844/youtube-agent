"""A village lane: the hero walks, his dog beside him on a path that speeds up and slows; the cow stands and watches him.
A word caption comes while the dog's head is behind it. 10 s. `npm run cartoon-world -- clip animals-demo`.
Prints `slide <metres>`: the most a planted foot of the dog moves during one step (more than 0.03 is a fault)."""
import bpy

DUR = 10.0
EV = []
TEXTS = []
S = {}
HERO = [(0.0, (-3.6, 1.0, 0.0)), (8.0, (1.6, 1.0, 0.0))]
DOG = [(0.0, (-3.0, 0.5, 0.0)), (3.0, (-2.1, 0.5, 0.0)), (6.0, (-0.75, 0.5, 0.0)), (8.0, (-0.25, 0.5, 0.0))]


def slide(dog):
    """The most any planted foot moves over the ground during one step of the steady walk (getting going and stopping,
    0 to 0.6 s and after 7.4 s, are blends, not steps), sampled every 1/24 s."""
    worst = 0.0
    for foot in ("front_foot.L", "front_foot.R", "back_foot.L", "back_foot.R"):
        spots = []
        for i in range(round(0.6 * 24), round(7.4 * 24) + 1):
            dog.set(i / 24, path=DOG)
            bpy.context.view_layer.update()
            spots.append(dog.rig.matrix_world @ dog.rig.pose.bones[foot].tail)
        low = min(p.z for p in spots)
        start, steps = None, []
        for p in spots + [None]:
            if p is not None and p.z <= low + 0.003:  # down on the ground; a paw still landing is a few mm above
                start = p if start is None else start
                steps.append(((p.x - start.x) ** 2 + (p.y - start.y) ** 2) ** 0.5)
            else:
                start = None
        worst = max([worst, *steps])
    return worst


def build(kit):
    kit.place("village", light="sunny")
    S["hero"] = kit.person("hero", at=HERO[0][1], turn=90)
    S["dog"] = kit.animal("dog", at=DOG[0][1], turn=90)
    S["cow"] = kit.animal("cow", coat="white-black", at=(0.9, 2.6, 0.0), turn=-35)
    bpy.context.view_layer.update()
    print(f"slide {slide(S['dog']):.3f}")


def update(t, kit):
    hero = kit.travel(HERO, t)[0]
    S["hero"].set(t, path=HERO, turn=90)
    S["dog"].set(t, path=DOG, turn=90, look=(hero.x, hero.y, 1.5) if t >= 8.0 else None)
    S["cow"].set(t, look=(hero.x, hero.y, 1.5))
    if 5.5 <= t < 8.6:
        x = kit.travel(DOG, t)[0].x
        kit.look((x + 0.3, -1.6, 0.3), (x + 0.3, 0.5, 0.2))
    else:
        kit.look((-1.0, -9.5, 1.6), (-1.0, 1.2, 0.7))
