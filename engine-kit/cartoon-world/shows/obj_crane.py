"""A mobile crane: the demo of an object a film builds for itself (`npm run cartoon-world -- object crane`)."""
import math

INFO = {"colours": ["F2B21F", "D8432F"], "swing": {"axis": "x", "closed": 0, "open": -35, "hinge": [0, 0.9, 3.9]}}


def make(kit):
    paint = kit.mat("main_paint", "F2B21F", rough=0.4)
    dark = kit.mat("crane_metal", "2F3640", rough=0.5, metal=0.6)
    rubber = kit.mat("crane_rubber", "1B1E22", rough=0.9)
    glass = kit.mat("crane_glass", "9CCBE8", rough=0.15)
    hub = kit.mat("crane_hub", "C9D1D9", rough=0.35, metal=0.4)
    parts = [
        kit.box("deck", -1.0, 1.0, -2.2, 2.2, 0.65, 1.15, paint, bevel=0.08),
        kit.box("cab", -0.95, 0.95, -2.2, -1.1, 1.15, 2.25, paint, bevel=0.12),
        kit.box("window", -0.8, 0.8, -2.23, -2.18, 1.55, 2.05, glass, bevel=0.02),
        kit.box("turntable", -0.75, 0.75, 0.2, 1.7, 1.15, 1.55, dark, bevel=0.06),
        kit.box("mast", -0.22, 0.22, 0.68, 1.12, 1.5, 3.9, paint, bevel=0.05),
        kit.box("weight", -0.9, 0.9, 1.6, 2.2, 1.15, 1.9, dark, bevel=0.1),
        # the swinging part: it turns about INFO's hinge, at the top of the mast
        kit.box("open_arm", -0.16, 0.16, -2.6, 1.0, 3.8, 4.1, paint, bevel=0.04),
        kit.tube("open_cable", [(0, -2.5, 3.85), (0, -2.5, 2.4)], 0.03, dark),
        kit.ball("open_hook", (0, -2.5, 2.32), 0.13, dark),
    ]
    for side, x in (("l", -1.05), ("r", 1.05)):
        for end, y in (("f", -1.45), ("b", 1.45)):
            # axle along X, bottom of the tyre on z = 0; the square hub shows it turning
            parts.append(kit.cyl(f"wheel_{end}{side}", (x, y, 0.55), 0.55, 0.36, rubber, rot=(0, math.pi / 2, 0)))
            parts.append(kit.box(f"wheel_hub_{end}{side}", x - 0.21, x + 0.21, y - 0.16, y + 0.16, 0.39, 0.71, hub, bevel=0.03))
    return parts
