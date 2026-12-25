import { arrivalScenes } from "@game/data/files.ts";
import type { Level, PlayerState, RemotePlayer } from "@kit/sim";
import data from "@game/data/view/arrivals.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import { byId } from "../ui/dom.ts";
import type { GameView } from "../view/gameView.ts";
import { retroWorkPending } from "../view/materials.ts";
import { CameraRig } from "./camera.ts";
import { MovingParts, poseDriver, riderState } from "./moves.ts";
import type { PartMove } from "./moves.ts";
import type { SceneFile, Shot } from "./shot.ts";


export interface ArrivalPlan {
  readonly scene: SceneFile;
  readonly shot: Shot;
  readonly move: PartMove;
  /** Seconds of the scene. */
  readonly from: number;
  readonly to: number;
}

/** The arrival of a level (arrivals.json), or undefined for a level without one. */
export function arrivalPlan(levelId: string): ArrivalPlan | undefined {
  const entry = (data.levels as Record<string, { scene: string; shot: string; from: number; to: number } | undefined>)[levelId];
  if (!entry) return undefined;
  const scene = arrivalScenes[`${entry.scene}.json`] as SceneFile | undefined;
  const shot = scene?.shots[entry.shot];
  const move = scene?.moves?.[0];
  if (!scene || !shot || !move?.rider) throw new Error(`arrivals.json: the scene "${entry.scene}" of "${levelId}" has no shot "${entry.shot}" with a car and a driver.`);
  if (scene.level !== levelId) throw new Error(`arrivals.json: the scene "${entry.scene}" plays in "${scene.level}", not in "${levelId}".`);
  return { scene, shot, move, from: entry.from, to: entry.to };
}

/** Where the actor of the scene stands after the jump, as the state of the player's own hero. */
export function arrivalPerson({ scene, move }: ArrivalPlan, second: number, own: PlayerState): PlayerState {
  const actor = scene.cast.find(({ id }) => id === move.rider!.id)!;
  const [x, y, z] = actor.at;
  const landed: PlayerState = { ...own, x, y, z, yaw: ((actor.yaw ?? 0) * Math.PI) / 180, pitch: 0, vx: 0, vy: 0, vz: 0, crouch: 0, onGround: true, alive: true, reloadTicks: 0 };
  return riderState(move, second, landed);
}

/**
 * The hero drives to the mission: a shot of some seconds between the loading screen and the first-person view. It plays
 * in the loaded level with the character of the player. The match is on hold, so the arrival costs no time.
 */
export class Arrival {
  readonly level: Level;
  private readonly plan: ArrivalPlan;
  private readonly view: GameView;
  private readonly parts: MovingParts;
  private readonly curtain = byId("arrival-fade");
  private rig: CameraRig;
  private second: number;
  private warm = 0;
  private hiddenPeople: readonly number[] = [];

  /** Make it at once after `GameView.showLevel`: the headlight must be in the level before the shaders compile. */
  constructor(view: GameView, level: Level, plan: ArrivalPlan) {
    this.view = view;
    this.level = level;
    this.plan = plan;
    const lamp = MovingParts.gameLamp();
    view.addLamp(lamp);
    this.parts = new MovingParts([plan.move], lamp);
    this.second = plan.from;
    this.rig = this.newRig();
  }

  private newRig(): CameraRig {
    const { shot } = this.plan;
    const person = () => {
      throw new Error("The camera of an arrival cannot follow a person.");
    };
    return new CameraRig(shot.camera, { level: this.level, lens: look.verticalFieldOfView, person }, shot.shake);
  }

  /** False while the loading screen must wait for the car, the character or the first pictures. */
  get ready(): boolean {
    return this.warm >= data.warmFrames;
  }

  /** Seconds since the start of the arrival. Tests read it. */
  get seconds(): number {
    return this.second - this.plan.from;
  }

  /** Holds the arrival at this second (tests and reviews). Undefined lets it run. */
  heldAt: number | undefined;

  /** Back to the first picture, for the next start. */
  restart(): void {
    this.second = this.plan.from;
    this.warm = 0;
    this.rig = this.newRig();
    this.curtain.classList.remove("dark");
  }

  /** Any key, click or button: the dip to black starts now. */
  skip(): void {
    this.second = Math.max(this.second, this.plan.to - data.fadeSeconds);
  }

  /**
   * One frame, after the first-person camera has its place. `seconds`: 0 holds the picture (pause, loading screen).
   * Gives true when the arrival has ended.
   */
  update(own: PlayerState, others: readonly RemotePlayer[], seconds: number): boolean {
    const { view, plan } = this;
    if (this.ready) this.second = this.heldAt === undefined ? this.second + seconds : plan.from + this.heldAt;
    if (this.second >= plan.to) {
      this.end();
      return true;
    }
    this.curtain.classList.toggle("dark", this.second >= plan.to - data.fadeSeconds);
    // The character starts to load with the level, so the loading screen waits for it.
    view.updateCharacters([...others, arrivalPerson(plan, this.second, own)], seconds);
    // The retro mode changes the level geometry after the load. A car that moves before the end of that work gets corners in the wrong place.
    if (!view.levelShown || retroWorkPending() > 0) return false;
    const driver = view.character(own.id);
    if (!driver) return false;
    if (!this.parts.taken) this.parts.take(view.levelRoot);
    this.parts.update(this.second);
    poseDriver(plan.move, this.second, driver);
    // The guards stay at their posts, but the picture belongs to the hero. A friend can stand on the way of the car.
    this.hiddenPeople = others.map(({ id }) => id);
    for (const id of this.hiddenPeople) {
      const person = view.character(id);
      if (person) person.root.visible = false;
    }
    view.livingShown = false;
    view.weapon.root.visible = false;
    // `t` counts from the whole shot of the scene file, so the camera is the one of the film.
    const { shot } = plan;
    const pose = this.rig.pose((this.second - shot.from) / (shot.to - shot.from), seconds);
    this.setCamera(pose.fov);
    view.camera.position.copy(pose.eye);
    view.camera.quaternion.copy(pose.turn);
    view.camera.updateMatrixWorld();
    this.warm += 1;
    return false;
  }

  private setCamera(fov: number): void {
    const { camera } = this.view;
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  /** Gives the level back to the game: the car stands at its place, and the guards, friends and pets show. */
  end(): void {
    this.parts.rest();
    for (const id of this.hiddenPeople) {
      const person = this.view.character(id);
      if (person) person.root.visible = true;
    }
    this.hiddenPeople = [];
    this.view.livingShown = true;
    this.setCamera(look.verticalFieldOfView);
    this.restart();
  }
}
