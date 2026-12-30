import { Vector3 } from "three";
import { goalPlace, nextGoal } from "@kit/sim";
import type { PerspectiveCamera } from "three";
import type { CleanupState, Level, ObjectState, PlayerState, RemotePlayer } from "@kit/sim";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import mission from "@game/data/view/mission.json" with { type: "json" };
import { Compass } from "./compass.ts";
import { clientModules } from "../module.ts";
import type { Guide } from "../module.ts";
import { byId } from "./dom.ts";
import { createCleanupWatch, guardCount, mapPlace } from "./guardFinderRules.ts";
import type { Hud } from "./hud.ts";
import { MiniMap } from "./miniMap.ts";

export interface FinderView {
  readonly level: Level;
  readonly own: PlayerState;
  /** The state of the objects of the level. */
  readonly objects: readonly ObjectState[] | undefined;
  readonly yaw: number;
  readonly others: readonly RemotePlayer[];
  /** The clean-up phase of the sim: all living guards show. */
  readonly cleanup: CleanupState | undefined;
  readonly camera: PerspectiveCamera;
  /** Tells if the player sees a guard. A mark behind a wall is weaker. */
  readonly inSight: ReadonlySet<number>;
  /** The living teammates of a team mission, with their names. */
  readonly friends: readonly (Pick<RemotePlayer, "id" | "x" | "y" | "z" | "crouch"> & { readonly name: string })[];
}

const NOTHING = { shown: false, left: 0, hunting: undefined, onMap: [], marks: [], discovered: 0, cross: false, compass: false };
const newGuides = (): Guide[] => clientModules().flatMap(({ guide }) => guide?.() ?? []);

/** A place with a triangle over it. */
export interface Mark {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly seen: boolean;
  /** The style of the mark (style.css): "guard", "friend", or a kind of a module. */
  readonly kind: string;
  /** The name of a teammate: it shows in place of the triangle. */
  readonly name?: string;
}

/** Helps the player to find the guards: the mini-map, the number of guards left, and a red mark over each leftover guard. */
export class GuardFinder {
  private readonly panel = byId("guard-finder");
  private readonly count = byId("guard-count");
  private readonly marksBox = byId("guard-marks");
  private readonly marks = new Map<number, HTMLElement>();
  private readonly alerts = new Map<number, number>();
  private readonly cleanupMessage = createCleanupWatch();
  private readonly point = new Vector3();
  private readonly compass = new Compass(byId("objective"));
  /** What the modules add: signs, marks and the compass. */
  private guides = newGuides();
  /** The marks of this picture in the world, for a headset (vr/worldMarks.ts). */
  places: readonly Mark[] = [];
  /** What shows now (tests). */
  state: { shown: boolean; left: number; hunting: number | undefined; onMap: number[]; marks: number[]; discovered: number; cross: boolean; compass: boolean } = NOTHING;

  private readonly hud: Hud;
  private readonly map: MiniMap;

  constructor(hud: Hud, onError: (message: string) => void) {
    this.hud = hud;
    this.map = new MiniMap(byId<HTMLCanvasElement>("mini-map"), onError);
  }

  /** A new match: the fog covers the map again. */
  reset(): void {
    this.map.reset();
    this.alerts.clear();
    this.guides = newGuides();
  }

  /** A guard starts to fight or shoots: it gives away its place, and the map shows it for a moment. */
  alert(guard: number): void {
    this.alerts.set(guard, feedback.miniMap.alertSeconds);
  }

