// The screens that a game can supply: the front screens before a match, and the end screen after a mission. A game
// registers its own ones in `game/client/index.ts`.
import type { MenuAction } from "./input/devices.ts";
import type { Adventure, Choice, Mission } from "./missions.ts";
import type { RunRecord } from "./records.ts";
import type { CastPicker } from "./ui/castPicker.ts";
import type { PadHint } from "./ui/padHints.ts";

export type StartSource = "pad" | "pointer";

export interface FrontHandlers {
  onStart(adventure: Adventure, source: StartSource): void;
  /** The player opened another mission. The game joins again with this choice. */
  onChoice(choice: Choice): void;
  /** A part of the front screens failed. The message shows on the screen. */
  onError(message: string): void;
  onSettings(): void;
  onMultiplayer(): void;
  /** The best time and the target time of a mission, or undefined. */
  timesOf(mission: Mission): string | undefined;
  /** The player opened the page of a mission. Start can follow soon. */
  onOpen(adventure: Adventure): void;
  /** The keys or the controller moved the focus. */
  onMove(): void;
  /** A page turns. */
  onPageTurn(): void;
}

/** The screens before a match. */
export interface FrontView {
  /** The front screens show. */
  open: boolean;
  /** `true` while another sheet (the settings, multiplayer) is open over them. */
  blocked: boolean;
  /** The match that the player starts from here. */
  readonly choice: Choice;
  /** The labels of the controller buttons. */
  readonly hints: readonly PadHint[];
  /** Goes to the first screen. */
  show(screen: "title"): void;
  /** Gives the focus back after a sheet over the front screens closes. */
  focusFirst(): void;
  /** A menu action from a controller. */
  nav(action: MenuAction): void;
  /** Shows a message. The start works only when `ready` is true. */
  setStatus(message: string, ready: boolean): void;
  /** Writes the best times again: after a mission and after a new difficulty. */
  showTimes(): void;
  /** The player chose another character or weapon. A start that waits for the game is over. */
  chosenAgain(): void;
}

/** The enemies of a ride level: taken down by the players, and left behind by the train. */
export interface EnemyCount {
  readonly takenDown: number;
  readonly gotAway: number;
}

/** A finished mission. */
export interface EndResult {
  /** The id of the mission in `adventures.json`. */
  readonly missionId: string;
  readonly timeSeconds: number;
  readonly retries: number;
  readonly difficulty: string;
  /** The player who finished the mission. Undefined: the hero of the game. */
  readonly photographer?: string;
  /** The picture of the last moment. */
  readonly photo: HTMLCanvasElement;
  /** The time against the records. A match of a room has none. */
  readonly run?: RunRecord;
  readonly enemies?: EnemyCount;
  /** The label of the button that goes on, when it does not play again. The way back to the menu is then hidden. */
  readonly next?: string;
}

export interface EndHandlers {
  readonly onAgain: () => void;
  readonly onMenu: () => void;
}

/** The screen after a mission. */
export interface EndView {
  readonly open: boolean;
  readonly hints: readonly PadHint[];
  show(result: EndResult): void;
  hide(): void;
  nav(action: MenuAction): void;
}

/** What a game supplies for the page. Without a screen here, the game gets the plain one (ui/plainFront.ts, ui/plainEnd.ts). */
export interface GameScreens {
  readonly front?: (handlers: FrontHandlers, picker: CastPicker) => FrontView;
  readonly end?: (handlers: EndHandlers) => EndView;
}
