// What stands on a wet road shows in it. Blender traces this; here the scene is drawn once more from under the road,
// and the asphalt takes that picture in place of the flat fill it would otherwise mirror.
import * as THREE from "three";

export class Mirror {
  /** road: the wet meshes, already in the scene. hidden: what no mirror shows (rain). */
  constructor(road, width, height, hidden = []) {
    road[0].updateWorldMatrix(true, false);
    this.level = new THREE.Box3().setFromObject(road[0]).max.y;
    this.target = new THREE.WebGLRenderTarget(width / 2, height / 2, { samples: 4, type: THREE.HalfFloatType });
    this.matrix = new THREE.Matrix4();
    this.camera = new THREE.PerspectiveCamera();
    this.materials = new Set(road.map((mesh) => mesh.material));
    this.hidden = hidden;
    for (const material of this.materials) this.take(material);
  }

  take(material) {
    const before = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      shader.uniforms.mMap = { value: this.target.texture };
      shader.uniforms.mMatrix = { value: this.matrix };
      shader.vertexShader =
        "uniform mat4 mMatrix;\nvarying vec4 mAt;\n" +
        shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nmAt = mMatrix * modelMatrix * vec4(transformed, 1.0);");
      shader.fragmentShader =
        "uniform sampler2D mMap;\nvarying vec4 mAt;\n" +
        shader.fragmentShader.replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
  {
    // the small bumps shake the picture, and a road is not glass: five looks, drawn out downwards
    vec2 mUv = mAt.xy / mAt.w + (normal.xy - nonPerturbedNormal.xy) * 0.03;
    vec3 mSum = vec3(0.0);
    for (int k = -2; k <= 2; k++) mSum += texture2D(mMap, mUv + vec2(float(k) * 0.0012, float(k) * 0.005)).rgb;
    radiance = mSum / 5.0;
  }`);
    };
    material.customProgramCacheKey = () => `${key}-mirror`;
    material.needsUpdate = true;
  }

  render(renderer, scene, camera) {
    camera.updateMatrixWorld();
    const flip = (v) => v.setY(2 * this.level - v.y);
    const from = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).add(from);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    up.y = -up.y;
    this.camera.position.copy(flip(from));
    this.camera.up.copy(up);
    this.camera.lookAt(flip(ahead));
    this.camera.updateMatrixWorld();
    this.camera.projectionMatrix.copy(camera.projectionMatrix);
    this.camera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(this.camera.projectionMatrix).multiply(this.camera.matrixWorldInverse);

    const shown = this.hidden.map((o) => o.visible);
    for (const o of this.hidden) o.visible = false;
    for (const m of this.materials) m.visible = false; // the road cannot be drawn into the picture it reads
    const planes = renderer.clippingPlanes;
    renderer.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, 1, 0), -(this.level + 0.01))]; // nothing from under it
    renderer.setRenderTarget(this.target);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(null);
    renderer.clippingPlanes = planes;
    for (const m of this.materials) m.visible = true;
    this.hidden.forEach((o, i) => (o.visible = shown[i]));
  }
}
