import { AdditiveBlending, BoxGeometry, BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Vector3 } from "three";
import type { Scene } from "three";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import { FlyingShots } from "./flyingShots.ts";
import { MuzzleFlashes } from "./muzzleFlash.ts";

/** A short streak that flies from the muzzle to the hit point. */
interface Tracer {
  readonly mesh: Mesh;
  readonly from: Vector3;
  readonly direction: Vector3;
  readonly distance: number;
  age: number;
}

/** Two crossed cards from z = -0.5 (tail) to z = 0.5 (head). The texture is clear at the tail and bright at the head. */
function streakGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5], 3),
  );
  geometry.setAttribute("uv", new Float32BufferAttribute([0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geometry;
}

/** Along u: clear tail to bright head. Along v: soft edges, bright middle. */
function streakTexture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 16;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The browser cannot draw the tracer texture (no 2D canvas).");
  const along = context.createLinearGradient(0, 0, 64, 0);
  along.addColorStop(0, "rgba(255,255,255,0)");
  along.addColorStop(0.85, "rgba(255,255,255,0.9)");
  along.addColorStop(1, "rgba(255,255,255,1)");
  context.fillStyle = along;
  context.fillRect(0, 0, 64, 16);
  context.globalCompositeOperation = "destination-in";
  const across = context.createLinearGradient(0, 0, 0, 16);
  across.addColorStop(0, "rgba(0,0,0,0)");
  across.addColorStop(0.5, "rgba(0,0,0,1)");
  across.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = across;
  context.fillRect(0, 0, 64, 16);
  return new CanvasTexture(canvas);
}

interface Particle {
  readonly mesh: Mesh;
  readonly velocity: Vector3;
  age: number;
}

/** Short visual effects. They have no influence on the game rules. */
export class Effects {
  maxParticles = 0;
  readonly flashes: MuzzleFlashes;
  readonly flying: FlyingShots;
  private readonly group = new Group();
  private readonly box = new BoxGeometry(1, 1, 1);
  private readonly streak = streakGeometry();
  private readonly tracerMaterial = new MeshBasicMaterial({
    color: look.tracerColor,
    map: streakTexture(),
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  private readonly materials = {
    impact: new MeshBasicMaterial({ color: look.impactColor }),
    wound: new MeshBasicMaterial({ color: look.woundColor }),
  };
  private tracers: Tracer[] = [];
  private particles: Particle[] = [];

  constructor(scene: Scene) {
    scene.add(this.group);
    this.flashes = new MuzzleFlashes(scene);
    this.flying = new FlyingShots(scene, this.flashes);
  }

  tracer(from: Vector3, to: Vector3): void {
    const distance = from.distanceTo(to);
    if (distance < 0.01) return;
    const mesh = new Mesh(this.streak, this.tracerMaterial);
    mesh.visible = false;
    this.group.add(mesh);
    this.tracers.push({ mesh, from: from.clone(), direction: to.clone().sub(from).normalize(), distance, age: 0 });
  }

  /** Puts a streak between its tail and its head. Gives false when the streak has reached the hit point. */
  private moveTracer(tracer: Tracer): boolean {
    const head = Math.min(tracer.age * feedback.tracerSpeed, tracer.distance);
    const tail = Math.max(0, tracer.age * feedback.tracerSpeed - feedback.tracerLength);
    if (tail >= tracer.distance) return false;
    const { mesh } = tracer;
    mesh.visible = head - tail > 0.001;
    mesh.scale.set(feedback.tracerWidth, feedback.tracerWidth, Math.max(0.001, head - tail));
    mesh.position.copy(tracer.from).addScaledVector(tracer.direction, (head + tail) / 2);
    mesh.lookAt(mesh.position.clone().add(tracer.direction));
    return true;
  }

  burst(kind: "impact" | "wound", point: Vector3, count: number): void {
    const free = Math.max(0, this.maxParticles - this.particles.length);
    for (let i = 0; i < Math.min(count, free); i += 1) {
      const mesh = new Mesh(this.box, this.materials[kind]);
      mesh.scale.setScalar(0.03 + Math.random() * 0.05);
      mesh.position.copy(point);
      const velocity = new Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5)
        .normalize()
        .multiplyScalar(feedback.particleSpeed * (0.4 + Math.random() * 0.6));
      this.group.add(mesh);
      this.particles.push({ mesh, velocity, age: 0 });
    }
  }

  update(seconds: number): void {
    this.flying.update(seconds);
    this.flashes.update(seconds);
    this.tracers = this.tracers.filter((tracer) => {
      tracer.age += seconds;
      if (this.moveTracer(tracer)) return true;
      tracer.mesh.removeFromParent();
      return false;
    });
    this.particles = this.particles.filter((particle) => {
      particle.age += seconds;
      particle.velocity.y -= feedback.particleGravity * seconds;
      particle.mesh.position.addScaledVector(particle.velocity, seconds);
      if (particle.age < feedback.particleSeconds) return true;
      particle.mesh.removeFromParent();
      return false;
    });
  }
}
