import { AdditiveBlending, Color, DataTexture, Group, InstancedMesh, LatheGeometry, LinearFilter, Matrix4, MeshBasicMaterial, PointLight, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector2 } from "three";
import type { Level } from "@kit/sim";
import sea from "@game/data/view/sea.json" with { type: "json" };

let glowMap: DataTexture | undefined;

/** A soft round glow. It has smooth filtering, because a lantern glow is large on the screen. */
function glowTexture(): DataTexture {
  if (glowMap) return glowMap;
  const size = 64;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let i = 0; i < size * size; i += 1) {
    const d = Math.hypot((i % size) + 0.5 - size / 2, Math.floor(i / size) + 0.5 - size / 2) / (size / 2 - 1);
    data[i * 4 + 3] = Math.round(255 * Math.max(0, 1 - d) ** 2.4);
  }
  glowMap = new DataTexture(data, size, size);
  glowMap.magFilter = glowMap.minFilter = LinearFilter;
  glowMap.needsUpdate = true;
  return glowMap;
}

/** The outline of a round paper lantern: [radius, height], for a lantern with the radius 1. The first and last parts are the wooden caps. */
const OUTLINE = [[0, -1.1], [0.44, -1.1], [0.44, -0.92], [0.8, -0.62], [1, -0.12], [0.96, 0.3], [0.72, 0.7], [0.44, 0.92], [0.44, 1.1], [0, 1.1]] as const;

let paperMap: DataTexture | undefined;

/** Paper on bamboo rings, white: the color of the lamp tints it. The light comes from the middle, and the caps are dark. */
function paperTexture(): DataTexture {
  if (paperMap) return paperMap;
  const [width, height] = [128, 64];
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i += 1) {
    const u = ((i % width) + 0.5) / width;
    const v = (Math.floor(i / width) + 0.5) / height;
    // The lathe gives each part of the outline the same share of v.
    const cap = v < 2 / 9 || v > 7 / 9;
    const ring = Math.abs(((v * 18) % 1) - 0.5) < 0.1 ? 0.72 : 1;
    const rib = 0.7 + 0.3 * Math.abs(Math.sin(u * Math.PI * 12)) ** 0.3;
    const glow = 0.45 + 0.55 * Math.exp(-(((v - 0.52) / 0.2) ** 2));
    data.fill(Math.round(255 * (cap ? 0.16 : ring * rib * glow)), i * 4, i * 4 + 3);
  }
  paperMap = new DataTexture(data, width, height);
  paperMap.colorSpace = SRGBColorSpace;
  paperMap.magFilter = paperMap.minFilter = LinearFilter;
  paperMap.needsUpdate = true;
  return paperMap;
}

/**
 * The lanterns of a level (`lamps` in the level file): a plain ball, or a paper lantern (`paper` in sea.json), with a soft glow and a light.
 * The light pool of the game view (`lightPool.ts`) decides which lights shine.
 */
export function createLamps(lamps: NonNullable<Level["lamps"]>): { group: Group; lights: PointLight[] } {
  const { radius, candela, decay, glowMeters, glow } = sea.lamps;
  const group = new Group();
  group.name = "lamps";
  const shape = sea.lamps.paper ? new LatheGeometry(OUTLINE.map(([r, y]) => new Vector2(r * radius, y * radius)), 12) : new SphereGeometry(radius, 12, 8);
  const balls = new InstancedMesh(shape, new MeshBasicMaterial({ map: sea.lamps.paper ? paperTexture() : null, fog: true }), lamps.length);
  const glows = new Map<string, SpriteMaterial>();
  const lights = lamps.map(({ position, color, power, range, bare, art }, i) => {
    // A bare lamp is only a light, and a lamp of the art has its own shape. Its ball has no size.
    balls.setMatrixAt(i, bare || art ? new Matrix4().makeScale(0, 0, 0) : new Matrix4().setPosition(...position));
    // The paper has a deeper color than the light that it gives. The tone mapping makes bright colors pale.
    const paper = new Color(color);
    const { h, l } = paper.getHSL({ h: 0, s: 0, l: 0 });
    balls.setColorAt(i, sea.lamps.paper ? paper.setHSL(h < 0.1 ? h * 0.7 : h, 1, l * 0.86) : paper);
    let material = glows.get(color);
    if (!material) {
      material = new SpriteMaterial({ map: glowTexture(), color, opacity: glow, blending: AdditiveBlending, depthWrite: false, fog: true });
      glows.set(color, material);
    }
    if (!bare) {
      const sprite = new Sprite(material);
      sprite.position.set(...position);
      sprite.scale.setScalar(glowMeters);
      group.add(sprite);
    }
    const light = new PointLight(color, candela * power, range, decay);
    light.position.set(...position);
    light.userData.full = light.intensity;
    group.add(light);
    return light;
  });
  group.add(balls);
  return { group, lights };
}