  /** `undefined` hides everything: a mode without guards, or the mission ending. */
  update(view: FinderView | undefined, seconds: number): void {
    const guards = view?.others.filter((other) => other.bot) ?? [];
    const shown = view !== undefined && (guards.length > 0 || view.own.lowered === true);
    this.panel.hidden = !shown;
    if (!shown) {
      this.alerts.clear();
      this.placeMarks([], undefined);
      this.compass.show(undefined);
      this.state = NOTHING;
      return;
    }
    for (const [id, rest] of this.alerts) {
      if (rest <= seconds) this.alerts.delete(id);
      else this.alerts.set(id, rest - seconds);
    }
    const living = guards.filter((guard) => guard.alive);
    const { level, own, yaw, cleanup } = view;
    const message = this.cleanupMessage(cleanup, living.length);
    if (message) this.hud.message(message, mission.guards.seconds);
    this.count.dataset.cleanup = String(cleanup !== undefined && living.length > 0);

    const onMap = cleanup ? living : living.filter((guard) => this.alerts.has(guard.id));
    // The next goal of the level. A level without a list of goals has its target zone.
    const zone = level.targets?.[0];
    const objects = view.objects ?? [];
    const next = level.goals ? goalPlace(level, nextGoal(level, objects, living.length, [own]), objects) : zone && { x: (zone.min[0] + zone.max[0]) / 2, y: zone.min[1], z: (zone.min[2] + zone.max[2]) / 2 };
    const guides = this.guides.map((guide) => guide({ level, own, yaw, objects: view.objects, guardsLeft: living.length, onMap: (point) => !mapPlace(own, yaw, point, feedback.miniMap.radiusMeters).outside, seconds }));
    const text = guides.find(({ count }) => count !== undefined)?.count ?? guardCount(living.length);
    if (this.count.textContent !== text) this.count.textContent = text;
    // The cross is the place of the goal. A module can send the player to another place first.
    const goal = guides.some(({ hideGoal }) => hideGoal) ? undefined : next;
    this.map.draw(level, own, yaw, goal, onMap, view.friends, guides.flatMap(({ signs }) => signs ?? []));
    this.compass.show(own.alive ? guides.find(({ compass }) => compass)?.compass : undefined, own, yaw);
    const { heightMeters, crouchDropMeters, nameMeters } = feedback.guardMark;
    const marked: Mark[] = cleanup ? living.map(({ id, x, y, z, crouch }) => ({ id, kind: "guard", x, y: y + heightMeters - crouchDropMeters * (crouch ?? 0), z, seen: view.inSight.has(id) })) : [];
    // The guards have positive ids.
    guides.flatMap(({ marks }) => marks ?? []).forEach((mark, index) => marked.push({ ...mark, id: -1 - index, seen: true }));
    for (const { id, name, x, y, z, crouch } of view.friends) marked.push({ id, kind: "friend", name, x, y: y + nameMeters - crouchDropMeters * (crouch ?? 0), z, seen: true });
    const marks = this.placeMarks(marked, view);
    this.state = Object.assign(
      { shown, left: living.length, hunting: cleanup?.hunting, onMap: onMap.map(({ id }) => id), marks, discovered: this.map.discovered, cross: goal !== undefined, compass: this.compass.visible },
      ...guides.map(({ state }) => state),
    );
  }

  /** Puts a triangle over each guard and over the places of the modules, and the name over each teammate. It shows through walls. Gives the ids with a mark on the screen. */
  private placeMarks(places: readonly Mark[], view: FinderView | undefined): number[] {
    const onScreen: number[] = [];
    this.places = places;
    if (view) view.camera.updateMatrixWorld();
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    for (const guard of places) {
      this.point
        .set(guard.x, guard.y, guard.z)
        .applyMatrix4(view!.camera.matrixWorldInverse);
      // The camera looks along -z. A point behind it has no place on the screen.
      if (this.point.z > -0.1) continue;
      const { x, y } = this.point.applyMatrix4(view!.camera.projectionMatrix);
      if (Math.abs(x) > 1 || Math.abs(y) > 1) continue;
      onScreen.push(guard.id);
      let mark = this.marks.get(guard.id);
      if (!mark) {
        mark = document.createElement("div");
        mark.className = "guard-mark";
        mark.dataset.kind = guard.kind;
        mark.textContent = guard.name ?? "";
        this.marks.set(guard.id, mark);
        this.marksBox.append(mark);
      }
      mark.dataset.seen = String(guard.seen);
      mark.style.transform = `translate(${((x + 1) / 2) * width}px, ${((1 - y) / 2) * height}px)`;
    }
    for (const [id, mark] of this.marks) {
      if (onScreen.includes(id)) continue;
      mark.remove();
      this.marks.delete(id);
    }
    return onScreen;
  }
}
