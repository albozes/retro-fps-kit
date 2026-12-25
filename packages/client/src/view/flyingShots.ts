// The shots that the player sees in the air: the harpoon with its rope, and the firework rocket. A shot flies straight
// from the muzzle to the end that the "shot" event gives. The sim decides all hits (`rocket` in simulation.ts).
import { BufferAttribute, BufferGeometry, Group, Line, LineBasicMaterial, Object3D, Vector3 } from "three";
import data from "@game/data/view/flyingShots.json" with { type: "json" };
import type { MuzzleFlashes } from "./muzzleFlash.ts";

interface FlightData {
  readonly metersPerSecond: number;
  /** The thing stays at the end for this time. */
  readonly stuckSeconds?: number;
  readonly rope?: { readonly color: string; readonly seconds: number };
  /** An effect of muzzleFlashes.json that repeats behind the thing. */
  readonly trail?: { readonly effect: string; readonly everySeconds: number };
  readonly spinPerSecond?: number;
}

const flights: Readonly<Record<string, FlightData | undefined>> = data.weapons;

interface Flight {
  readonly player: number;
  readonly data: FlightData;
  readonly thing: Object3D;
  readonly from: Vector3;
  readonly direction: Vector3;
  readonly distance: number;
  /** The gun, for the end of the rope. */
  readonly muzzle: Object3D;
  readonly rope: Line | undefined;
  /** At the tail: the trail grows from here. */
  readonly tail: Object3D;
  age: number;
  nextTrail: number;
}

const point = new Vector3();

export class FlyingShots {
  private readonly group = new Group();
  private readonly flashes: MuzzleFlashes;
  private flights: Flight[] = [];
  /** The places of the last bursts. The effects grow from these objects. */
  private readonly bursts = Array.from({ length: data.bursts }, () => new Object3D());
  private nextBurst = 0;
  /** All shots since the start. Tests read it. */
  readonly seen = { flights: 0, bursts: 0 };

  constructor(scene: { add(object: Object3D): void }, flashes: MuzzleFlashes) {
    this.flashes = flashes;
    this.group.add(...this.bursts);
    scene.add(this.group);
  }

  /** Starts the flight of a weapon with a visible shot. Gives false for all other weapons: they show a tracer. */
  fire(player: number, weapon: string, load: Object3D | undefined, muzzle: Object3D, to: Vector3): boolean {
    const flight = flights[weapon];
    if (!flight) return false;
    muzzle.updateWorldMatrix(true, false);
    const from = muzzle.getWorldPosition(new Vector3());
    const distance = from.distanceTo(to);
    if (!load || distance < 0.05) return true;
    const thing = new Group();
    thing.add(load);
    const tail = new Object3D();
    tail.rotation.y = Math.PI;
    thing.add(tail);
    const direction = to.clone().sub(from).normalize();
    thing.position.copy(from);
    // A weapon points along -z. `lookAt` of an object that is not a camera turns +z to the target.
    thing.lookAt(from.clone().sub(direction));
    this.group.add(thing);
    let rope: Line | undefined;
    if (flight.rope) {
      const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(6), 3));
      rope = new Line(geometry, new LineBasicMaterial({ color: flight.rope.color }));
      rope.frustumCulled = false;
      this.group.add(rope);
    }
    this.flights.push({ player, data: flight, thing, from, direction, distance, muzzle, rope, tail, age: 0, nextTrail: 0 });
    this.seen.flights += 1;
    return true;
  }

  /** The rocket of a player bursts here. */
  burst(player: number, weapon: string, at: Vector3): void {
    const flight = this.flights.find((candidate) => candidate.player === player && !candidate.data.stuckSeconds);
    if (flight) this.remove(flight);
    const place = this.bursts[this.nextBurst]!;
    this.nextBurst = (this.nextBurst + 1) % this.bursts.length;
    place.position.copy(at);
    this.flashes.fire(`${weapon}-burst`, place, false);
    this.seen.bursts += 1;
  }

  private remove(flight: Flight): void {
    this.flights = this.flights.filter((other) => other !== flight);
    flight.thing.removeFromParent();
    if (!flight.rope) return;
    flight.rope.removeFromParent();
    flight.rope.geometry.dispose();
    (flight.rope.material as LineBasicMaterial).dispose();
  }

  update(seconds: number): void {
    for (const flight of [...this.flights]) {
      const { data: values, thing } = flight;
      flight.age += seconds;
      const way = Math.min(flight.distance, flight.age * values.metersPerSecond);
      thing.position.copy(flight.from).addScaledVector(flight.direction, way);
      const landed = way >= flight.distance ? flight.age - flight.distance / values.metersPerSecond : -1;
      if (landed < 0 && values.spinPerSecond) thing.rotateZ(values.spinPerSecond * seconds);
      if (landed < 0 && values.trail && flight.age >= flight.nextTrail) {
        flight.nextTrail = flight.age + values.trail.everySeconds;
        this.flashes.puff(values.trail.effect, flight.tail);
      }
      if (flight.rope) {
        flight.rope.visible = flight.age < values.rope!.seconds;
        if (flight.rope.visible) {
          const ends = flight.rope.geometry.getAttribute("position");
          flight.muzzle.getWorldPosition(point);
          ends.setXYZ(0, point.x, point.y, point.z);
          ends.setXYZ(1, thing.position.x, thing.position.y, thing.position.z);
          ends.needsUpdate = true;
        }
      }
      // A rocket at its end waits a moment, out of sight, for the burst event of the host.
      if (landed >= 0 && !values.stuckSeconds) thing.visible = false;
      if (landed > (values.stuckSeconds ?? data.waitForBurstSeconds)) this.remove(flight);
    }
  }
}
