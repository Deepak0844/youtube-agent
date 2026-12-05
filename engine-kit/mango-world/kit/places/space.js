// The Earth from space: the browser side of engine-kit/blender/kit/place_space.py (Globe). The stars are in the
// place's model file; here the globe turns so the city the film chose faces the camera.
import { globeTurn } from "../place-rules.js";

export function turnGlobe(globe, handle) {
  return () => {
    const [w, x, y, z] = globeTurn(handle.state.face, handle.state.spin);
    globe.quaternion.set(x, y, z, w);
  };
}
