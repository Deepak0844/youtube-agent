// Pure rules of the newer places, the same as engine-kit/blender/kit/place_rules.py (held equal by
// tests/unit/places.test.ts). Errors are plain Errors.

/** An amount from 0 to 1, never silently changed. */
export function amount(name, value) {
  if (!(value >= 0 && value <= 1)) throw new Error(`${name} must be from 0 to 1.`);
  return value;
}

const frac = (x) => x - Math.floor(x);

/** Which of the film's places shows: the one kit.go chose this frame, else the first. */
export function shownPlace(chosen, places) {
  if (chosen === null || chosen === undefined) return 0;
  if (!(Number.isInteger(chosen) && chosen >= 0 && chosen < places.length)) throw new Error("kit.go takes a place that kit.place returned.");
  return chosen;
}

/** Whether a data centre lamp is lit at t. Each lamp blinks at its own pace; busy is the share of time it is lit. */
export function lampOn(t, index, busy) {
  amount("busy", busy);
  const rate = 1.5 + (((index * 53 + 7) % 41) / 41) * 2.5;
  const phase = ((index * 37 + 11) % 97) / 97;
  return frac(t * rate + phase) < busy;
}
