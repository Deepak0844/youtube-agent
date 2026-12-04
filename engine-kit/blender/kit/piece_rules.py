"""Pure rules of the ready cut-open pieces: what may move and where it is. No bpy, so the tests run them without Blender.
engine-kit/mango-world/kit/piece-rules.js holds the same rules; tests/unit/pieces-rules.test.ts holds the two equal.
Errors are ValueError; the piece classes raise them again as the kit's film error."""


def amount(name, value):
    """A level or amount from 0 to 1, never silently changed."""
    if not 0.0 <= value <= 1.0:
        raise ValueError(f"{name} must be from 0 to 1.")
    return float(value)


def known(piece, parts, name):
    if name not in parts:
        raise ValueError(f'"{name}" is not a part of {piece}. Parts: {", ".join(parts)}.')
    return name


def placed(point, at, scale):
    return [a + p * scale for p, a in zip(point, at)]


def water_state(sump, tank, pump, tap, rising=None, falling=None, drain=None):
    """What flows in home water now. The float switches the pump off when the tank is full; a dry sump stops it too."""
    sump, tank, tap = amount("sump", sump), amount("tank", tank), amount("tap", tap)
    for name, v in (("rising", rising), ("falling", falling), ("drain", drain)):
        if v is not None:
            amount(name, v)
    on = bool(pump) and sump > 0.05 and tank < 1
    rising = rising if rising is not None else (1.0 if on else 0.0)
    falling = falling if falling is not None else (1.0 if tank > 0 else 0.0)
    tap = tap if tank > 0 and falling >= 1 else 0.0
    drain = 0.0 if tap == 0 else (drain if drain is not None else tap)
    return {"pump": on, "rising": rising, "falling": falling, "tap": tap, "drain": drain}
