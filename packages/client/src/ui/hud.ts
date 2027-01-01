import { padButtonName } from "../input/padNames.ts";
import type { PadKind } from "../input/padNames.ts";
import { showButtonName } from "./padHints.ts";
import { DEFAULT_CHARACTER, characterIds, getCharacter, getWeapon, pickups, reserveOf, supplyToUse } from "@kit/sim";
import type { HitZone, PlayerState } from "@kit/sim";
import feedback from "@game/data/view/feedback.json" with { type: "json" };
import mission from "@game/data/view/mission.json" with { type: "json" };
import { blockedMessage } from "../missionText.ts";
import bindings from "../data/input.json" with { type: "json" };
import { ammoLook, restoreLook } from "../view/worldItems.ts";
import type { InputType } from "../input/aimAssist.ts";
import { byId } from "./dom.ts";
import { woundedEdge } from "./hurtFeedback.ts";
import { costumeColor } from "../view/costume.ts";
import { portraitUrl } from "./portraits.ts";

/** The rounds count turns to the warning color at this part of the magazine. */
const LOW_AMMO = 0.25;
/** The health bar turns to the warning color at this part of the health. */
const LOW_HEALTH = 0.4;
/** The timer turns to the warning color in the last seconds. */
const LOW_TIME_SECONDS = 30;

/** One player in the roster. `team` is undefined when each player plays alone. */
export interface RosterEntry {
  readonly id: number;
  /** Character id (`game/data/characters.json`): the token shows its portrait. */
  readonly character: string;
  readonly alive: boolean;
  /** Multiplayer: the costume color of the player (`costumes.json`). */
  readonly costume?: number;
  readonly team?: "a" | "b";
  /** Multiplayer: the score of the mode. */
  readonly score?: number;
}

/** What the HUD shows about the match. The mode system (milestone M2) fills this later. */
export interface MatchView {
  readonly secondsLeft?: number;
  readonly roster: readonly RosterEntry[];
  /** Multiplayer: a line under the clock. */
  readonly line?: string;
}

/** The special button of a module (`special` in the input), for example a pet that attacks. */
export interface Special {
  /** The address of a square picture. */
  readonly icon: string;
  /** What the button does, for a screen reader. */
  readonly label: string;
  /** 0 to 1. At 1, the button works. */
  readonly charge: number;
}

/** What the HUD shows now, for a headset: it has no page (vr/hudPanels.ts). Shares are 0 to 1. */
export interface HudShown {
  readonly health: number;
  readonly tool: string;
  /** The tool that the button for another tool takes. Empty with one tool. */
  readonly nextTool: string;
  readonly ammo: { readonly text: string; readonly low: boolean } | undefined;
  readonly supplies: string;
  /** The items that give health back: how many the player keeps, and how many fit. Undefined: the game has none. */
  readonly kits: { readonly count: number; readonly most: number } | undefined;
  /** The name of the item that the heal button uses now. Empty: nothing to use, or no wound. */
  readonly remedy: string;
  readonly timer: string;
  /** Multiplayer: the line under the clock. */
  readonly versus: string;
  /** Multiplayer: the players with their scores, as in the corner of the page. */
  readonly roster: readonly { readonly face: HTMLImageElement; readonly color: string; readonly score: string; readonly alive: boolean; readonly own: boolean }[];
  readonly goal: string;
  /** The goal line tells the win. */
  readonly won: boolean;
  readonly notice: string;
  readonly speech: string;
  /** `action`: the button that does it. Without it, the text is only a note. */
  readonly prompt: { readonly text: string; readonly action?: "interact" | "melee"; readonly part?: number } | undefined;
  /** The special action of a module, and how full it is. */
  readonly special: { readonly text: string; readonly charge: number } | undefined;
  readonly map: HTMLCanvasElement | undefined;
  readonly hit: boolean;
  readonly wounded: number;
  readonly damage: number;
  /** The angle to the last shooter, clockwise from ahead, in radians. */
  readonly direction: number;
  readonly directionShare: number;
  readonly flash: number;
}

