// The home (world.home): its fan turns, and when it is dark outside it lights its own lamps.
import * as THREE from "three";

/** fan: the library object put at the ceiling. */
export const turnFan = (fan) => (t) => {
  fan.rotation.z = Math.PI * 2 * 0.9 * t;
};

/**
 * The room's lamps in this light, as Blender has them: watts over the whole sphere, so candela is watts / 4 pi.
 * They cast no shadows: each would cost the room drawn six times more.
 */
export function roomLights(lamps, root, size) {
  for (const { kind, at, power, colour, angle, blend, way } of lamps) {
    const candela = (power * size * size) / (4 * Math.PI);
    const lamp = kind === "spot" ? new THREE.SpotLight(0xffffff, candela, 0, (angle * Math.PI) / 360, blend, 2) : new THREE.PointLight(0xffffff, candela, 0, 2);
    lamp.color.setRGB(...colour);
    lamp.position.set(...at);
    if (kind === "spot") {
      lamp.target.position.set(...at.map((v, i) => v + way[i]));
      root.add(lamp.target);
    }
    root.add(lamp);
  }
}
