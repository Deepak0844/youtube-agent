// The data centre's moving parts: the browser side of engine-kit/blender/kit/place_datacentre.py (Lamps, RackDoor).
import * as THREE from "three";
import { lampOn } from "../place-rules.js";

/** The lamps that blink, made here from the exported list (they are not in the model file). */
export function lamps(m, root, handle) {
  const box = new THREE.BoxGeometry(m.size, m.size, m.size);
  const looks = {};
  const all = m.at.map(([x, y, z, colour]) => {
    looks[colour] ??= new THREE.MeshBasicMaterial({ color: `#${colour}`, toneMapped: false });
    const lamp = new THREE.Mesh(box, looks[colour]);
    lamp.position.set(x, y, z);
    root.add(lamp);
    return lamp;
  });
  return (t) => {
    for (const [i, lamp] of all.entries()) lamp.visible = lampOn(t, i, handle.state.busy);
  };
}

/** The one rack door that opens; its hinge is the model node's own origin. */
export function rackDoor(m, base, handle) {
  const door = base.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(m.name));
  if (!door) throw new Error(`the data centre has no ${m.name}`);
  return () => {
    door.rotation.y = (m.swing * handle.state.door * Math.PI) / 180;
  };
}
