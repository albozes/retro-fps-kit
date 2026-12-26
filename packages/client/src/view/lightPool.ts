import { Frustum, Group, Matrix4, PointLight, Sphere, Vector3 } from "three";
import type { Camera } from "three";

/**
 * The lamps of a level. The graphics card computes each light of the scene for each pixel, so 55 lamps in ten halls made the
 * level three times slower, also in a hall with 8 lamps. The pool gives the scene a fixed small number of lights. For each
 * picture, they take the place of the lamps whose light can reach the picture, those first whose light
 * is the strongest at the eye (distance as a share of the range). A fixed number matters: three.js
 * compiles all materials again when the number of lights changes.
 *
 * The lamps of the level files (`sources`) stay in their models, invisible. Code that makes them flicker or fade works as before.
 */
export class LightPool {
  readonly group = new Group();
  /** The strength of the lights of the art (`LIGHT_`), which belong to no lamp of the layout. A power cut can dim them. */
  artShare = 1;
  private sources: PointLight[] = [];
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly sphere = new Sphere();
  private readonly eye = new Vector3();
  private inReach = 0;
  private size: number;
  private readonly fadeMeters: number;

  /** size: the most lights at one time. fadeMeters: if there are more lamps, the last ones fade out over this distance. */
  constructor(size: number, fadeMeters: number) {
    this.size = size;
    this.fadeMeters = fadeMeters;
  }

  /** The lamps that can reach the last picture. More than the size means: the farthest ones are dark. Tests read it. */
  get wanted(): number {
    return this.inReach;
  }

  /**
   * Changes the most lights at one time (a new picture quality). three.js compiles the materials again when the number
   * of lights changes, so this costs a moment.
   */
  resize(size: number): void {
    this.size = size;
    const slots = this.group.children as PointLight[];
    for (const slot of slots.slice(size)) {
      slot.removeFromParent();
      slot.dispose();
    }
    while (this.group.children.length < Math.min(size, this.sources.length)) this.group.add(new PointLight("#000000", 0, 1));
  }

  add(source: PointLight): void {
    source.visible = false;
    this.sources.push(source);
    if (this.group.children.length < this.size) this.group.add(new PointLight("#000000", 0, 1));
  }

  /** The lamp of the layout nearest to a place, within so many meters (`LAMP_`, lampGlass.ts). */
  nearest(place: Vector3, meters: number): PointLight | undefined {
    const far = (light: PointLight) => light.getWorldPosition(new Vector3()).distanceTo(place);
    return this.sources.filter((light) => light.userData.full !== undefined && far(light) <= meters).sort((a, b) => far(a) - far(b))[0];
  }

  clear(): void {
    this.artShare = 1;
    this.sources = [];
    for (const light of [...this.group.children]) {
      light.removeFromParent();
      (light as PointLight).dispose();
    }
  }

  /** Chooses the lamps for the next picture. Call it after the last change of the camera and the lamps. */
  update(camera: Camera): void {
    if (this.sources.length === 0) return;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    // `far`: the distance as a share of the range. Never cut it at 0: with many lamps around the player, all would then be
    // equally near, and the fade below would turn all of them off (a dark cabin at the low picture quality).
    const near: { source: PointLight; at: Vector3; far: number }[] = [];
    for (const source of this.sources) {
      if (source.intensity <= 0 || (this.artShare <= 0 && source.userData.full === undefined)) continue;
      const at = source.getWorldPosition(new Vector3());
      this.sphere.set(at, source.distance);
      // A range of 0 means: no limit.
      if (source.distance > 0 && !this.frustum.intersectsSphere(this.sphere)) continue;
      near.push({ source, at, far: source.distance > 0 ? at.distanceTo(this.eye) / source.distance : 0 });
    }
    near.sort((a, b) => a.far - b.far);
    this.inReach = near.length;
    const slots = this.group.children as PointLight[];
    const end = near[slots.length]?.far;
    slots.forEach((slot, i) => {
      const lamp = near[i];
      if (!lamp) {
        slot.intensity = 0;
        // Almost no range: the shader leaves this light out (lampReach.ts). 0 would mean no limit.
        slot.distance = 0.001;
        return;
      }
      const { source, at, far } = lamp;
      slot.position.copy(at);
      slot.color.copy(source.color);
      slot.distance = source.distance;
      slot.decay = source.decay;
      slot.intensity = source.intensity * (source.userData.full === undefined ? this.artShare : 1) * (end === undefined ? 1 : Math.min(1, ((end - far) * (source.distance || 1)) / this.fadeMeters));
    });
  }
}
