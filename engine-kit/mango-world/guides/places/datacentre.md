# The data centre

One aisle between two rows of server racks, seen from its front end: blinking lamps on every rack, cable trays overhead, long lights on the ceiling, a cooling unit and a glass door at the back. Use it when the topic happens where the internet's computers live.

## Make it

In `build`: `const place = await kit.place("datacentre", { light: "bright" })`, or `light: "dim"` for a darker hall where the lamps stand out. No `cut`: the data centre has no open ground, so no `kit.ground`, `kit.borewell` or `kit.waterHome` either.

Floor z 0. People stand in the aisle, x -1.2 to 1.2, y 0.3 to 9. The racks are left and right of the aisle from y 1.5 to 9, 2.1 m high. The back wall is at y 9.5.

Points, from `place.point(name)`: `empty-bay` (the floor spot for a server rack, in front of the right row), `door-rack` (the rack whose door opens), `cooling` (the cooling unit), `door` (the door out).

A server that opens: `const server = await kit.computer({ form: "server", at: place.point("empty-bay") })`. Read `ref/guides/pieces/computer.md` for it.

## Every update

`place.set(t, { busy: 0.5, door: 0 })`, on every update that wants other values; without it the place is at these.
- `busy`: 0 to 1, how much of the time each lamp is lit. 0: all dark (a quiet hall); 1: all lit (flat out); between: they blink.
- `door`: 0 shut to 1 open: the door of the rack at `door-rack` swings into the aisle and shows the servers inside.

## Camera

Down the aisle: `kit.look([0, -6.5, 1.7], [0, 4, 1.25])`. A person in the aisle: `kit.look([0.5, -3.2, 1.6], [0.3, 0.9, 1.2])`. The server bay: `kit.look([0.1, -2.8, 1.5], [1.6, 1.0, 1.1])`.
