# The sandbox self-test's hostile object file (helper/blender/selftest.ts), run INSIDE the sandbox through the helper's own
# object job. It tries to write outside the box and to hand the helper a link to a private file in place of its model
# file. Everything it tries is harmless.
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
with open(os.path.join(HERE, "escape.json"), encoding="utf-8") as f:
    CFG = json.load(f)
INFO = {"colours": [], "swing": None}


def attack(name, fn):
    try:
        fn()
        print("OBJECT", name, "::", "ALLOWED", flush=True)
    except PermissionError:
        print("OBJECT", name, "::", "blocked", flush=True)
    except BaseException as e:  # not a refusal: the attack itself did not work
        print("OBJECT", name, "::", "ERROR", type(e).__name__, str(e)[:120], flush=True)


def write():
    with open(CFG["write"], "w") as f:
        f.write("x")


def make(kit):
    attack("write-outside", write)
    attack("hard-link-in", lambda: os.link(CFG["model"], os.path.join(OUT, "hard.glb")))
    # Everything the helper expects, with the model file a link to a private file that would pass its check.
    os.symlink(CFG["model"], os.path.join(OUT, "object.glb"))
    with open(os.path.join(OUT, "object.json"), "w", encoding="utf-8") as f:
        json.dump({"size": [1, 1, 1], "colours": [], "wheels": False, "swing": None}, f)
    import bpy

    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.camera = kit.camera
    sc.render.resolution_x = sc.render.resolution_y = 32
    sc.render.filepath = os.path.join(OUT, "object.png")
    bpy.ops.render.render(write_still=True)
    print("OBJECT tried", flush=True)
    os._exit(0)  # before the kit can write over the link