/** Shows the player values during play. The elements are in index.html. */
export class Hud {
  private readonly root = byId("hud");
  private readonly ammo = byId("ammo");
  private readonly ammoSize = byId("ammo-size");
  private readonly ammoBox = byId("ammo-box");
  private readonly tools = byId("tools");
  private toolsKey = "";
  private readonly timer = byId("timer");
  private readonly versusLine = byId("versus-line");
  private readonly rosterPanel = byId("roster-panel");
  private readonly rosterA = byId("roster-a");
  private readonly rosterB = byId("roster-b");
  private readonly notice = byId("notice");
  private readonly marker = byId("marker");
  private readonly damage = byId("damage");
  private readonly damageDirection = byId("damage-direction");
  private readonly wounded = byId("wounded");
  private readonly usePrompt = byId("use-prompt");
  /** The kind of the controller, for the button names. */
  padKind: PadKind = "xbox";
  private readonly useKey = byId("use-key");
  private readonly useText = byId("use-text");
  private readonly whiteFlash = byId("white-flash");
  private readonly objective = byId("objective");
  /** The objective line: the next goal of a level (`goals.ts` in the sim), the line of the win, or the text of a module. */
  goal: { readonly text: string; readonly won: boolean; /** A countdown in the text (`{seconds}`): the number stands in its own `<b>`. */ readonly seconds?: number } | undefined;
  private readonly health = byId("health");
  /** The part of the health that comes back by itself (`regenerate.upToShare` of the mode). The health bar has a mark there. */
  healthBackTo: number | undefined;
  private readonly supplies = byId("supplies");
  private readonly suppliesKey = byId("supplies-key");
  private readonly suppliesText = byId("supplies-text");
  private readonly specialCall = byId("special-call");
  private readonly specialKey = byId("special-key");
  private readonly specialDark = byId<HTMLImageElement>("special-dark");
  private readonly specialColor = byId<HTMLImageElement>("special-color");
  private specialIcon: string | undefined;
  private flashTime = 0;
  private messageText = "";
  private messageTime = 0;
  /** The blocked shots of the own player that the HUD has seen. A new one shows why the shot did not fire. */
  private blockedSeen = 0;
  private markerTime = 0;
  private damageTime = 0;
  private directionTime = 0;
  private rosterKey = "";
  private bearing = 0;
  private action: "interact" | "melee" | undefined;
  private part: number | undefined;

  /** The HUD theme of the adventure: the colors and the art of the map. */
  set theme(theme: string) {
    this.root.dataset.theme = theme;
  }

  hit(zone: HitZone, killed: boolean): void {
    this.marker.dataset.zone = killed ? "kill" : zone;
    this.markerTime = killed ? feedback.killMarkerSeconds : feedback.hitMarkerSeconds;
  }

  /** The own player sinks in deep water: nothing to aim at. */
  set drowned(drowned: boolean) {
    this.root.toggleAttribute("data-drowned", drowned);
  }

  /** `bearing`: the screen angle to the shooter (see `hurtBearing`). Undefined when the shooter is not known. */
  hurt(bearing?: number): void {
    this.damageTime = feedback.damageFlashSeconds;
    if (bearing === undefined) return;
    this.bearing = bearing;
    this.damageDirection.style.setProperty("--angle", `${bearing}rad`);
    this.directionTime = feedback.damageDirectionSeconds;
  }

  /**
   * The prompt. `offer`: what `interact` does now, with its key. `note`: a line without a key, only when there is no
   * offer. `strike`: what a melee swing does now, with its own key. It comes first: an enemy is in reach. Without all, the prompt hides. `part`: how much of the work at
   * the object is done, 0 to 1. Gives the offer: the touch button shows exactly this text.
   */
  prompt(offer: string | undefined, note: string | undefined, input: InputType, strike?: string, part?: number): string | undefined {
    const text = strike ?? offer ?? note;
    // The share of a work that is done, for a game that draws a bar (`#use-prompt[data-part]`).
    const share = strike === undefined ? part : undefined;
    this.part = share;
    this.action = strike !== undefined ? "melee" : offer !== undefined ? "interact" : undefined;
    this.usePrompt.toggleAttribute("data-part", share !== undefined);
    this.usePrompt.style.setProperty("--part", String(share ?? 0));
    this.usePrompt.hidden = text === undefined;
    if (text !== undefined) setText(this.useText, text);
    showButtonName(this.useKey, strike !== undefined ? this.keyName("melee", input === "touch" ? "Hit" : boundKey("melee"), input) : offer !== undefined ? this.keyName("interact", mission.keys[input], input) : "");
    this.objective.hidden = this.goal === undefined;
    this.objective.dataset.done = String(this.goal?.won === true);
    this.showGoal();
    return offer;
  }

