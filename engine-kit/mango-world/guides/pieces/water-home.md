# Home water, cut open

How water goes from the ground sump up to the roof tank, down to the kitchen tap, and out by the drain. Ready made: never draw any of its parts yourself.

## Make it

In `build`, after `await kit.place("street", { light: "sunny", cut: 3 })` (any place with `cut` 2 or more, default `around` and `size`):
`w = await kit.waterHome({ x: 0 })`. It draws the ground and the two rooms dug into it, so use no `kit.ground` or `kit.borewell` in the same film.

Size: 2.8 m wide (x from x-1.4 to x+1.4), 0.8 m deep (y 0 to 0.8), from 1.4 m below ground to 4.2 m up. The house is cut open at y = 0; the camera looks from -y.

## Every update

`w.set(t, { sump: 0.8, tank: 0.5, pump: false, tap: 0, rising: null, falling: null, drain: null, mark: null, show: true })`
- `sump`, `tank`: how full, 0 to 1. The float in the tank rides on the water.
- `pump`: ask the pump to run. It only runs while the sump has water and the tank is not full (the float stops it).
- `tap`: how far the tap is open, 0 to 1. Water comes out only while the tank has water.
- `rising`, `falling`, `drain`: leave them out; give a number 0 to 1 only to slow one flow.
- `mark`: one part name to light up while you talk about it, or null.
- A piece you do not `set` on an update is hidden.

Parts: `sump`, `pump`, `rising-pipe`, `tank`, `float`, `down-pipe`, `tap`, `sink`, `drain-bend`, `drain-pipe`.

## Labels and people

`w.point("tank")` is where a part is now (the float moves); use it for `kit.label(id, x, y, { point })` in `build`, and for a person's `look` (in `update`, after this piece's `.set(t, ...)`).
Stand a person beside the house, for example at `[x + 2.0, 0.45, 0]`; never in front of the cut face (y below 0).

Camera, whole piece: `kit.look([x + 0.4, -11.5, 2.4], [x + 0.2, 0.4, 1.45])`. The kitchen: `kit.look([x + 0.9, -4.6, 1.3], [x + 0.7, 0.4, 0.6])`.
