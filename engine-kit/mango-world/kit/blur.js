// Softens only what lies behind the point the camera is set on, by as much as the Blender kit's lens would:
// for a 50 mm lens at f/(3.2 / (blur * far)), a point far behind spreads over about 21 * blur pixels (radius) of 1920.
import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

const RADIUS = 20.8;

export function blurPass(camera, depth, width, height) {
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: depth }, texel: { value: new THREE.Vector2(1 / width, 1 / height) },
      near: { value: camera.near }, far: { value: camera.far }, focus: { value: 10 }, size: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
varying vec2 vUv;
uniform sampler2D tDiffuse, tDepth;
uniform vec2 texel;
uniform float near, far, focus, size;
float radius(vec2 uv){
  float z = (near * far) / (far - texture2D(tDepth, uv).x * (far - near));
  return size * max(0.0, 1.0 - focus / z);
}
void main(){
  float mine = radius(vUv);
  vec4 sum = texture2D(tDiffuse, vUv);
  if (mine > 0.5) {
    float total = 1.0;
    for (int i = 1; i < 48; i++) {
      float f = sqrt(float(i) / 48.0), a = float(i) * 2.39996;
      vec2 uv = vUv + vec2(cos(a), sin(a)) * f * mine * texel;
      float w = smoothstep(f * mine - 1.0, f * mine + 1.0, radius(uv));  // a sharp thing in front does not smear
      sum += texture2D(tDiffuse, uv) * w;
      total += w;
    }
    sum /= total;
  }
  gl_FragColor = sum;
}`,
  });
  pass.aim = (focusAt, blur) => {
    pass.enabled = blur > 0.01;
    pass.uniforms.focus.value = focusAt;
    pass.uniforms.size.value = (RADIUS * blur * height) / 1920;
    pass.uniforms.far.value = camera.far;
  };
  pass.aim(10, 0);
  return pass;
}
