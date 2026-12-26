// The end of a mission that has only the goals of its level: the engine shows the end screen itself.
import data from "@game/data/view/objects.json" with { type: "json" };
import { winSeconds } from "./moments.ts";
import { missionIdOf } from "./missions.ts";
import type { GameHost, PlayFrame, PlayPart } from "./module.ts";

/** After the last goal the world plays on for `endSeconds`, or as long as the camera moment of the win. Then its last picture goes to the end screen. */
export class GoalEnding implements PlayPart {
  private seconds: number | undefined;
  private frozen = false;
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
  }

  afterRender({ level, seconds }: PlayFrame): void {
    if (this.frozen || !level.goals || !this.game.won() || missionIdOf(level.id) === undefined) return;
    this.seconds ??= (this.game.say("win"), this.game.music.scene("complete"), 0);
    this.seconds += seconds;
    if (this.seconds < Math.max(data.endSeconds, winSeconds(level.id))) return;
    this.frozen = true;
    const { canvas } = this.game.view;
    const photo = document.createElement("canvas");
    [photo.width, photo.height] = [canvas.width, canvas.height];
    photo.getContext("2d")!.drawImage(canvas, 0, 0);
    this.game.finish({ photo });
  }
}
