// What a material's last name word gives it (cast.dress in the Blender kit): a patchy colour and small bumps, worked
// out in the shader from the object's own coordinates.

export const NOISE = `
float wh3(vec3 p){p=fract(p*0.3183099+vec3(0.1,0.2,0.3));p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float wn3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
 return mix(mix(mix(wh3(i),wh3(i+vec3(1,0,0)),f.x),mix(wh3(i+vec3(0,1,0)),wh3(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(wh3(i+vec3(0,0,1)),wh3(i+vec3(1,0,1)),f.x),mix(wh3(i+vec3(0,1,1)),wh3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float wfbm(vec3 p){float s=0.0,w=1.0,total=0.0;for(int k=0;k<5;k++){s+=w*wn3(p);total+=w;p=p*2.03+7.1;w*=0.62;}return s/total;}
`;

export const kindOf = (name) => name.split(".")[0].split("_").pop();

/** zUp: the shape's own coordinates are Blender's (built here); a loaded model file's are Y up. */
export function dress(material, surfaces, zUp = false) {
  const s = surfaces[kindOf(material.name)];
  if (!s || material.userData.dressed) return material;
  material.userData.dressed = true;
  const [size, vary, bumps, st] = s;
  const stretch = zUp ? st : [st[0], st[2], st[1]];
  const scale = stretch.map((v) => v * size);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wScale = { value: { x: scale[0], y: scale[1], z: scale[2] } };
    shader.uniforms.wVary = { value: vary };
    shader.uniforms.wBump = { value: bumps };
    shader.vertexShader = "varying vec3 wSurf;\n" + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nwSurf = position;");
    shader.fragmentShader =
      "varying vec3 wSurf;\nuniform vec3 wScale;\nuniform float wVary;\nuniform float wBump;\n" + NOISE +
      shader.fragmentShader
        .replace("#include <color_fragment>", `#include <color_fragment>
  float wH = wfbm(wSurf * wScale);
  diffuseColor.rgb = min(vec3(1.0), diffuseColor.rgb * mix(1.0 - wVary, 1.0 + wVary, smoothstep(0.34, 0.66, wH)));`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
  {
    vec3 wSx = dFdx(-vViewPosition), wSy = dFdy(-vViewPosition);
    vec3 wR1 = cross(wSy, normal), wR2 = cross(normal, wSx);
    float wDet = dot(wSx, wR1) * faceDirection;
    float wHm = wH * 0.05 * wBump;
    vec3 wGrad = sign(wDet) * (dFdx(wHm) * wR1 + dFdy(wHm) * wR2);
    if (wBump > 0.0) normal = normalize(abs(wDet) * normal - wGrad);
  }`);
  };
  material.customProgramCacheKey = () => "surface";
  material.needsUpdate = true;
  return material;
}
