// An object from the library (cast.Thing). hold, open, reach and spout come later.
import { holder } from "./models.js";
import { FilmError } from "./maths.js";

const RAD = Math.PI / 180;

export class Thing {
  constructor(models, gltf, { at = [0, 0, 0], turn = 0, scale = 1, colour = null } = {}) {
    if (colour !== null && !/^[0-9a-fA-F]{6}$/.test(colour)) throw new FilmError(`colour is six letters and digits, such as "E8472F", not "${colour}".`);
    const model = models.finish(gltf.scene.clone(true), colour);
    this.root = holder(model);
    this.at = at;
    this.turn = turn;
    this.scale = scale;
    this.wheels = [];
    model.traverse((o) => {
      if (o.name.startsWith("wheel") && !o.parent.name.startsWith("wheel")) this.wheels.push([o, o.rotation.x, o.position.y]);
    });
    this.set();
  }

  /** rolled: metres driven, turns the wheels. */
  set({ at, turn, rolled = 0, show = true } = {}) {
    this.root.position.set(...(at ?? this.at));
    this.root.rotation.z = (turn ?? this.turn) * RAD;
    this.root.scale.setScalar(this.scale);
    for (const [wheel, rest, radius] of this.wheels) wheel.rotation.x = rest + rolled / Math.max(radius * this.scale, 0.01);
    this.root.visible = show;
  }
}
