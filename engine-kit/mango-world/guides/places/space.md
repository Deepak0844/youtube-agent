# The Earth from space

The whole Earth, land and sea (no country borders), with clouds, among the stars. Use it when the topic spans the world: the internet between countries, flights, satellites, time zones.

## Make it

In `build`: `const place = await kit.place("space")` (one light, `space`). No `cut`, no ground: no `kit.ground`, `kit.borewell` or `kit.waterHome`.

The Earth's centre is at (0, 12, 1.6), radius 4.5. An astronaut floats in front of it, x -2 to 2, y -2 to 2, z 0 to 3: `await kit.person("hero", { outfit: "astronaut", at: [-1.6, 0.5, 0.5], turn: -30 })` with the move `float`. The face shows through the clear helmet, so moods read.

Points: `earth` (its centre). Any city of the list, or `[latitude, longitude]`, is a point too: `place.point("Chennai")` is where Chennai is in this frame, or `null` while it is on the far side of the Earth. Show a label on a city only while that city faces the camera. Cities: Chennai, Mumbai, Delhi, Singapore, Dubai, London, New York, Tokyo, Sydney.

## Every update

`place.set(t, { face: "Chennai", spin: 0, routes: null, signal: null, satellites: 0, clouds: true })`, on every update that wants other values; without it the place is at these.
- `face`: the city (or `[latitude, longitude]`) in the middle of the Earth's face. To turn the Earth smoothly, move a `[latitude, longitude]` between two cities over time.
- `spin`: extra whole turns about the pole (0.25 is a quarter turn).
- `routes`: up to 6 lines over the surface, each `[from, to, amount]`; `amount` 0 to 1 is how much of it is drawn, so grow it with time. From and to must differ and not be exactly opposite.
- `signal`: how many times a light has run along each route; grow it with time, for example `signal: (t - 6) * 0.6`. `null` shows no light.
- `satellites`: 0 to 3, how many go round the Earth.
- `clouds`: `true` or `false`.

## Camera

The whole Earth: `kit.look([0, -11, 1.6], [0, 12, 1.6])`, or farther. Do not go much closer than y -4 to the Earth: its coast is drawn in steps that show close up. The astronaut with the Earth behind: `kit.look([-1.5, -4.2, 1.8], [-1, 4, 1.4])`.
