import { BufferGeometry, CanvasTexture, DynamicDrawUsage, Float32BufferAttribute, Points, PointsMaterial } from "three";
import type { Vector3 } from "three";
import tuning from "../data/animation.json" with { type: "json" };

const stars = tuning.dazed.stars;

/** A yellow comic star with a dark outline. */
function starTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = size * (i % 2 === 0 ? 0.44 : 0.2);
    const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
    ctx.lineTo(size / 2 + Math.cos(angle) * radius, size / 2 + Math.sin(angle) * radius);
  }
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = stars.outline;
  ctx.stroke();
  ctx.fillStyle = stars.color;
  ctx.fill();
  return new CanvasTexture(canvas);
}

/** A head with stars: the middle of the head in the world, the seconds since the last hit, and an own start angle. */
export interface DizzyHead {
  readonly at: Vector3;
  readonly seconds: number;
  readonly phase: number;
}

/** The places of the stars around the heads: x, y, z for each star. */
export function starPlaces(heads: readonly DizzyHead[]): number[] {
  const places: number[] = [];
  for (const { at, seconds, phase } of heads) {
    if (seconds < stars.afterSeconds) continue;
    const grown = Math.min(1, (seconds - stars.afterSeconds) / stars.growSeconds);
    for (let i = 0; i < stars.count; i += 1) {
      const angle = (seconds * stars.turnsPerSecond + phase + i / stars.count) * Math.PI * 2;
      const bob = Math.sin(angle * 2) * stars.bobMeters;
      places.push(at.x + Math.cos(angle) * stars.radius * grown, at.y + stars.above * grown + bob, at.z + Math.sin(angle) * stars.radius * grown);
    }
  }
  return places;
}

/** The stars around the heads of all beaten guards, in one draw call. */
export class DizzyStars {
  readonly points: Points;
  private readonly geometry = new BufferGeometry();
  private size = 0;

  constructor() {
    this.points = new Points(this.geometry, new PointsMaterial({ size: stars.size, map: starTexture(), alphaTest: 0.5, fog: true }));
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  /** The number of stars that show. Tests read it. */
  get count(): number {
    return this.points.visible ? this.geometry.drawRange.count : 0;
  }

  update(heads: readonly DizzyHead[]): void {
    const places = starPlaces(heads);
    this.points.visible = places.length > 0;
    if (places.length === 0) return;
    if (places.length > this.size) {
      // Room for twice as many, so a fight does not make a new buffer for each guard.
      this.size = places.length * 2;
      this.geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(this.size), 3).setUsage(DynamicDrawUsage));
    }
    const position = this.geometry.getAttribute("position");
    (position.array as Float32Array).set(places);
    position.needsUpdate = true;
    this.geometry.setDrawRange(0, places.length / 3);
  }
}
