// The city (world.city): cars cross the far flyover, and when the ground is cut open the pavement has a stone edge.
import { colour } from "../ground.js";
import { box } from "../shapes.js";
import { trafficX } from "../maths.js";

/** things: the library vehicles put on the flyover, in order. */
export const drive = (things, { speed, flip }) => (t) => {
  things.forEach((o, i) => {
    o.position.x = trafficX(i, things.length, speed, flip, t);
  });
};

export const edge = (surfaces) => box("edge", -60, 60, -0.03, 0.02, -0.14, 0.004, colour(surfaces, "edge_concrete", "A9A294", 0.9), 0);
