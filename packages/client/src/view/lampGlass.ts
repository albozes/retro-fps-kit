import { Mesh, Vector3 } from "three";
import type { MeshLambertMaterial, Object3D, PointLight } from "three";
import { LevelError } from "./levelEffects.ts";
import type { LightPool } from "./lightPool.ts";
import { copyMaterial } from "./materials.ts";

/** A lamp of the layout belongs to a glass within this distance. */
const REACH = 1.5;

/**
 * The glass of the lamps in finished art: each mesh `LAMP_<n>` shines with the color and the strength of the nearest lamp of
 * the layout. A rule that switches or dims the lamps then changes the glass too, without any own code.
 */
export class LampGlass {
  private readonly found: { readonly material: MeshLambertMaterial; readonly lamp: PointLight }[] = [];
  private readonly lights: LightPool;

  constructor(lights: LightPool) {
    this.lights = lights;
  }

  find(scene: Object3D): void {
    scene.updateMatrixWorld(true);
    scene.traverse((mesh) => {
      if (!(mesh instanceof Mesh) || !mesh.name.startsWith("LAMP_")) return;
      mesh.geometry.computeBoundingBox();
      const middle = mesh.localToWorld((mesh.geometry.boundingBox as { getCenter(to: Vector3): Vector3 }).getCenter(new Vector3()));
      const lamp = this.lights.nearest(middle, REACH);
      if (!lamp) throw new LevelError(`The lamp glass "${mesh.name}" has no lamp within ${REACH} m. Put a "lamp" line at x ${middle.x.toFixed(1)}, z ${middle.z.toFixed(1)} into the layout.`);
      // One lamp, one material: each lamp has its own strength.
      const material = copyMaterial(mesh.material as MeshLambertMaterial);
      // A glass with a picture shines through it: a painted shade, a glowing egg.
      if (material.map) material.emissiveMap = material.map;
      mesh.material = material;
      mesh.castShadow = false;
      this.found.push({ material, lamp });
    });
  }

  update(): void {
    for (const { material, lamp } of this.found) material.emissive.copy(lamp.color).multiplyScalar(lamp.intensity / (lamp.userData.full as number));
  }
}
