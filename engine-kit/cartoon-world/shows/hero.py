"""The main person's picture sheet: one pose for each second. Drawn by `npm run cartoon-world -- sheet hero`."""
import math

import bpy

CELLS = [  # words, outfit, mood, move, seconds into it, seen from (degrees), metres wide, height looked at
    ("everyday", "everyday", "happy", "stand", 0.4, 14, 1.15, 0.88), ("work", "work", "happy", "stand", 0.4, 14, 1.15, 0.88), ("rain", "rain", "happy", "stand", 0.4, 14, 1.15, 0.88), ("from behind", "everyday", "happy", "stand", 0.4, 165, 1.15, 0.88),
    ("happy face", "everyday", "happy", "stand", 0.4, 10, 0.52, 1.46), ("worried", "everyday", "worried", "stand", 0.4, 10, 0.52, 1.46), ("shocked", "everyday", "shocked", "stand", 0.4, 10, 0.52, 1.46), ("angry", "everyday", "angry", "stand", 0.4, 10, 0.52, 1.46),
    ("tired", "everyday", "tired", "stand", 0.4, 10, 0.52, 1.46), ("walk", "everyday", "happy", "walk", 0.04, 62, 1.3, 0.88), ("run", "everyday", "worried", "run", 0.2, 62, 1.4, 0.88), ("wave", "everyday", "happy", "wave", 0.13, 10, 1.25, 0.92),
    ("point", "everyday", "happy", "point", 0.7, 10, 1.5, 0.88), ("think", "everyday", "worried", "think", 0.5, 14, 1.15, 0.88), ("shock", "everyday", "shocked", "shock", 0.8, 10, 1.2, 0.92), ("happy jump", "everyday", "happy", "happy", 0.6, 10, 1.4, 1.1),
    ("carry", "rain", "tired", "carry", 0.4, 40, 1.15, 0.88), ("dig", "work", "tired", "dig", 0.55, 60, 1.3, 0.88), ("hammer", "work", "angry", "hammer", 0.12, 40, 1.25, 0.88), ("sit", "everyday", "happy", "sit", 0.75, 50, 1.2, 0.8),
    ("climb", "work", "happy", "climb", 0.25, 120, 1.2, 0.92), ("slip", "rain", "shocked", "slip", 0.35, 60, 1.6, 0.8), ("slip, after", "rain", "tired", "slip", 1.25, 60, 1.6, 0.6), ("looks round", "everyday", "worried", "stand", 0.4, 10, 0.8, 1.35),
]
DUR = float(len(CELLS))
EV = []
TEXTS = [{"id": f"c{i}", "text": c[0], "style": "caption", "t0": float(i), "t1": i + 1.0} for i, c in enumerate(CELLS)]
S = {}


def ground(kit):
    w = bpy.data.worlds.new("sheet")
    bpy.context.scene.world = w
    b = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
    b.inputs["Color"].default_value, b.inputs["Strength"].default_value = (*kit.lin("BFE0F5"), 1), 0.8
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy, sun.angle = 3.6, 0.05
    kit.link(bpy.data.objects.new("sun", sun)).rotation_euler = (0.85, 0.1, -0.6)
    kit.box("grass", -60, 60, -60, 60, -0.2, 0, kit.mat("grass", "7FBF57", rough=0.9), bevel=0)


def build(kit):
    ground(kit)
    S["who"] = {o: kit.person("hero", o) for o in ("everyday", "work", "rain")}
    for i in range(len(CELLS)):
        kit.caption(f"c{i}", y=0.8)


def update(t, kit):
    i = min(int(t), len(CELLS) - 1)
    _, outfit, mood, move, at, angle, wide, high = CELLS[i]
    for o, p in S["who"].items():
        p.set(at, moves=[(0.0, move)], mood=mood, show=o == outfit, look=(3.0, -1.0, 1.0) if i == len(CELLS) - 1 else None)
    d, a = wide / 0.405, math.radians(angle)
    kit.look((math.sin(a) * d, -math.cos(a) * d, high + d * 0.06), (0, 0, high))