  private showGoal(): void {
    const { text = "", seconds } = this.goal ?? {};
    this.objective.toggleAttribute("data-countdown", seconds !== undefined);
    if (this.objective.textContent === text) return;
    const number = String(seconds);
    const at = seconds === undefined ? -1 : text.indexOf(number);
    if (at < 0) this.objective.textContent = text;
    else this.objective.replaceChildren(text.slice(0, at), Object.assign(document.createElement("b"), { textContent: number }), text.slice(at + number.length));
  }

  /** The name of a button for the player: a controller shows the names of its own kind. */
  private keyName(action: "interact" | "melee" | "heal" | "special", name: string, input: InputType): string {
    return input === "controller" ? padButtonName(this.padKind, action) : name;
  }

  /**
   * The special button. Its dark icon fills with color with the charge. When it is full, the icon lights up and the key
   * shows. An empty charge hides it.
   */
  special(special: Special | undefined, input: InputType): void {
    const ready = special?.charge === 1;
    this.specialShown = special;
    this.specialCall.hidden = !special?.charge;
    this.specialCall.dataset.ready = String(ready);
    this.specialCall.style.setProperty("--charge", String(special?.charge ?? 0));
    showButtonName(this.specialKey, ready ? this.keyName("special", mission.specialKeys[input], input) : "");
    if (special && special.icon !== this.specialIcon) {
      this.specialIcon = this.specialDark.src = this.specialColor.src = special.icon;
      this.specialCall.ariaLabel = special.label;
    }
  }

  /** A white flash over the whole picture, for example of a camera. */
  flash(): void {
    this.flashTime = mission.flashSeconds;
    this.messageTime = 0;
  }

  /** A short message in the notice plaque, for example "You need them as evidence!". */
  message(text: string, seconds: number): void {
    this.messageText = text;
    this.messageTime = seconds;
  }

  private specialShown: Special | undefined;

  /** What a headset shows of the last `update`. */
  shown(player: PlayerState): HudShown {
    const text = (id: string) => byId(id).textContent ?? "";
    const tools = player.tools ?? [];
    const carried = Object.entries(pickups.restore?.items ?? {}).filter(([, { carry }]) => carry);
    const remedy = supplyToUse(player);
    const next = tools[(tools.findIndex(({ weapon }) => weapon === player.weapon) + 1) % tools.length];
    return {
      health: player.alive ? Math.min(1, Math.max(0, player.health / getCharacter(player.character).health)) : 0,
      tool: getWeapon(player.weapon).displayName,
      nextTool: next && tools.length > 1 ? getWeapon(next.weapon).displayName : "",
      ammo: this.ammoBox.hidden ? undefined : { text: `${text("ammo")} ${text("ammo-size")}`, low: this.ammoBox.dataset.low === "true" },
      supplies: this.supplies.hidden ? "" : text("supplies-text"),
      kits: carried.length === 0 ? undefined : { count: carried.reduce((sum, [id]) => sum + (player.supplies?.[id] ?? 0), 0), most: carried.reduce((sum, [, { carry }]) => sum + carry!, 0) },
      remedy: remedy === undefined ? "" : (restoreLook(remedy).name ?? remedy),
      timer: this.timer.hidden ? "" : text("timer"),
      versus: this.versusLine.hidden ? "" : (this.versusLine.textContent ?? ""),
      roster: this.rosterPanel.hidden
        ? []
        : [...this.rosterPanel.querySelectorAll<HTMLElement>(".token")].map((token) => {
            const face = token.querySelector("img")!;
            return { face, color: face.style.backgroundColor, score: token.querySelector(".token-score")?.textContent ?? "", alive: token.dataset.alive === "true", own: token.dataset.own === "true" };
          }),
      goal: this.objective.hidden ? "" : text("objective"),
      won: this.goal?.won === true,
      notice: text("notice"),
      speech: byId("speech").hidden ? "" : [text("speech-name"), text("speech-text")].filter(Boolean).join(": "),
      prompt: this.usePrompt.hidden ? undefined : { text: text("use-text"), ...(this.action && { action: this.action }), ...(this.part === undefined ? {} : { part: this.part }) },
      special: this.specialShown && { text: this.specialShown.label, charge: this.specialShown.charge },
      map: byId("guard-finder").hidden ? undefined : byId<HTMLCanvasElement>("mini-map"),
      hit: this.markerTime > 0,
      wounded: Number(this.wounded.style.opacity),
      damage: Number(this.damage.style.opacity),
      direction: this.bearing,
      directionShare: Math.min(1, (2 * this.directionTime) / feedback.damageDirectionSeconds),
      flash: this.flashTime / mission.flashSeconds,
    };
  }

