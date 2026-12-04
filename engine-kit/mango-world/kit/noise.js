// Smooth patchy chance in space, in place of Blender's mathutils.noise: about -0.7 to 0.7, the same on every page.
const frac = (x) => x - Math.floor(x);

function corner(x, y, z) {
  let a = frac(x * 0.3183099 + 0.1) * 17;
  let b = frac(y * 0.3183099 + 0.2) * 17;
  let c = frac(z * 0.3183099 + 0.3) * 17;
  return frac(a * b * c * (a + b + c));
}

export function noise(x, y, z) {
  const i = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [x - i[0], y - i[1], z - i[2]].map((f) => f * f * (3 - 2 * f));
  const mix = (a, b, k) => a + (b - a) * k;
  const at = (dx, dy, dz) => corner(i[0] + dx, i[1] + dy, i[2] + dz);
  const low = mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v);
  const high = mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v);
  return (mix(low, high, w) - 0.5) * 1.4;
}
