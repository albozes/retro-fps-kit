import { Vector3 } from "three";
import { TICK_RATE, createSceneRun, getLevel, getWeapon, raycastLevel, secondsToTicks, wrapAngle } from "@kit/sim";
import type { GameEvent, PlayerState, RemotePlayer, SceneRun } from "@kit/sim";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import look from "@game/data/view/look.json" with { type: "json" };
import { clientModules } from "../module.ts";
import type { FilmPart } from "../module.ts";
import { filmCan } from "../view/filmMark.ts";
import type { GameView } from "../view/gameView.ts";
import { retroWorkPending } from "../view/materials.ts";
import { loadsInFlight } from "../view/models.ts";
import type { Cue } from "./api.ts";
import type { HudLayer } from "./hudLayer.ts";
import { CameraRig } from "./camera.ts";
import { MovingParts, poseDriver, riderState } from "./moves.ts";
import type { PartMove } from "./moves.ts";
import { frameTimes } from "./shot.ts";
import type { SceneFile, Shot } from "./shot.ts";

/** Steps of the picture while the action runs up to the start of the shot. */
const WARM_STEP_TICKS = 2;
const STEP_METERS = 1.55;

/**
 * Plays one shot of a scene in a `GameView`. The caller gives the time: the render tool one frame after the other,
 * the game the real frame time. The player needs no server and no input device.
 */
export class ScenePlayer {
  readonly cues: Cue[] = [];
  readonly run: SceneRun;
  /** The guards and the actors on their side: they have the voices of villains. */
  private readonly villains: ReadonlySet<number>;
  private readonly view: GameView;
  private readonly shot: Shot;
  private readonly rig: CameraRig;
  private readonly hud: HudLayer | undefined;
  private readonly moves: readonly PartMove[];
  private readonly parts: MovingParts;
  private before = new Map<number, PlayerState>();
  private now = new Map<number, PlayerState>();
  private shown = new Map<number, PlayerState>();
  /** What the modules of the game show (module.ts). */
  private readonly modules: readonly FilmPart[];
  private tick = 0;
  private time = 0;
  /** Seconds of the shot since its first frame. Negative during the run-up. */
  private clock = -1;
  private speed = 1;
  private readonly walked = new Map<number, number>();
  /** `hud`: only for an `eyes` shot. */
  constructor(view: GameView, scene: SceneFile, shot: Shot, hud?: HudLayer) {
    this.view = view;
    view.everyPose = true;
    this.hud = hud;
    this.shot = shot;
    this.run = createSceneRun(scene);
    this.moves = scene.moves ?? [];
    this.parts = new MovingParts(this.moves);
    const withGuards = new Set(scene.cast.filter((actor) => actor.withGuards).map(({ id }) => id));
    this.villains = new Set(this.run.people().filter(({ name, guard }) => guard || withGuards.has(name)).map(({ state }) => state.id));
    if (shot.to > scene.seconds) throw new Error(`A shot of the scene "${scene.id}" ends at ${shot.to} s, but the scene has ${scene.seconds} s.`);
    this.modules = clientModules().flatMap(
      ({ film }) => film?.({ view, run: this.run, viewer: this.viewer, hud, person: (id) => this.shown.get(id)!, cue: (kind, id, at) => this.cue(kind, id, at) }) ?? [],
    );
    this.remember();
    this.before = this.now;
    this.rig = new CameraRig(
      shot.camera,
      {
        level: this.run.level,
        lens: look.verticalFieldOfView,
        person: (name) => this.shown.get(this.run.idOf(name))!,
        wagon: (index) => {
          for (const part of this.modules) {
            const pose = part.carrier?.(index);
            if (pose) return pose;
          }
          throw new Error(`The scene "${scene.id}" has no wagon ${index} for its camera.`);
        },
      },
      shot.shake,
    );
    this.blend(1);
    view.showLevel(this.run.level);
    if (scene.film) view.add(filmCan(scene.film));
  }

  /** Waits for the level and all models, then runs the action up to the first frame of the shot. `loaded` runs between the two. */
  async ready(loaded?: () => void): Promise<void> {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
    const deadline = performance.now() + 120_000;
    for (const part of this.modules) part.load?.();
    this.draw(0, 0);
    // The retro mode changes the level geometry after the load. A part that moves before the end of that work gets corners in the wrong place.
    while (!this.view.levelShown || loadsInFlight() > 0 || retroWorkPending() > 0) {
      if (performance.now() > deadline) throw new Error(`The level "${this.run.level.id}" did not load in 120 s.`);
      this.view.prepare(true);
      this.draw(0, 0);
      await pause();
    }
    // The root of the picture: each group of the view hangs in it.
    if (this.moves.length > 0) this.parts.take(this.view.root);
    this.draw(0, 0);
    loaded?.();
    const start = Math.round(this.shot.from * TICK_RATE);
    while (this.tick < start) {
      const ticks = Math.min(WARM_STEP_TICKS, start - this.tick);
      this.advance((this.tick + ticks) / TICK_RATE);
      this.draw(0, ticks / TICK_RATE);
    }
    this.clock = 0;
  }

