# A petrol engine, cut open

The four strokes of a petrol engine: intake, compression, power, exhaust. One cylinder, or four in a row. Ready made: never draw any of its parts yourself.

## Make it

In `build`: `e = await kit.engine({ cylinders: 1, at: [0, 0, 0], scale: 1 })`; `cylinders: 4` for the four-cylinder engine. Any place; a workshop corner of the street or village reads well.

Size at scale 1: one cylinder is 1.6 m wide and 2.8 m high (shown big so its parts read on a phone); four cylinders are 3 m wide and 2.4 m high. Both stand from y 0 to 0.8; the camera looks from -y.

## Every update

`e.set(t, { angle: 0, fuel: true, mark: null, show: true })`
- `angle`: the crank angle in degrees, worked out from t, for example `angle: t * 90` (slow) or `t * 720` (fast). 0 is piston 1 at the top with intake starting. Every 720 degrees is one full cycle of four strokes.
- `fuel: false`: no spark and no coloured gas (to show the moving parts alone).
- `mark`: one part name to light up, or null. A piece you do not `set` on an update is hidden.
- `e.phase(angle, cylinder)` says `"intake"`, `"compression"`, `"power"` or `"exhaust"`: use it to time captions and labels to the stroke you show.
- The gas over each piston is light blue on intake, deeper blue while squeezed, orange on power, grey on exhaust. The spark flashes at the start of power.

Parts, one cylinder: `cylinder`, `piston`, `connecting-rod`, `crank`, `intake-valve`, `exhaust-valve`, `spark-plug`, `intake-pipe`, `exhaust-pipe`.
Four cylinders: `piston-1` to `piston-4`, and the same for `connecting-rod`, `intake-valve`, `exhaust-valve`, `spark-plug` and `cylinder`; `crank`, `intake-pipe` and `exhaust-pipe` are shared. They fire in the order 1, 3, 4, 2. All four-cylinder names: `cylinder-1`, `cylinder-2`, `cylinder-3`, `cylinder-4`, `piston-1`, `piston-2`, `piston-3`, `piston-4`, `connecting-rod-1`, `connecting-rod-2`, `connecting-rod-3`, `connecting-rod-4`, `intake-valve-1`, `intake-valve-2`, `intake-valve-3`, `intake-valve-4`, `exhaust-valve-1`, `exhaust-valve-2`, `exhaust-valve-3`, `exhaust-valve-4`, `spark-plug-1`, `spark-plug-2`, `spark-plug-3`, `spark-plug-4`.

## Labels and people

`e.point("piston")` is where a part is now (it follows the crank); use it for a person's `look` (in `update`, after this piece's `.set(t, ...)`). A label's point is set once, in `build`: label parts that stand still (`cylinder`, `spark-plug`, `intake-pipe`, `exhaust-pipe`, `crank`).
A person stands beside it, for example at `[2.0, 0.4, 0]`.

Camera on one cylinder: `kit.look([0.2, -6.5, 1.6], [0, 0.4, 1.5])`. On four: `kit.look([0, -7.5, 1.5], [0, 0.4, 1.3])`.
Show one full slow cycle with each stroke named before speeding up.
