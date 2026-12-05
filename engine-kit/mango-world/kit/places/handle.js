// What kit.place returns: the place's named points, and what a film may set on it for one frame (world.World.set/point).
import { pick } from "../maths.js";
import { checkSet, earthSpot } from "../place-rules.js";

export class PlaceHandle {
  constructor(name, info, root, light) {
    this.name = name;
    this.light = light;
    this.root = root;
    this.points = info.points ?? {};
    this.defaults = info.sets ?? {};
    this.state = { ...this.defaults };
  }

  /** What the film changes in the place at this moment; it holds for this frame only. */
  set(t, values = {}) {
    const keys = Object.keys(this.defaults);
    if (!keys.length) throw new Error(`"${this.name}" has nothing to set.`);
    for (const [k, v] of Object.entries(values)) {
      if (!keys.includes(k)) throw new Error(`${this.name} sets ${keys.join(", ")}; not "${k}".`);
      this.state[k] = checkSet(this.name, this.light, k, v);
    }
  }

  /** Where a named point of the place is, in the film's units. In space a city (or [latitude, longitude]) is a point
   * too, null while it is on the far side of the Earth. */
  point(name) {
    const { position: at, scale } = this.root;
    if (this.name === "space" && !(name in this.points)) {
      const spot = earthSpot(name, this.state.face, this.state.spin);
      return spot === null ? null : [at.x + scale.x * spot[0], at.y + scale.y * spot[1], at.z + scale.z * spot[2]];
    }
    const p = this.points[pick("point", name, Object.keys(this.points))];
    return [at.x + scale.x * p[0], at.y + scale.y * p[1], at.z + scale.z * p[2]];
  }

  reset() {
    this.state = { ...this.defaults };
  }
}
