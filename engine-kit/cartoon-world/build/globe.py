"""The Earth for the space place: a round globe of land and sea, no borders (they are easy to get wrong). Made from
Natural Earth's land outlines (data/ne_110m_land.geojson, public domain). Radius 1; the place scales it.

How it lies, the same as place_rules.globe_point: latitude 0 longitude 0 faces -y, the north pole is +z, east +x."""
import json
import math
import os

import bmesh
import bpy

from common import mat, save

HERE = os.path.dirname(os.path.abspath(__file__))
TRIANGLES = 20480  # at most


def icy(lon, lat):
    """Antarctica and Greenland are white."""
    return lat < -60 or (lat > 59 and -75 < lon < -10)


def outlines():
    """Each land polygon as (bounding box, outer ring, holes), rings as [(lon, lat), ...]."""
    with open(os.path.join(HERE, "data", "ne_110m_land.geojson"), encoding="utf-8") as f:
        data = json.load(f)
    out = []
    for feature in data["features"]:
        g = feature["geometry"]
        for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
            ring = poly[0]
            box = (min(p[0] for p in ring), max(p[0] for p in ring), min(p[1] for p in ring), max(p[1] for p in ring))
            out.append((box, ring, poly[1:]))
    return out


def inside(lon, lat, ring):
    hit = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > lat) != (y2 > lat) and lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit


def on_land(lon, lat, polys):
    for (x0, x1, y0, y1), ring, holes in polys:
        if x0 <= lon <= x1 and y0 <= lat <= y1 and inside(lon, lat, ring) and not any(inside(lon, lat, h) for h in holes):
            return True
    return False


def globe():
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=6, radius=1.0)
    assert len(bm.faces) <= TRIANGLES, len(bm.faces)
    polys = outlines()
    for f in bm.faces:
        c = f.calc_center_median().normalized()
        lat, lon = math.degrees(math.asin(max(-1.0, min(1.0, c.z)))), math.degrees(math.atan2(c.x, -c.y))
        f.material_index = (2 if icy(lon, lat) else 1) if on_land(lon, lat, polys) else 0
        f.smooth = True
    me = bpy.data.meshes.new("globe")
    bm.to_mesh(me)
    bm.free()
    for m in (mat("sea", "2B78C6", 0.65), mat("land", "5DAE4F", 0.8), mat("ice", "EEF3F6", 0.6)):
        me.materials.append(m)
    o = bpy.data.objects.new("globe", me)
    bpy.context.scene.collection.objects.link(o)
    save("globe")


MAKERS = {"globe": globe}
INFO = {"globe": {"group": "space", "colours": ["2B78C6", "5DAE4F", "EEF3F6"]}}
