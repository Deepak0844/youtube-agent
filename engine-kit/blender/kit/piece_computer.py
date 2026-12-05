"""A computer, cut open: a desktop with its side cover off, or a server that slides out of its rack and opens.
Written by the app, not by a film. The fan turns, data runs along the board's paths, the processor warms."""
import math

from mathutils import Matrix, Vector

import piece_rules
from piece import Piece, rule

PACKET = (0.018, 0.018, 0.06)  # a bright packet of data on a board path
HINGE = {"desktop": ((-0.65, 0.0, 0.0), "Z", -110.0), "server": ((0.0, 0.95, 1.37), "X", -100.0)}  # the cover's hinge, axis, degrees open
AXIS = {"desktop": Vector((0, -1, 0)), "server": Vector((0, 0, 1))}  # the fan's axle


def about(point, matrix):
    """A turn about a point."""
    return Matrix.Translation(point) @ matrix @ Matrix.Translation(-Vector(point))


class Computer(Piece):
    def __init__(self, kit, form, at, scale):
        rule(piece_rules.computer_state, form)
        super().__init__(kit, form, at, scale)
        self.form = form
        self.hot = {}
        for o in [*self.named("processor"), *self.named("cooler")]:  # own copies, so heat glows only here
            for s in o.material_slots:
                if s.material not in self.hot:
                    self.hot[s.material] = s.material.copy()
                s.link = "OBJECT"
                s.material = self.hot[s.material]
        shine = kit.mat("piece_data", "7FE3FF", rough=0.2, glow=2.5)
        self.packets = {k: kit.ball(f"data_{k}", (0, 0, 0), PACKET, shine, sub=2) for k in self.entry["paths"]}
        for o in self.packets.values():
            o.visible_shadow = False
            o.rotation_mode = "QUATERNION"

    def set(self, t, open=0.0, power=False, spun=0.0, data=None, heat=0.0, out=0.0, mark=None, show=True):
        """The whole computer at the moment t."""
        s = rule(piece_rules.computer_state, self.form, open, power, spun, data, heat, out)
        self.began()
        self.show(show)
        slide = Matrix.Translation((0, -self.entry["values"]["out"] * s["out"], 0))
        for name in self.names:
            self.move(name, slide)
        hinge, axis, most = HINGE[self.form]
        self.move("cover", slide @ about(hinge, Matrix.Rotation(math.radians(most * s["open"]), 4, axis)))
        self.move("fan", slide @ about(self.entry["parts"]["fan"], Matrix.Rotation(math.radians(s["fan"]), 4, AXIS[self.form])))
        for m in self.hot.values():
            b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            b.inputs["Emission Color"].default_value = (1.0, 0.35, 0.08, 1)
            b.inputs["Emission Strength"].default_value = 1.5 * s["heat"]
        for k, o in self.packets.items():
            on = show and k in s["data"]
            o.hide_render = not on
            if on:
                pts = [list(slide @ Vector(p)) for p in self.entry["paths"][k]]
                gone = s["data"][k] % 1 * piece_rules.path_length(pts)  # a negative number of loops runs backwards
                o.location = self.where(piece_rules.at_distance(pts, gone))
                o.rotation_quaternion = Vector(self._way(pts, gone)).to_track_quat("Z", "Y")
        self.mark(mark)
        return s

    @staticmethod
    def _way(pts, at):
        """The direction of the path at a distance along it (a packet is long along it, so either way reads)."""
        return list((Vector(piece_rules.at_distance(pts, at + 0.01)) - Vector(piece_rules.at_distance(pts, at - 0.01))).normalized())

    def hide(self):
        super().hide()
        for o in self.packets.values():
            o.hide_render = True
