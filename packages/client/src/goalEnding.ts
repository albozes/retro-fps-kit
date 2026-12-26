// The end of a mission that has only the goals of its level: the engine shows the end screen itself.
import { eyePosition, raycastLevel } from "@kit/sim";
import type { GameEvent, Level, PlayerState, Vec3 } from "@kit/sim";
import data from "@game/data/view/objects.json" with { type: "json" };
import { winSeconds } from "./moments.ts";
import { missionIdOf } from "./missions.ts";
import type { GameHost, PlayFrame, PlayPart } from "./module.ts";

/** `endPicture` in objects.json. "action": the end screen shows the best takedown of the player. Without it, the last picture of the mission. */
const wantsAction = (data as { readonly endPicture?: string }).endPicture === "action";
/** An enemy counts for the action picture inside this distance and this angle from the middle of the view. */
const ACTION_METERS = 16;
const ACTION_COSINE = Math.cos((32 * Math.PI) / 180);
/** A beaten enemy looks best from this distance: the whole body is in the picture. */
const BEST_METERS = 4.5;

/** After the last goal the world plays on for `endSeconds`, or as long as the camera moment of the win. Then a picture goes to the end screen: the last one, or the best takedown. */
export class GoalEnding implements PlayPart {
  private seconds: number | undefined;
  private frozen = false;
  /** The enemy that the own player beat in this frame. */
  private beaten: number | undefined;
  private action: { readonly photo: HTMLCanvasElement; readonly score: number } | undefined;
  private readonly game: GameHost;

  constructor(game: GameHost) {
    this.game = game;
  }

  get ending(): "plays" | "frozen" | undefined {
    return this.seconds === undefined ? undefined : this.frozen ? "frozen" : "plays";
  }

  clear(): void {
    this.seconds = undefined;
    this.frozen = false;
    this.beaten = undefined;
    this.action = undefined;
  }

  event(event: GameEvent): boolean {
    if (wantsAction && event.type === "hit" && event.killed && event.attacker === this.game.session()?.player()?.id) this.beaten = event.victim;
    return false;
  }

  /** How good a takedown looks: more enemies in the picture are better, and a beaten one at the right distance. 0: it is not in the picture. */
  private scoreOf(beaten: number, level: Level, own: PlayerState): number {
    const eye = eyePosition(own);
    const { yaw, pitch } = this.game.look();
    const view: Vec3 = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    let score = 0;
    for (const { id, bot, alive, x, y, z } of this.game.others()) {
      if (!bot || (!alive && id !== beaten)) continue;
      const way: Vec3 = [x - eye[0], y + 1 - eye[1], z - eye[2]];
      const meters = Math.hypot(...way);
      const to: Vec3 = [way[0] / meters, way[1] / meters, way[2] / meters];
      const seen = meters > 0.5 && meters < ACTION_METERS && to[0] * view[0] + to[1] * view[1] + to[2] * view[2] > ACTION_COSINE && raycastLevel(level, eye, to, meters) === undefined;
      if (id === beaten && !seen) return 0;
      if (seen) score += id === beaten ? 2 - Math.min(1.5, Math.abs(meters - BEST_METERS) / 4) : 1;
    }
    return score;
  }

  private copyPicture(): HTMLCanvasElement {
    const { canvas } = this.game.view;
    const photo = document.createElement("canvas");
    [photo.width, photo.height] = [canvas.width, canvas.height];
    photo.getContext("2d")!.drawImage(canvas, 0, 0);
    return photo;
  }

  afterRender({ level, seconds, own }: PlayFrame): void {
    if (this.beaten !== undefined) {
      const score = this.scoreOf(this.beaten, level, own);
      // Of two equal ones, the later one: a mission gets more exciting toward its end.
      if (score > 0 && score >= (this.action?.score ?? 0)) this.action = { photo: this.copyPicture(), score };
      this.beaten = undefined;
    }
    if (this.frozen || !level.goals || !this.game.won() || missionIdOf(level.id) === undefined) return;
    this.seconds ??= (this.game.say("win"), this.game.music.scene("complete"), 0);
    this.seconds += seconds;
    if (this.seconds < Math.max(data.endSeconds, winSeconds(level.id))) return;
    this.frozen = true;
    this.game.finish({ photo: this.action?.photo ?? this.copyPicture() });
  }
}
