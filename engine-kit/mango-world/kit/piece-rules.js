// Pure rules of the ready cut-open pieces, the same as engine-kit/blender/kit/piece_rules.py (held equal by
// tests/unit/pieces-rules.test.ts). Errors are plain Errors; the piece classes throw them again as film errors.

/** A level or amount from 0 to 1, never silently changed. */
export function amount(name, value) {
  if (!(value >= 0 && value <= 1)) throw new Error(`${name} must be from 0 to 1.`);
  return value;
}

export function known(piece, parts, name) {
  if (!parts.includes(name)) throw new Error(`"${name}" is not a part of ${piece}. Parts: ${parts.join(", ")}.`);
  return name;
}

export function placed(point, at, scale) {
  return point.map((p, i) => at[i] + p * scale);
}

/** What flows in home water now. The float switches the pump off when the tank is full; a dry sump stops it too. */
export function waterState({ sump, tank, pump, tap, rising = null, falling = null, drain = null }) {
  amount("sump", sump);
  amount("tank", tank);
  amount("tap", tap);
  for (const [name, v] of [["rising", rising], ["falling", falling], ["drain", drain]]) if (v !== null && v !== undefined) amount(name, v);
  const on = Boolean(pump) && sump > 0.05 && tank < 1;
  const r = rising ?? (on ? 1 : 0);
  const f = falling ?? (tank > 0 ? 1 : 0);
  const t = tank > 0 && f >= 1 ? tap : 0;
  const d = t === 0 ? 0 : (drain ?? t);
  return { pump: on, rising: r, falling: f, tap: t, drain: d };
}
