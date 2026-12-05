"""A petrol engine, cut open, one or four cylinders. Written by the app, not by a film. Everything follows the crank
angle: pistons and rods on the crank, valves by the stroke, the spark, and the gas over each piston."""
import math

from mathutils import Matrix, Vector

from cast import FilmError
import piece_rules
from piece import Piece, rule

GAS = {"intake": ("9FD8F2", 0.0), "compression": ("5FA8E0", 0.0), "power": ("FF8A2A", 2.0), "exhaust": ("8C8C8C", 0.0)}  # colour, glow


def lin(h):
    return tuple((v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)))


class Engine(Piece):
    def __init__(self, kit, cylinders, at, scale):
        if isinstance(cylinders, bool) or not isinstance(cylinders, (int, float)) or cylinders not in (1, 4):
            raise FilmError("kit.engine has cylinders 1 or 4.")
        cylinders = int(cylinders)  # 4.0 is 4: its model is engine-4
        super().__init__(kit, f"engine-{cylinders}", at, scale)
        self.n, v = cylinders, self.entry["values"]
        self.v = v
        self.gas, self.flash = {}, {}
        spark = kit.mat("piece_spark", "FFF1A8", rough=0.2, glow=6.0)
        for k in range(1, cylinders + 1):
            for o in self.named(self._name("gas", k)):  # own colour for each cylinder's gas
                for s in o.material_slots:
                    s.link = "OBJECT"
                    s.material = s.material.copy()
                    self.gas[k] = s.material
            x = v["cylinders"][k - 1]
            self.flash[k] = kit.ball(f"spark_{k}", self.where((x, v["y"], v["head"] - 0.03)), 0.05 * scale, spark, sub=2)
            self.flash[k].visible_shadow = False

    def _name(self, part, k):
        return part if self.n == 1 else f"{part}-{k}"

    def phase(self, angle, cylinder=1):
        return rule(piece_rules.engine_state, angle, cylinder)["phase"]

    def set(self, t, angle=0.0, fuel=True, mark=None, show=True):
        """The whole engine at crank angle `angle` in degrees (0: piston 1 at the top, intake starting)."""
        v = self.v
        r, l, ys, zc = v["crank"], v["rod"], v["y"], v["middle"]
        turn = "Y" if v["axis"] == "y" else "X"
        self.began()
        self.show(show)
        middle = Vector(self.entry["parts"]["crank"])
        self.move("crank", Matrix.Translation(middle) @ Matrix.Rotation(math.radians(angle), 4, turn) @ Matrix.Translation(-middle))
        for k in range(1, self.n + 1):
            x = v["cylinders"][k - 1]
            c = angle - piece_rules.ENGINE_OFFSETS[k]
            a = math.radians(c)
            pin = Vector((x + r * math.sin(a), ys, zc + r * math.cos(a))) if turn == "Y" else Vector((x, ys - r * math.sin(a), zc + r * math.cos(a)))
            rest = Vector((x, ys, zc + r))
            lean = math.asin(-r * math.sin(a) / l)
            self.move(self._name("connecting-rod", k), Matrix.Translation(pin) @ Matrix.Rotation(lean, 4, turn) @ Matrix.Translation(-rest))
            high = zc + piece_rules.piston(c, r, l)
            self.move(self._name("piston", k), Matrix.Translation((0, 0, high - (zc + r + l))))
            s = rule(piece_rules.engine_state, angle, k)
            self.move(self._name("intake-valve", k), Matrix.Translation((0, 0, -v["valve"] * s["intake"])))
            self.move(self._name("exhaust-valve", k), Matrix.Translation((0, 0, -v["valve"] * s["exhaust"])))
            crown = high + v["crown"]
            tall = max(1e-3, v["head"] - crown)
            base = Vector((x, ys, 0.0))
            self.move(self._name("gas", k), Matrix.Translation(base + Vector((0, 0, crown))) @ Matrix.Diagonal((1, 1, tall, 1)) @ Matrix.Translation(-base))
            for o in self.named(self._name("gas", k)):
                o.hide_render = not (show and fuel)
            colour, glow = GAS[s["phase"]]
            b = next(n for n in self.gas[k].node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            b.inputs["Base Color"].default_value = (*lin(colour), 1)
            b.inputs["Emission Color"].default_value = (*lin(colour), 1)
            b.inputs["Emission Strength"].default_value = glow
            flash = s["spark"] if fuel else 0.0
            self.flash[k].hide_render = not (show and flash > 0)
            self.flash[k].scale = (max(flash, 1e-3) * 0.05 * self.scale,) * 3
        self.mark(mark)

    def hide(self):
        super().hide()
        for o in self.flash.values():
            o.hide_render = True
