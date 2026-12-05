# A computer, cut open

A desktop tower with its side cover off, or a server that slides out of its rack and opens its lid. Ready made: never draw any of its parts yourself.

## Make it

In `build`: `pc = await kit.computer({ form: "desktop", at: [0, 0, 0], scale: 1 })`; `form: "server"` for the rack. Any place; indoors (home or city) reads best.

Size at scale 1: the desktop is 1.3 m wide and 1.95 m high (shown big so its parts read on a phone); the server rack is 1.8 m wide and 2.4 m high, its open server at chest height (1.0 to 1.4 m). Both stand from y 0 to 1; the camera looks from -y.

## Every update

`pc.set(t, { open: 0, power: false, spun: 0, data: null, heat: 0, out: 0, mark: null, show: true })`
- `open`: 0 closed, 1 the cover (desktop) or lid (server) fully open.
- `power`: on or off. Off: the fan stands, no data moves, no heat.
- `spun`: how many turns the fan has made so far; raise it with time, for example `spun: t * 4`.
- `data`: `{path: loops travelled}`, for example `{"storage-memory": t * 0.8}`; a negative number runs backwards. Paths: `network-board`, `storage-memory`, `memory-processor`, `processor-network`.
- `heat`: 0 to 1, the processor and cooler glow warm.
- `out`: server only, 0 in the rack, 1 slid out towards the camera.
- `mark`: one part name to light up, or null. A piece you do not `set` on an update is hidden.

Parts: `case`, `board`, `processor`, `cooler`, `memory`, `storage`, `power-supply`, `fan`, `network-port`.

## Labels and people

`pc.point("memory")` is where a part is now (it follows `out`); use it for a person's `look` (in `update`, after this piece's `.set(t, ...)`), and for `kit.label(id, x, y, { point })` in `build` (a label's point is set once: label a slid-out server's parts only where it stays).
A person stands beside it, for example at `[1.2, 0.5, 0]`, never in front of the open side.

Camera on the desktop's parts: `kit.look([0.1, -3.6, 1.3], [0, 0.7, 1.2])`. On a slid-out server from above: `kit.look([0, -2.0, 2.6], [0, 0, 1.1])`.
