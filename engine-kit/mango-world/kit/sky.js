// The sky the camera sees (World.sky): three colours from the horizon up, clouds laid on a flat ceiling, stars at night.
import * as THREE from "three";

const FRAGMENT = `
varying vec3 wDir;
uniform vec3 low, mid, high, cloud;
uniform vec2 edge;
uniform float time, stars;
float h3(vec3 p){p=fract(p*0.3183099+vec3(0.1,0.2,0.3));p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
 return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float s=0.0,w=0.5,total=0.0;for(int k=0;k<5;k++){s+=w*n3(p);total+=w;p*=2.03;w*=0.52;}return s/total;}
void main(){
  vec3 d = normalize(vec3(wDir.x, -wDir.z, wDir.y));  // Blender's directions: Z up
  float y = clamp(d.z, 0.0, 1.0);
  vec3 col = y < 0.17 ? mix(low, mid, y / 0.17) : mix(mid, high, clamp((y - 0.17) / 0.38, 0.0, 1.0));
  vec3 v = d / (d.z + 0.16);
  vec3 q = vec3(v.x * 0.75 + 4.3 + 0.012 * time, v.y + 1.7, 0.0) * 1.15;
  float m = smoothstep(edge.x, edge.y, fbm(q * 1.5)) * step(-0.1, d.z);
  col = mix(col, cloud, m);
  if (stars > 0.5) {
    vec3 s = d * 70.0, cell = floor(s);
    float near = 9.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
      vec3 c = cell + vec3(i, j, k);
      near = min(near, distance(s, c + vec3(h3(c), h3(c + 11.0), h3(c + 23.0))));
    }
    if (near < 0.055 * 2.0) col = vec3(0.807, 0.855, 1.0);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export function sky(light, night) {
  const c = (hex) => ({ value: new THREE.Color(`#${hex}`) });
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      low: c(light.sky[0]), mid: c(light.sky[1]), high: c(light.sky[2]), cloud: c(light.clouds[2]),
      edge: { value: new THREE.Vector2(light.clouds[0], light.clouds[1]) }, time: { value: 0 }, stars: { value: night ? 1 : 0 },
    },
    vertexShader: "varying vec3 wDir; void main(){ wDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: FRAGMENT,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(200, 48, 24), material);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}
