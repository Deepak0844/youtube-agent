"""Loads film.py and draws it. Run by the app inside the Blender sandbox; a film never runs this itself.

    run.py -- meta                  what the film says about itself (DUR, EV, TEXTS, LINES) -> out/meta.json
    run.py -- stills T [T ...]      single moments, in the order given -> out/stills/t_<T>.png
    run.py -- frames FROM TO        frames at 24 fps, frame n being time (n-1)/24 -> out/frames/f_NNNN.png
    run.py -- object NAME           one object built by obj_NAME.py, without film.py -> out/object.glb, .json, .png

film.py runs in this same program, so these settings keep films alike; they protect nothing. The sandbox does."""
import importlib.util
import json
import math
import os
import sys
import time
import traceback

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
sys.path.insert(0, HERE)
import objects  # noqa: E402
from kit import FilmError, Kit  # noqa: E402


def picture_size():
    # A 720p film is the same scene drawn smaller: the kit's layout stays in 1080x1920.
    path = os.path.join(OUT, "size.json")
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            if json.load(f) == [720, 1280]:
                return 720, 1280
    return 1080, 1920


SIZE = picture_size()  # read before the film's own code runs


def fail(message):
    print(f"FILM ERROR: {message}", flush=True)
    raise SystemExit(1)


def load_film():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    spec = importlib.util.spec_from_file_location("film", os.path.join(HERE, "film.py"))
    if spec is None or not os.path.isfile(os.path.join(HERE, "film.py")):
        fail("there is no film.py")
    film = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(film)
    for name in ("DUR", "EV", "TEXTS", "build", "update"):
        if not hasattr(film, name):
            fail(f"film.py must define {name}")
    if len(bpy.data.objects):
        fail("film.py must not make anything when it is loaded: put it in build(kit)")
    return film


def settings():
    sc = bpy.context.scene
    r = sc.render
    r.engine = "BLENDER_EEVEE"
    r.resolution_x, r.resolution_y = SIZE
    r.resolution_percentage = 100
    r.fps = 24
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.use_sequencer, r.use_compositing, r.use_motion_blur = False, False, False
    sc.eevee.taa_render_samples = 16
    sc.eevee.use_raytracing = True
    sc.eevee.use_shadows = True
    sc.view_settings.view_transform = "Standard"


def draw(film, kit, t, path):
    film.update(t, kit)
    kit.after_update(t)
    if any(isinstance(c, bpy.types.TextCurve) for c in bpy.data.curves):
        fail("Blender text objects are not allowed: list every text in TEXTS and use kit.caption or kit.label.")
    settings()  # after the film's own code, every time
    bpy.context.scene.camera = kit.camera
    tmp = os.path.join(OUT, "tmp.png")
    bpy.context.scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    kit.draw_cards(tmp)
    os.replace(tmp, path)  # a picture appears under its name only when it is whole


def object_mode(name):
    """The model file of one built object, what is known about it, and a picture to judge it by."""
    global SIZE
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    kit = Kit([])
    library = kit.library
    if not objects.exists(name):
        fail(f"there is no obj_{name}.py (a name is small letters, numbers and hyphens)")
    if name in library.catalog["objects"] or name in library.catalog["people"]:
        fail(f'"{name}" is already in the library: choose another name.')
    parts, entry = objects.load(kit, name)

    # The model file first: the object's own parts only, in plain colours, before anybody else is in the scene.
    bpy.context.view_layer.update()
    for o in bpy.context.view_layer.objects:
        o.select_set(o in parts)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, "object.glb"), export_format="GLB", use_selection=True, export_apply=True, export_yup=True,
        export_texcoords=False, export_cameras=False, export_lights=False, export_animations=False,
    )
    with open(os.path.join(OUT, "object.json"), "w", encoding="utf-8") as f:
        json.dump({k: entry[k] for k in ("size", "colours", "wheels", "swing")}, f)

    # The picture: the object turned three ways in a row, our main person beside it to show how big it is.
    library.adopt(name, parts, entry)
    wide, deep, high = entry["size"]
    x, views = 0.0, []
    for turn in (0, 90, 35):
        a = math.radians(turn)
        across = abs(wide * math.cos(a)) + abs(deep * math.sin(a))
        views.append((x + across / 2, turn))
        x += across + 0.5
    kit.person("hero", at=(-0.9, 0, 0))
    for at, turn in views:
        kit.add(name, at=(at, 0, 0), turn=turn)
    left, right = -1.5, x
    span = max(right - left, max(high, 1.8) * 1.2) * 1.06

    world = bpy.data.worlds.new("object")
    kit.scene.world = world
    sky = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs["Color"].default_value, sky.inputs["Strength"].default_value = (*kit.lin("BFE0F5"), 1), 0.8
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy, sun.angle = 3.6, 0.05
    kit.link(bpy.data.objects.new("sun", sun)).rotation_euler = (0.85, 0.1, -0.6)
    kit.box("floor", left - 20, right + 20, -30, 30, -0.2, 0, kit.mat("grass", "7FBF57", rough=0.9), bevel=0)
    SIZE = (1080, 1080)
    settings()
    kit.camera.data.type, kit.camera.data.ortho_scale = "ORTHO", span
    kit.camera.data.clip_end = 1000
    middle = ((left + right) / 2, 0, max(high, 1.8) / 2)
    kit.look((middle[0], -100, middle[2] + 100 * math.tan(math.radians(14))), middle)
    bpy.context.scene.camera = kit.camera
    tmp = os.path.join(OUT, "tmp.png")
    bpy.context.scene.render.filepath = tmp
    bpy.ops.render.render(write_still=True)
    os.replace(tmp, os.path.join(OUT, "object.png"))


def main(argv):
    mode, rest = argv[0], argv[1:]
    if mode == "object":
        object_mode(rest[0])
        return
    film = load_film()
    if mode == "meta":
        with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
            about = {"dur": film.DUR, "ev": film.EV, "texts": film.TEXTS}
            if hasattr(film, "LINES"):  # when each voice line starts; the app makes the word captions from it
                about["lines"] = film.LINES
            json.dump(about, f, ensure_ascii=False)
        return
    kit = Kit(film.TEXTS)
    settings()
    film.build(kit)
    kit.after_build()
    kit.check_all_placed()
    if mode == "stills":
        os.makedirs(os.path.join(OUT, "stills"), exist_ok=True)
        for name in rest:
            draw(film, kit, float(name), os.path.join(OUT, "stills", f"t_{name}.png"))
            print(f"still {name}", flush=True)
        return
    first, last = int(rest[0]), int(rest[1])
    os.makedirs(os.path.join(OUT, "frames"), exist_ok=True)
    skip = set()
    if os.path.isfile(os.path.join(OUT, "skip.json")):
        with open(os.path.join(OUT, "skip.json"), encoding="utf-8") as f:
            skip = set(json.load(f))
    for n in range(first, last + 1):
        if n in skip:
            continue
        started = time.time()
        draw(film, kit, (n - 1) / 24, os.path.join(OUT, "frames", f"f_{n:04d}.png"))
        print(f"@@ frame {n} {time.time() - started:.1f}s", flush=True)


try:
    main(sys.argv[sys.argv.index("--") + 1:])
except FilmError as e:
    fail(str(e))
except SystemExit:
    raise
except BaseException:
    # The last lines are what the film's author reads.
    lines = traceback.format_exc().strip().splitlines()
    print("FILM ERROR: " + " | ".join(lines[-4:]), flush=True)
    raise SystemExit(1)
