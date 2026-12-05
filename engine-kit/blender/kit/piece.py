"""A ready cut-open piece from the library: its model, its named parts and the catalogue's label points. Written by the
app, not by a film. One class per piece (piece_water.py, ...) moves the parts and draws what flows.

A part is every object whose name starts with "<part>_". Parts are never parented to each other: a part is moved by a
matrix in the piece's own space, and point() carries the catalogue point by that same matrix."""
import bpy
from mathutils import Matrix, Vector

from cast import FilmError
import piece_rules


def rule(fn, *args, **kw):
    """Runs a pure rule; its ValueError becomes the kit's film error."""
    try:
        return fn(*args, **kw)
    except (ValueError, TypeError) as e:
        raise FilmError(str(e)) from None


class Piece:
    def __init__(self, kit, name, at, scale):
        self.kit, self.name = kit, name
        self.entry = kit.library.catalog["pieces"][name]
        self.at, self.scale = tuple(at), scale
        self.root = bpy.data.objects.new(f"piece_{name}", None)
        kit.scene.collection.objects.link(self.root)
        self.root.location, self.root.scale = self.at, (scale,) * 3
        self.objects = kit.library.copy(self.entry["file"])
        for o in self.objects:
            o.parent = self.root
            if any(s.material and s.material.surface_render_method == "BLENDED" for s in o.material_slots):
                o.visible_shadow = False  # see-through: no solid shadow inside
        self.rest = {o: o.matrix_basis.copy() for o in self.objects}
        self.names = list(self.entry["parts"])
        self.moved = {}
        self._own = {}  # material -> its glowing copy, for mark
        self._set = False
        self._drawn = False  # a frame has been drawn: from now on point() needs set() first

    def part(self, name):
        rule(piece_rules.known, self.name, self.names, name)
        return self.named(name)

    def named(self, prefix):
        """Every object of a part, or of a model node that is not a part (such as "tank-water")."""
        return [o for o in self.objects if o.name.startswith(prefix + "_")]

    def move(self, name, matrix):
        """Places a part by a matrix in the piece's space, from where it was built."""
        self.moved[name] = matrix
        for o in self.named(name):
            o.matrix_basis = matrix @ self.rest[o]

    def point(self, name):
        rule(piece_rules.known, self.name, self.names, name)
        rule(piece_rules.ready, self.name, self._set, self._drawn)
        p = self.moved.get(name, Matrix()) @ Vector(self.entry["parts"][name])
        return tuple(piece_rules.placed(list(p), self.at, self.scale))

    def where(self, p):
        """A point of the piece's own space in the scene."""
        return Vector(piece_rules.placed(list(p), self.at, self.scale))

    def show(self, on):
        for o in self.objects:
            o.hide_render = not on

    def mark(self, name):
        """Lights one part (or none) with a glowing copy of its own material."""
        if name is not None:
            rule(piece_rules.known, self.name, self.names, name)
        for o in self.objects:
            lit = name is not None and o.name.startswith(name + "_")
            for s in o.material_slots:
                base = s.material.get("piece_base") and bpy.data.materials.get(s.material["piece_base"]) or s.material
                if lit:
                    if base not in self._own:
                        m = base.copy()
                        m["piece_base"] = base.name
                        b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                        b.inputs["Emission Color"].default_value = (1.0, 0.75, 0.2, 1)
                        b.inputs["Emission Strength"].default_value = 0.25 if base.surface_render_method == "BLENDED" else 0.6  # a see-through part would turn milky
                        self._own[base] = m
                    s.link = "OBJECT"
                    s.material = self._own[base]
                else:
                    s.material = base

    def began(self):
        self._set = True

    def finish(self):
        """At the end of each update: a piece the film did not set this time is hidden."""
        if not self._set:
            self.hide()
        self._set = False
        self._drawn = True

    def hide(self):
        self.show(False)
