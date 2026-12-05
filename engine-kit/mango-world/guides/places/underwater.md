# Under the sea

A seabed of sand, rocks, coral and kelp, seen through blue water: fish swim slow rings and bubbles rise. Use it when the topic happens under the sea: undersea internet cables, divers, sea life.

## Make it

In `build`: `const place = await kit.place("underwater", { light: "shallow" })` (bright water, rays of sun from the surface), or `light: "deep"` (dark blue, a cable lying on the seabed). No `cut`: no `kit.ground`, `kit.borewell` or `kit.waterHome` here.

The seabed is z 0 in front and rises gently behind y 2.5. Keep people in the open water, x -4 to 4, y 0.3 to 2, z 0.3 to 2.5. The surface is 8 m up. In `deep`, the cable lies along x at y 3, from x -24 to 24.

Points, from `place.point(name)`: `rock` (the big rock), `plants` (the kelp clump on the right), `cable` (the middle of the cable; it is there in `shallow` too, as a spot on the sand).

## A diver

`const diver = await kit.person("hero", { outfit: "diver", at: [-3, 0.6, 0.3], turn: -90 })`: mask, air tank and fins; the face shows through the mask, so moods read. Moves: `swim` (lying along the water, arms stroking, fins kicking) and `float` (upright, treading water). On a `path` with `swim` or `float` the legs keep that move; they do not walk. Give the path a z (0.3 to 1.5) so the diver floats off the seabed.

## Every update

`place.set(t, { fish: 1, bubbles: 1, signal: null })`, on every update that wants other values; without it the place is at these.
- `fish`: 0 to 1, how many of the 12 fish are swimming.
- `bubbles`: 0 to 1, how many of the bubbles rise (from the rock, the kelp and a crack in the sand).
- `signal`: `deep` only. Metres a message has travelled along the cable: a bright light runs along it, wrapping round every 48 m. Grow it with time, for example `signal: (t - 5) * 3`. `null` (the default) shows no light. In `shallow` it raises an error.

## Camera

The open water: `kit.look([0, -7, 1.6], [0, 4, 1.2])`. A diver close: `kit.look([0.4, -2.4, 1.6], [-0.4, 0.9, 1.5])`. Along the cable: `kit.look([1.6, -3.6, 1.5], [-0.6, 2.8, 0.5])`. Looking up at the surface: `kit.look([0, -4, 0.6], [0.4, 6, 4])`.
