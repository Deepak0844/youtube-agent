"""Outfits kept in a model file of their own, so the hero's file stays small: the same body and bones, no movements
(those come from the hero's file). The catalogue lists each under the person's "files"."""
import math

import bmesh
from mathutils import Vector

from common import add_ball, add_capsule, add_loft, finish, mat, save
from person import EYE, HEAD, HERO_LOOK, hair_short, hands, head_and_face, rigid, shoes, skeleton, top, trousers

V = Vector


def mask(rig, name):
    """A diving mask round both eyes, with its strap round the head: only the frame, so the face shows through."""
    bm = bmesh.new()
    c, wide, high = V((0, -0.192, EYE.z + 0.004)), 0.128, 0.062
    ring = []
    for i in range(41):
        a = math.tau * i / 40
        x, z = math.cos(a), math.sin(a)
        x, z = math.copysign(abs(x) ** 0.6, x) * wide, math.copysign(abs(z) ** 0.6, z) * high  # a rounded oblong
        ring.append(c + V((x, 0.035 * (abs(x) / wide) ** 2 - 0.012 * (1 - abs(x) / wide), z)))
    add_loft(bm, ring, [(0.013, 0.02)] * len(ring), 10, (0, 1, 0))
    strap = []
    for i in range(25):
        a = math.radians(48 - 276 * i / 24)  # from one side of the frame round the back to the other
        strap.append(HEAD + V((0.192 * math.cos(a), 0.010 - 0.196 * math.sin(a), 0.03)))
    add_loft(bm, strap, [(0.010, 0.022)] * len(strap), 8, (0, 0, 1))
    rigid(finish(name, bm, mat("mask", "1B2A3A", 0.4)), rig, "head")


def tank(rig, name):
    """An air tank on the back, with a valve on top and a band round the chest."""
    bm = bmesh.new()
    add_capsule(bm, [(0, 0.205, 0.86), (0, 0.205, 1.02), (0, 0.205, 1.18)], [0.082, 0.085, 0.080], 20)
    rigid(finish(name, bm, mat("tank", "F2C230", 0.35, 0.2)), rig, "chest")
    bm = bmesh.new()
    add_ball(bm, (0, 0.205, 1.29), (0.03, 0.03, 0.04), None, 2)
    band = [V((0.178 * math.cos(a), 0.118 * math.sin(a), 1.08)) for a in (math.tau * i / 40 for i in range(41))]
    add_loft(bm, band, [(0.006, 0.022)] * len(band), 8, (0, 0, 1))
    rigid(finish(f"{name}_straps", bm, mat("strap", "20252B", 0.6)), rig, "chest")


def fins(rig, name, colour):
    """A long flat fin on each foot, its blade forwards of the toes."""
    for side, s in (("L", 1), ("R", -1)):
        bm = bmesh.new()
        x = s * 0.092
        add_loft(bm, [(x, -0.06, 0.032), (x, -0.20, 0.026), (x, -0.36, 0.020), (x, -0.48, 0.016)], [(0.058, 0.018), (0.075, 0.010), (0.095, 0.007), (0.108, 0.005)], 14, (1, 0, 0), 3)
        rigid(finish(f"{name}_{side.lower()}", bm, mat("fin", colour, 0.5)), rig, f"foot.{side}")


def bubble(rig, name):
    """A clear round helmet over the whole head, with a ring where it meets the suit: the face shows through."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=4, radius=0.255)
    c = HEAD + V((0, -0.012, 0.035))
    for v in bm.verts:
        v.co += c
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < 1.30], context="VERTS")
    glass = mat("visor", "DDF1FF", 0.05)
    b = next(n for n in glass.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Alpha"].default_value = 0.16
    glass.surface_render_method = "BLENDED"
    o = finish(name, bm, glass)
    o.visible_shadow = False
    rigid(o, rig, "head")
    bm = bmesh.new()
    ring = [V((0.19 * math.cos(a), 0.012 + 0.19 * math.sin(a), 1.285)) for a in (math.tau * i / 40 for i in range(41))]
    add_loft(bm, ring, [(0.03, 0.022)] * len(ring), 10, (0, 0, 1))
    rigid(finish(f"{name}_ring", bm, mat("ring", "A9B2BE", 0.35, 0.5)), rig, "chest")


def pack(rig, name):
    """The box on the back that keeps the astronaut alive."""
    bm = bmesh.new()
    add_loft(bm, [(0, 0.17, 0.86), (0, 0.18, 1.02), (0, 0.17, 1.20)], [(0.15, 0.07), (0.16, 0.075), (0.15, 0.07)], 16, (1, 0, 0), 4)
    rigid(finish(name, bm, mat("pack", "E6E9EE", 0.5)), rig, "chest")
    bm = bmesh.new()
    add_ball(bm, (0.07, 0.25, 1.10), (0.025, 0.012, 0.025), None, 2)
    add_ball(bm, (-0.07, 0.25, 1.10), (0.025, 0.012, 0.025), None, 2)
    rigid(finish(f"{name}_lights", bm, mat("pack_light", "E2553A", 0.4)), rig, "chest")


def hero_astronaut():
    look = HERO_LOOK
    rig = skeleton()
    head_and_face(rig, look)
    hands(rig, look)
    hair_short(rig, "outfit_astronaut_hair", look["hair"], flat=True)
    top(rig, "outfit_astronaut_suit", "F2F4F7", 1.0, collar=None, fat=0.012, rough=0.7)
    trousers(rig, "outfit_astronaut_legs", "F2F4F7", rough=0.7, tucked=True)
    shoes(rig, "outfit_astronaut_boots", "8C96A3", "5E6673", boot=True)
    pack(rig, "outfit_astronaut_pack")
    bubble(rig, "outfit_astronaut_helmet")
    save("person-hero-astronaut")


def hero_diver():
    look = HERO_LOOK
    rig = skeleton()
    head_and_face(rig, look)
    hands(rig, look)
    hair_short(rig, "outfit_diver_hair", look["hair"], flat=True)
    mask(rig, "outfit_diver_mask")
    top(rig, "outfit_diver_suit", "1C3D63", 1.0, collar=None, rough=0.55)
    trousers(rig, "outfit_diver_legs", "1C3D63", rough=0.55, tucked=True)
    shoes(rig, "outfit_diver_boots", "22272E", "22272E", boot=True)
    tank(rig, "outfit_diver_tank")
    fins(rig, "outfit_diver_fin", "16A6B8")
    save("person-hero-diver")


MAKERS = {"person-hero-diver": hero_diver, "person-hero-astronaut": hero_astronaut}
FILES = {"hero": {"diver": "person-hero-diver.glb", "astronaut": "person-hero-astronaut.glb"}}