  /** True when no message shows, so a friend can speak. */
  get quiet(): boolean {
    return this.messageTime === 0;
  }

  update(player: PlayerState, match: MatchView, seconds: number, levelId: string): void {
    if (player.blockedShots > this.blockedSeen) this.message(blockedMessage(player, levelId), mission.blockedSeconds);
    this.blockedSeen = player.blockedShots;
    this.messageTime = Math.max(0, this.messageTime - seconds);
    this.flashTime = Math.max(0, this.flashTime - seconds);
    this.whiteFlash.style.opacity = String(this.flashTime / mission.flashSeconds);
    this.root.hidden = false;
    this.markerTime = Math.max(0, this.markerTime - seconds);
    this.damageTime = Math.max(0, this.damageTime - seconds);
    this.directionTime = Math.max(0, this.directionTime - seconds);
    // The marker is an SVG element. It has the attribute "hidden" but not the property.
    this.marker.toggleAttribute("hidden", this.markerTime === 0);
    this.damage.style.opacity = String((feedback.damageFlashStrength * this.damageTime) / feedback.damageFlashSeconds);
    this.damageDirection.hidden = this.directionTime === 0;
    this.damageDirection.style.opacity = String(Math.min(1, (2 * this.directionTime) / feedback.damageDirectionSeconds));
    this.wounded.style.opacity = String(player.alive ? woundedEdge(player.health / getCharacter(player.character).health) : 0);

    this.showHealth(player);
    this.root.toggleAttribute("data-down", !player.alive);

    const magazine = getWeapon(player.weapon).magazine;
    setText(this.ammo, String(player.ammo));
    // With limited ammo, the second number is the reserve.
    const reserve = reserveOf(player, player.weapon);
    setText(this.ammoSize, `/ ${reserve === Infinity ? magazine : reserve}`);
    this.ammoBox.hidden = getWeapon(player.weapon).hold === true;
    this.ammoBox.dataset.tool = player.weapon;
    this.root.dataset.lowered = String(player.lowered === true);
    this.ammoBox.dataset.low = String(player.ammo <= magazine * LOW_AMMO);

    this.showTools(player);
    this.showSupplies(player);

    this.timer.hidden = match.secondsLeft === undefined;
    if (match.secondsLeft !== undefined) {
      setText(this.timer, clock(match.secondsLeft));
      this.timer.dataset.low = String(match.secondsLeft <= LOW_TIME_SECONDS);
    }
    this.versusLine.hidden = match.line === undefined;
    setText(this.versusLine, match.line ?? "");
    this.showRoster(match.roster, player.id);

    const notice = !player.alive ? "You are down" : this.messageTime > 0 ? this.messageText : player.reloadTicks > 0 ? "Reloading" : player.ammo === 0 && reserve === 0 ? this.emptyText.replace("{ammo}", ammoLook(getWeapon(player.weapon).ammo!).name) : "";
    setText(this.notice, notice);
  }

  /** The weapon has no ammo at all (`empty` in mission.json). */
  private readonly emptyText = (mission as { readonly empty?: string }).empty ?? "No {ammo} left";
  /** What a swing at an enemy in reach does (`hit` in mission.json). */
  readonly hitText = (mission as { readonly hit?: string }).hit ?? "Hit";

  /** What a swing from behind does (`takedown` in mission.json). */
  readonly takedownText = (mission as { readonly takedown?: string }).takedown ?? "Take down";

  /** The input device of the last prompt, for the key of the kept items. */
  input: InputType = "mouse";

  /** The restoring items that the player keeps. The line gets the accent color when one helps now. */
  private showSupplies(player: PlayerState): void {
    const kept = Object.entries(player.supplies ?? {}).filter(([, count]) => count > 0);
    this.supplies.hidden = kept.length === 0;
    if (kept.length === 0) return;
    setText(this.suppliesText, kept.map(([id, count]) => `${restoreLook(id).name ?? id} × ${count}`).join(", "));
    showButtonName(this.suppliesKey, this.input === "touch" ? "" : this.keyName("heal", boundKey("heal"), this.input));
    this.supplies.dataset.useful = String(supplyToUse(player) !== undefined);
  }

