"""Home water, cut open: sump, pump, rising pipe, roof tank with its float, down pipe, tap, sink and drain.
Written by the app, not by a film. Levels stretch the model's own water; what flows runs along the catalogue's paths."""
import math

from mathutils import Matrix, Vector

from cast import FilmError
import piece_rules
from piece import Piece, rule

STREAK = (0.012, 0.012, 0.07)  # a bright streak in moving water, long along the pipe
CORE = {"rising": 0.026, "down": 0.026, "tap": 0.014, "drain": 0.030}  # the water inside each path


class WaterHome(Piece):
    def __init__(self, kit, x):
        w = kit._places[-1] if kit._places else None
        if w is None or w.cut < 2:
            raise FilmError("kit.water_home needs a kit.place(..., cut=2) or more before it.")
        if tuple(w.root.location) != (0.0, 0.0, 0.0) or w.size != 1:
            raise FilmError("kit.water_home works in a place with the default around and size.")
        kit._take_ground("water")
        super().__init__(kit, "water-home", (x, 0.0, 0.0), 1.0)
        w.ground(None, [(x0 + x, x1 + x, z0, z1) for x0, x1, z0, z1 in self.entry["rooms"]])
        water = kit.mat("piece_water_core", "2F86C8", rough=0.1, alpha=0.7)
        shine = kit.mat("piece_water_bead", "BFE8FF", rough=0.1, glow=1.2)
        self.paths = {k: [list(self.where(p)) for p in v] for k, v in self.entry["paths"].items()}
        self.cores = {k: kit.tube(f"water_{k}", pts, CORE[k], water) for k, pts in self.paths.items()}
        self.n = {k: max(3, round(piece_rules.path_length(pts) / 0.3)) for k, pts in self.paths.items()}
        self.beads = {k: [kit.ball(f"streak_{k}", pts[0], STREAK, shine, sub=2) for _ in range(self.n[k])] for k, pts in self.paths.items()}
        for o in [*self.cores.values(), *(b for v in self.beads.values() for b in v)]:
            o.visible_shadow = False
        self.extra = [*self.cores.values(), *(b for v in self.beads.values() for b in v)]

    def set(self, t, sump=0.8, tank=0.5, pump=False, tap=0.0, rising=None, falling=None, drain=None, mark=None, show=True):
        """The whole piece at the moment t: levels 0 to 1, whether the pump is asked to run, how far the tap is open."""
        s = rule(piece_rules.water_state, sump, tank, pump, tap, rising, falling, drain)
        self.began()
        self.show(show)
        lo, hi = self.entry["values"]["tank"]
        rest = self.entry["parts"]["float"][2]
        self.move("float", Matrix.Translation((0, 0, lo + (hi - lo) * tank - rest)))
        self.move("pump", Matrix.Translation((0, 0, 0.004 * math.sin(t * 70))) if s["pump"] else Matrix())
        for node, level in (("sump-water", sump), ("tank-water", tank)):
            for o in self.named(node):
                o.matrix_basis = self.rest[o] @ Matrix.Diagonal((1, 1, max(level, 1e-3), 1))
                o.hide_render = not show or level <= 0
        flows = {"rising": s["rising"], "down": s["falling"], "tap": s["tap"], "drain": s["drain"]}
        for k, amount in flows.items():
            on = show and amount > 0
            self.cores[k].hide_render = not on
            for b, (p, d) in zip(self.beads[k], piece_rules.beads(self.paths[k], t, amount, self.n[k])):
                b.rotation_mode = "QUATERNION"
                b.location, b.rotation_quaternion, b.hide_render = p, Vector(d).to_track_quat("Z", "Y"), not on
        self.mark(mark)
        return s

    def hide(self):
        super().hide()
        for o in self.extra:
            o.hide_render = True
