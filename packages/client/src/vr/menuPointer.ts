// What a hand shows before a menu: a thin ray of light that starts at the finger and fades away, and a ring that lies on
// the thing it points at. The ring closes while the hand presses.
import { Color, CylinderGeometry, Mesh, PlaneGeometry, Quaternion, ShaderMaterial, Vector3 } from "three";
import data from "../data/vr.json" with { type: "json" };
import type { Object3D } from "three";
import type { Place } from "./rig.ts";

const { ray, ring } = data.menu.pointer;
const AHEAD = new Vector3(0, 0, -1);

const plain = { transparent: true, depthWrite: false, toneMapped: false } as const;

export class MenuPointer {
  /** The start and the direction of the light in the room. */
  private readonly ray: Mesh<CylinderGeometry, ShaderMaterial>;
  private readonly ring: Mesh<PlaneGeometry, ShaderMaterial>;
  private press = 0;

  constructor(room: Object3D, accent: string) {
    const color = { value: new Color(accent) };
    this.ray = new Mesh(
      new CylinderGeometry(ray.end, ray.start, 1, 12, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2),
      new ShaderMaterial({
        ...plain,
        uniforms: { color, strength: { value: 1 }, rest: { value: 0 } },
        vertexShader: `varying float along;
varying vec3 n;
varying vec3 v;
void main() {
  along = -position.z;
  vec4 seen = modelViewMatrix * vec4(position, 1.0);
  n = normalMatrix * normal;
  v = -seen.xyz;
  gl_Position = projectionMatrix * seen;
}`,
        fragmentShader: `uniform vec3 color;
uniform float strength;
uniform float rest;
varying float along;
varying vec3 n;
varying vec3 v;
void main() {
  float soft = smoothstep(0.1, 0.9, abs(dot(normalize(n), normalize(v))));
  float light = mix(1.0, rest, smoothstep(0.0, 1.0, along)) * smoothstep(0.0, 0.03, along);
  gl_FragColor = vec4(mix(color, vec3(1.0), 0.15 * (1.0 - along)), soft * light * strength);
  #include <colorspace_fragment>
}`,
      }),
    );
    this.ring = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        ...plain,
        depthTest: false,
        uniforms: { color, press: { value: 0 } },
        vertexShader: "varying vec2 at;\nvoid main() { at = position.xy * 2.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `uniform vec3 color;
uniform float press;
varying vec2 at;
void main() {
  float away = length(at);
  float edge = fwidth(away) * 1.2;
  float size = mix(0.56, 0.36, press);
  float line = 1.0 - smoothstep(0.075, 0.075 + edge, abs(away - size));
  float heart = 1.0 - smoothstep(mix(0.13, 0.3, press), mix(0.13, 0.3, press) + edge, away);
  float light = max(line, heart);
  // A soft shadow: the ring shows on a light paper and on a dark one.
  float shade = smoothstep(1.0, 0.45, away) * 0.5;
  gl_FragColor = vec4(mix(vec3(0.0), mix(color, vec3(1.0), heart * 0.6), light), max(light, shade));
  #include <colorspace_fragment>
}`,
      }),
    );
    this.ray.renderOrder = 3;
    this.ring.renderOrder = 4;
    this.ray.frustumCulled = false;
    room.add(this.ray, this.ring);
    this.hide();
  }

  hide(): void {
    this.ray.visible = this.ring.visible = false;
  }

  /**
   * `tip`: the end of the finger, from the palm. `hit`: how far the thing is that the hand points at, and its turn in the
   * room. `leads`: this is the hand that presses. The other one has only a weak light.
   */
  show(hand: Place, tip: Vector3 | undefined, hit: { readonly long: number; readonly turn: Quaternion } | undefined, pressed: boolean, leads: boolean, seconds: number): void {
    const ahead = AHEAD.clone().applyQuaternion(hand.turn);
    const from = (tip ?? new Vector3(0, 0, -0.05)).clone().applyQuaternion(hand.turn).add(hand.position);
    const end = hit ? hand.position.clone().addScaledVector(ahead, hit.long) : from.clone().addScaledVector(ahead, ray.freeMeters);
    const way = end.clone().sub(from);
    const long = way.length();
    this.ray.visible = long > 0.02;
    this.ray.position.copy(from);
    this.ray.quaternion.setFromUnitVectors(AHEAD, way.divideScalar(long || 1));
    this.ray.scale.z = long;
    const { strength, rest } = this.ray.material.uniforms;
    strength!.value = leads ? ray.opacity : ray.opacity * ray.otherShare;
    rest!.value = hit && leads ? ray.restShare : 0;
    this.press += ((pressed ? 1 : 0) - this.press) * Math.min(1, seconds * 22);
    this.ring.visible = hit !== undefined && leads;
    if (!hit) return;
    this.ring.position.copy(end);
    this.ring.quaternion.copy(hit.turn);
    this.ring.scale.setScalar(ring.share * Math.max(ring.nearMeters, hit.long));
    this.ring.material.uniforms.press!.value = this.press;
  }

  dispose(): void {
    for (const { geometry, material } of [this.ray, this.ring]) {
      geometry.dispose();
      material.dispose();
    }
  }
}