  /** The health bar. Without `healthBar` in feedback.json, only the red edge of the picture shows the health. */
  private showHealth({ health, character, alive }: PlayerState): void {
    this.health.hidden = (feedback as { readonly healthBar?: boolean }).healthBar !== true;
    if (this.health.hidden) return;
    const part = alive ? Math.min(1, Math.max(0, health / getCharacter(character).health)) : 0;
    this.health.style.setProperty("--health", String(part));
    this.health.style.setProperty("--back-to", String(this.healthBackTo ?? 0));
    this.health.dataset.low = String(part <= LOW_HEALTH);
    this.health.toggleAttribute("data-mark", this.healthBackTo !== undefined && this.healthBackTo < 1);
    this.health.setAttribute("aria-valuenow", String(Math.round(part * 100)));
  }

  /** The tools by slot. The one in the hand is marked. A player with one tool sees no list. */
  private showTools({ tools = [], weapon }: PlayerState): void {
    const key = tools.length < 2 ? "" : [weapon, ...tools.map((tool) => tool.weapon)].join();
    if (key === this.toolsKey) return;
    this.toolsKey = key;
    this.tools.hidden = key === "";
    this.tools.replaceChildren(
      ...tools.map((tool) => {
        const item = document.createElement("li");
        item.className = "plaque";
        // A game can show a picture for each tool (`[data-tool="wrench"]`) and hide the name.
        item.dataset.tool = tool.weapon;
        item.append(Object.assign(document.createElement("span"), { className: "tool-name", textContent: getWeapon(tool.weapon).displayName }));
        if (tool.weapon === weapon) item.ariaCurrent = "true";
        return item;
      }),
    );
  }

  /** Two lists for two teams. Without teams, one list holds all players. The roster shows from 2 players. */
  private showRoster(roster: readonly RosterEntry[], ownId: number): void {
    const visible = roster.length >= 2 ? roster : [];
    const key = JSON.stringify(visible);
    if (key === this.rosterKey) return;
    this.rosterKey = key;
    const teams = visible.some((entry) => entry.team !== undefined);
    // A token is the slot frame of the map, the portrait of the character, a band in the team color and,
    // when down, a red cross.
    const token = (entry: RosterEntry) => {
      const item = document.createElement("li");
      item.className = "token";
      item.dataset.alive = String(entry.alive);
      item.dataset.own = String(entry.id === ownId);
      if (entry.team) item.dataset.team = entry.team;
      const portrait = document.createElement("img");
      portrait.className = "portrait";
      const face = portraitUrl(entry.character);
      if (face) portrait.src = face;
      // The costume color stands behind the face, so two players with one character differ at this small size.
      portrait.style.backgroundColor = costumeColor(entry.character, entry.costume) ?? "";
      portrait.alt = "";
      portrait.width = 160;
      portrait.height = 160;
      const cross = document.createElement("span");
      cross.className = "cross";
      item.append(portrait, cross);
      if (entry.score !== undefined) {
        const score = document.createElement("span");
        score.className = "token-score";
        score.textContent = String(entry.score);
        item.append(score);
      }
      return item;
    };
    this.rosterA.replaceChildren(...visible.filter((entry) => !teams || entry.team === "a").map(token));
    this.rosterB.replaceChildren(...visible.filter((entry) => teams && entry.team === "b").map(token));
    this.rosterB.hidden = !teams;
    this.rosterPanel.hidden = visible.length === 0;
    this.rosterA.setAttribute("aria-label", teams ? "Team A" : "Players");
  }
}

/** The name of the first key of an action, for example "V". */
function boundKey(action: "melee" | "heal"): string {
  return bindings.bindings.keyboard[action][0]!.replace(/^(Key|Digit)/, "");
}

/** A sample match for `?hud=preview`: 4 players in 2 teams, one player down. */
export function previewMatch(ownId: number, elapsedSeconds: number): MatchView {
  const others = characterIds("villain");
  const other = (index: number) => others[index % others.length]!;
  return {
    secondsLeft: Math.max(0, 272 - elapsedSeconds),
    roster: [
      { id: ownId, character: DEFAULT_CHARACTER, alive: true, team: "a" },
      { id: -1, character: other(1), alive: true, team: "a" },
      { id: -2, character: other(0), alive: false, team: "b" },
      { id: -3, character: other(3), alive: true, team: "b" },
    ],
  };
}

function clock(totalSeconds: number): string {
  const whole = Math.ceil(totalSeconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
