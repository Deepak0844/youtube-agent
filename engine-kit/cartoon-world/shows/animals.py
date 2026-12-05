"""The animals beside the main person, for the still sheet: line-up, side, three-quarter, close-ups, walking.
`npm run cartoon-world -- sheet animals`. Until the kit has kit.animal, this show loads the files and plays their
actions itself."""
import math

import bpy

DUR = 12.0
EV = []
TEXTS = []
S = {}


def load(kit, name):
    entry = kit.library.catalog["animals"][name]
    had = set(bpy.data.actions)
    objs = kit.library.load(entry["file"])
    clips = {}
    for act in [a for a in bpy.data.actions if a not in had]:
        clips[act.name.split(".")[0]] = kit.library._read(act)
        bpy.data.actions.remove(act)
    rig = next(o for o in objs if o.type == "ARMATURE")
    rig.animation_data_clear()
    root = bpy.data.objects.new(f"animal_{name}", None)
    bpy.context.scene.collection.objects.link(root)
    for o in objs:
        if o.parent is None:
            o.parent = root
    for pb in rig.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return {"root": root, "rig": rig, "clips": clips, "entry": entry}


def put(name, at, turn, move="stand", t=0.0, walking=False):
    a = S[name]
    clip = a["clips"][move]
    n = max(len(v) for v in clip.values()) - 1
    f = (t * 24) % n
    i, w = int(f), f - int(f)
    for b, keys in clip.items():
        (qa, pa), (qb, pb_) = keys[min(i, len(keys) - 1)], keys[min(i + 1, len(keys) - 1)]
        pb = a["rig"].pose.bones[b]
        pb.rotation_quaternion, pb.location = qa.slerp(qb, w), pa.lerp(pb_, w)
    x, y = at
    if walking:
        gone = a["entry"]["stride"]["walk"] * t * 24 / n
        x += gone * math.sin(math.radians(turn))
        y -= gone * math.cos(math.radians(turn))
    a["root"].location, a["root"].rotation_euler = (x, y, 0), (0, 0, math.radians(turn))


def build(kit):
    kit.place("village", light="sunny")
    S["hero"] = kit.person("hero", at=(1.65, 1.2, 0))
    for name in ("cow", "dog"):
        S[name] = load(kit, name)


def update(t, kit):
    k = int(t)
    S["hero"].set(t, at=(1.65, 1.2, 0) if k < 2 else (9, 1.2, 0), turn=0)
    away = (-30, 30)
    if k < 2:  # line-up
        put("cow", (-0.85, 1.5), 55)
        put("dog", (0.65, 0.9), -40)
        kit.look((0.1, -10.0, 2.0), (0.15, 1.2, 0.8))
    elif k < 6:  # the cow side on and three-quarter, then the dog
        who, turn = (("cow", 90), ("cow", 35), ("dog", 90), ("dog", 35))[k - 2]
        put("cow", (-0.2, 1.4) if who == "cow" else away, turn)
        put("dog", (0.0, 1.0) if who == "dog" else away, turn)
        if who == "cow":
            kit.look((-0.2, -6.0, 1.6), (-0.2, 1.4, 0.85))
        else:
            kit.look((0.0, -2.6, 0.85), (0.0, 1.0, 0.4))
    elif k < 8:  # close: the cow's patches and head
        put("cow", (0.0, 1.4), 90 if k == 6 else 20)
        put("dog", away, 0)
        kit.look((-0.9, -1.4, 1.6) if k == 6 else (-0.4, -1.0, 1.7), (0.0, 1.4, 1.2) if k == 6 else (0.3, 0.6, 1.35))
    elif k < 10:  # close: the dog's shoulder and hip
        put("dog", (0.0, 1.0), 90 if k == 8 else 40)
        put("cow", away, 0)
        kit.look((0.0, -0.8, 0.6), (0.0, 1.0, 0.45))
    else:  # walking
        put("cow", (-1.2, 2.1), 90, "walk", t - 10, True)
        put("dog", (-0.7, 0.7), 90, "walk", t - 10, True)
        kit.look((0.0, -8.0, 1.7), (-0.1, 1.3, 0.7))