  /** Shows one frame. `time`: seconds of the scene. `t`: 0 to 1 in the shot. `frame`: seconds since the last frame on the screen. */
  show(time: number, t: number, frame: number): void {
    const passed = Math.max(0, time - this.time);
    this.speed = frame > 0 ? passed / frame : 1;
    this.advance(time);
    this.draw(t, passed, frame);
    this.clock += frame;
  }

  private remember(): void {
    this.before = this.now;
    this.now = new Map(this.run.people().map(({ state }) => [state.id, { ...state }]));
    for (const part of this.modules) part.remember?.();
  }

  private advance(time: number): void {
    const passed = Math.max(0, time - this.time);
    this.time = time;
    // The picture lies between two ticks, so slow motion is smooth.
    const wanted = Math.ceil(time * TICK_RATE - 1e-6);
    const events: GameEvent[] = [];
    while (this.tick < wanted) {
      events.push(...this.run.step());
      this.tick += 1;
      this.remember();
    }
    this.blend(1 - (wanted - time * TICK_RATE));
    this.seat();
    for (const part of this.modules) part.pass?.(passed);
    for (const event of events) this.onEvent(event);
  }

  private blend(part: number): void {
    for (const module of this.modules) module.blend?.(part);
    this.shown = new Map(
      [...this.now].map(([id, b]) => {
        const a = this.before.get(id);
        if (!a || a.alive !== b.alive) return [id, b];
        const mix = (from: number, to: number) => from + (to - from) * part;
        return [id, { ...b, x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), crouch: mix(a.crouch, b.crouch), pitch: mix(a.pitch, b.pitch), yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * part }];
      }),
    );
  }

  /** Puts each rider of a moving part into its seat. */
  private seat(): void {
    for (const move of this.moves) {
      if (!move.rider) continue;
      const id = this.run.idOf(move.rider.id);
      this.shown.set(id, riderState(move, this.time, this.shown.get(id)!));
    }
  }

  /** The person whose eyes the camera has. */
  private get viewer(): number | undefined {
    return this.shot.camera.type === "eyes" ? this.run.idOf(this.shot.camera.of) : undefined;
  }

  private draw(t: number, passed: number, frame = passed): void {
    const { view } = this;
    const hidden = new Set((this.shot.hide ?? []).map((name) => this.run.idOf(name)));
    const viewer = this.viewer;
    const eyes = viewer === undefined ? undefined : this.shown.get(viewer);
    const pose = this.rig.pose(t, frame);
    const { camera } = view;
    camera.position.copy(pose.eye);
    camera.quaternion.copy(pose.turn);
    if (eyes) {
      const middle = Math.max(0, ...this.modules.map((part) => part.hands?.() ?? 0));
      view.weapon.root.position.x = -(this.shot.weaponLeft ?? 0) * (1 - middle);
      const kick = view.weapon.update(eyes, passed);
      camera.rotation.x += kick * feedback.viewKickRadians;
      if (this.shot.noWeapon) view.weapon.root.visible = false;
    } else view.weapon.root.visible = false;
    if (camera.fov !== pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    const guards = new Set(this.run.people().filter((person) => person.guard).map((person) => person.state.id));
    const people: RemotePlayer[] = [...this.shown.values()]
      .filter(({ id }) => id !== viewer && !hidden.has(id))
      .map((state) => {
        if (!guards.has(state.id)) return state;
        const act = this.run.act(state.id);
        return { ...state, bot: true, ...(act && { act }) };
      });
    this.parts.update(this.time);
    view.updateCharacters(people, passed);
    for (const move of this.moves) {
      const rider = move.rider && view.character(this.run.idOf(move.rider.id));
      if (rider) poseDriver(move, this.time, rider);
    }
    for (const part of this.modules) part.draw?.(passed);
    this.friends(eyes, passed);
    this.steps(passed);
    view.updateLevel(passed);
    view.effects.update(passed);
    if (eyes) {
      const special = this.modules.map((part) => part.special?.(eyes)).find(Boolean);
      this.hud?.update(eyes, this.enemies(), camera, passed, special);
    }
  }

  /** The people of the level (`LevelNpc`), whom a scene does not have. Nobody speaks before the first frame of the shot. */
  private friends(eyes: PlayerState | undefined, passed: number): void {
    const { view, hud } = this;
    if (!this.shot.friends) return;
    if (!eyes) throw new Error("A shot with `friends` needs an `eyes` camera.");
    const said = view.people.update(getLevel(this.run.level.id), eyes, view.camera.position.toArray(), this.clock >= 0 && hud !== undefined && hud.quiet, passed);
    if (said) hud?.say(said);
  }

  /** The people that the HUD shows as guards: everybody except the viewer. */
  private enemies(): RemotePlayer[] {
    return [...this.shown.values()].filter(({ id }) => id !== this.viewer).map((state) => ({ ...state, bot: true }));
  }

  private cue(kind: Cue["kind"], id: number, at: Vector3, weapon?: string): void {
    if (this.clock < 0) return;
    const local = this.view.camera.worldToLocal(at.clone());
    const name = this.run.people().find(({ state }) => state.id === id)?.name ?? String(id);
    const distance = id === this.viewer ? 0 : local.length();
    this.cues.push({ seconds: this.clock, kind, person: name, ...(weapon ? { weapon } : {}), distance, pan: distance < 0.5 ? 0 : local.x / Math.max(0.5, local.length()), speed: this.speed });
  }

  private steps(passed: number): void {
    if (passed <= 0) return;
    for (const state of this.shown.values()) {
      if (!state.alive || !state.onGround || state.crouch > 0.5) continue;
      const total = (this.walked.get(state.id) ?? 0) + Math.hypot(state.vx, state.vz) * passed;
      this.walked.set(state.id, total % STEP_METERS);
      if (total >= STEP_METERS) this.cue("step", state.id, new Vector3(state.x, state.y, state.z));
    }
  }

  /** Particles very near the camera fill the picture. A player does not notice them, a film does. */
  private burst(kind: "impact" | "wound", point: Vector3, count: number): void {
    if (point.distanceTo(this.view.camera.position) > 2.2) this.view.effects.burst(kind, point, count);
  }

  private onEvent(event: GameEvent): void {
    const { view } = this;
    if (this.viewer !== undefined) this.hud?.event(event, this.shown.get(this.viewer)!, [...this.shown.values()]);
    if (this.modules.some((part) => part.event?.(event))) return;
    if (event.type === "spawn" || event.type === "drown" || event.type === "won") return;
    const place = (id: number) => {
      const { x, y, z } = this.shown.get(id)!;
      return new Vector3(x, y + 1.4, z);
    };
    if (event.type === "spot") return this.cue("spot", event.player, place(event.player));
    if (event.type === "shot") {
      const shooter = this.shown.get(event.player)!;
      const end = new Vector3(...event.end);
      if (event.player === this.viewer) {
        view.weapon.fire();
        view.effects.flashes.fire(shooter.weapon, view.weapon.muzzleObject(), true);
        view.effects.tracer(view.weapon.muzzle(), end);
      } else {
        const character = view.character(event.player);
        character?.fire();
        if (character) {
          view.effects.tracer(character.muzzle(), end);
          view.effects.flashes.fire(shooter.weapon, character.muzzleObject(), false);
        }
      }
      this.rig.bump(event.player === this.viewer ? 0.6 : Math.min(1, 3 / Math.max(1, place(event.player).distanceTo(view.camera.position))));
      this.cue("shot", event.player, place(event.player), shooter.weapon);
      // A shot into the open air has no impact.
      const from = place(event.player);
      const way = end.clone().sub(from);
      const distance = way.length();
      way.normalize();
      if (distance < getWeapon(shooter.weapon).range - 0.5 || raycastLevel(this.run.level, from.toArray(), way.toArray(), distance + 0.5) !== undefined) {
        this.burst("impact", end, feedback.impactParticles);
      }
      return;
    }
    // The other events (swap, melee, ride, left) have no effect here.
    if (event.type !== "hit") return;
    this.cue(!this.villains.has(event.victim) ? "ownHurt" : event.killed ? "death" : "hurt", event.victim, place(event.victim));
    if (event.victim === this.viewer) {
      this.rig.bump(0.8);
      return;
    }
    view.character(event.victim)?.react(event.zone, event.attacker === this.viewer && !this.shot.noFlash);
    this.burst("wound", new Vector3(...event.point), feedback.hitParticles[event.zone]);
  }
}

/** Plays a shot in real time, for example as a cutscene. `frame` gets the seconds since the last frame and gives `true` at the end. */
export async function playShot(view: GameView, scene: SceneFile, name: string): Promise<{ frame(seconds: number): boolean; readonly player: ScenePlayer }> {
  const shot = scene.shots[name];
  if (!shot) throw new Error(`The scene "${scene.id}" has no shot "${name}".`);
  const player = new ScenePlayer(view, scene, shot);
  await player.ready();
  const times = frameTimes(shot, TICK_RATE);
  let clock = 0;
  return {
    player,
    frame(seconds) {
      clock += seconds;
      const index = Math.min(times.length - 1, secondsToTicks(clock));
      player.show(times[index]!, index / Math.max(1, times.length - 1), seconds);
      view.render();
      return index === times.length - 1;
    },
  };
}
