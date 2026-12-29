// The multiplayer journal: host or join a room, the lobby of the room, and the results of a match.
import { NAME_LENGTH, difficultyIds, getWeapon, isTeamMode, versusDefaults, versusLevels, versusMinutes, versusModes, versusSwitches } from "@kit/sim";
import type { RoomState, VersusSetup, VersusState } from "@kit/sim";
import { readCode } from "../../../signal/src/door.ts";
import world from "@game/data/world.json" with { type: "json" };
import text from "@game/data/view/multiplayer.json" with { type: "json" };
import type { MenuAction } from "../input/devices.ts";
import type { RoomEnd } from "../net/signal.ts";
import { awardsOf } from "./awards.ts";
import { modeBriefing, preloadBriefing } from "./briefing.ts";
import type { CastPicker } from "./castPicker.ts";
import { byId } from "./dom.ts";
import { adventures } from "../missions.ts";
import { weaponChoices } from "./loadout.ts";
import { costumeColor } from "../view/costume.ts";
import { padKeyboard } from "./padKeyboard.ts";
import { portraitUrl } from "./portraits.ts";
import { shareLink } from "./share.ts";
import type { PadHint } from "./padHints.ts";
import { navigateSheet, sheetHints } from "./sheetNav.ts";

export interface LobbyHandlers {
  onHost(name: string): void;
  onJoin(code: string, name: string): void;
  onLeave(): void;
  onClose(): void;
  onSetup(setup: VersusSetup): void;
  onStart(): void;
  onLobby(): void;
}

type Page = "door" | "room" | "results";
type Invitation = "ask" | "sent" | "copied" | "failed";
const modeText = text.modes as Readonly<Record<string, { name: string; rule: string; score: string }>>;

function part(tag: string, className: string, content: string): HTMLElement {
  return Object.assign(document.createElement(tag), { className, textContent: content });
}

function option(value: string, label: string): HTMLOptionElement {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = label;
  return element;
}

function cell(tag: "td" | "th", content: string): HTMLElement {
  const element = document.createElement(tag);
  element.textContent = content;
  if (tag === "th") (element as HTMLTableCellElement).scope = "row";
  return element;
}

/** Adds a check box to the rules of the match. */
function addSwitch(name: string): HTMLInputElement {
  const box = document.createElement("input");
  box.type = "checkbox";
  const label = document.createElement("label");
  label.className = "lobby-check";
  label.append(box, ` ${name}`);
  byId("lobby-setup").append(label);
  return box;
}

/** The name of a level: the title of its mission. */
function levelName(level: string): string {
  return adventures.find(({ mission }) => mission.level === level)?.mission.title ?? level;
}

export class Lobby {
  private readonly root = byId("lobby");
  private readonly status = byId("lobby-status");
  private readonly name = byId<HTMLInputElement>("lobby-name");
  private readonly codeInput = byId<HTMLInputElement>("lobby-code-input");
  private readonly setupBox = byId<HTMLFieldSetElement>("lobby-setup");
  private readonly selects = {
    mode: byId<HTMLSelectElement>("lobby-mode"),
    level: byId<HTMLSelectElement>("lobby-level"),
    difficulty: byId<HTMLSelectElement>("lobby-difficulty"),
    minutes: byId<HTMLSelectElement>("lobby-minutes"),
    weapons: byId<HTMLSelectElement>("lobby-weapons"),
  };
  private readonly oneHit = byId<HTMLInputElement>("lobby-one-hit");
  /** The switches of the game (`switches` in versus.json), by id. */
  private readonly switches = new Map(versusSwitches.map(({ id, label }) => [id, addSwitch(label)]));
  private readonly picker: CastPicker;
  private readonly tabs = [byId("lobby-tab-room"), byId("lobby-tab-match")];
  private readonly handlers: LobbyHandlers;
  private page: Page = "door";
  private room: RoomState | undefined;
  private code: string | undefined;
  /** The host pressed "Leave room" once while friends are in the room. */
  private closing = false;
  private inviteTimer: number | undefined;
  /** The address of this game for other devices, when the page runs on `localhost`. */
  private site: string | undefined;

  constructor(handlers: LobbyHandlers, name: string, picker: CastPicker) {
    this.handlers = handlers;
    this.picker = picker;
    this.name.value = name;
    this.name.maxLength = NAME_LENGTH;
    this.selects.mode.append(...versusModes.map((id) => option(id, modeText[id]!.name)));
    this.selects.level.append(...versusLevels.map((id) => option(id, levelName(id))));
    this.selects.difficulty.append(...difficultyIds().map((id) => option(id, id[0]!.toUpperCase() + id.slice(1))));
    this.selects.minutes.append(...versusMinutes.map((minutes) => option(String(minutes), `${minutes} minutes`)));
    this.selects.weapons.append(option("own", text.ownWeapons), ...weaponChoices().map((id) => option(id, `${getWeapon(id).displayName} only`)));
    this.showSetup(versusDefaults);

    byId("lobby-host").addEventListener("click", () => handlers.onHost(this.name.value));
    byId<HTMLFormElement>("lobby-join").addEventListener("submit", (event) => {
      event.preventDefault();
      const code = readCode(this.codeInput.value);
      if (code === undefined) return this.say(text.ends.noRoom);
      handlers.onJoin(code, this.name.value);
      // A guest can invite too, with the code that let the guest in.
      this.setCode(code);
    });
    for (const tab of this.tabs) tab.addEventListener("click", () => this.showTab(tab));
    byId("lobby-back").addEventListener("click", () => this.back());
    byId("lobby-start").addEventListener("click", () => handlers.onStart());
    byId("lobby-change").addEventListener("click", () => handlers.onLobby());
    byId("lobby-invite").addEventListener("click", () => void this.invite());
    // An open seat is a second, larger place to tap for the same invitation. The keys and the controller use the button.
    byId("lobby-open-seats").addEventListener("click", () => void this.invite());
    // "Close for all?" waits for the second press of the same button. Everything else takes the question back.
    byId("lobby-back").addEventListener("blur", () => this.askToClose(false));
    this.root.addEventListener("click", (event) => {
      if (!(event.target instanceof Element && event.target.closest("#lobby-back"))) this.askToClose(false);
    });
    for (const control of [...Object.values(this.selects), this.oneHit, ...this.switches.values()]) control.addEventListener("change", () => handlers.onSetup(this.setup()));
    // An iPhone keeps its keyboard open after a tap beside the field. It covers half of the page. Safari also moves the
    // click of that tap to the nearest control, which is the field again, so the click must not come.
    this.root.addEventListener("touchend", (event) => {
      const typing = [this.name, this.codeInput].find((field) => field === document.activeElement);
      if (!typing) return;
      if (event.target instanceof Element && event.target.closest("button, input, select, label")) return;
      event.preventDefault();
      typing.blur();
    });
    this.name.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this.name.blur();
    });
    this.root.addEventListener("keydown", (event) => {
      const picker = this.picker.focused();
      if (picker && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        this.picker.step(picker, event.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (event.key !== "Escape" || this.page !== "door") return;
      event.preventDefault();
      event.stopPropagation();
      this.back();
    });
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  /** The lobby of a room shows, not the first page. */
  get inRoom(): boolean {
    return this.open && this.page === "room";
  }

  /** Opens the first page. `code`: from a link of a friend. */
  showDoor(code?: string): void {
    this.room = undefined;
    this.code = undefined;
    this.say("");
    if (code !== undefined) this.codeInput.value = code;
    // The link of a friend has one purpose, so the page shows only the way into that room.
    this.root.toggleAttribute("data-invited", code !== undefined);
    this.show("door");
    (code === undefined ? byId("lobby-host") : byId("lobby-join-button")).focus();
  }

  hide(): void {
    padKeyboard.close();
    this.root.hidden = true;
    this.picker.setActive(false);
  }

  /** The rules that the player picked before the room was open. */
  setup(): VersusSetup {
    return {
      mode: this.selects.mode.value,
      level: this.selects.level.value,
      difficulty: this.selects.difficulty.value,
      minutes: Number(this.selects.minutes.value),
      weapons: this.selects.weapons.value,
      oneHit: this.oneHit.checked,
      switches: Object.fromEntries([...this.switches].map(([id, box]) => [id, box.checked])),
    };
  }

  /** Shows the picked rules before a room exists. */
  refresh(setup: VersusSetup): void {
    this.showSetup(setup);
  }

  /** `busy`: the game works on it, so the buttons of the first page wait. */
  say(message: string, busy = false): void {
    this.status.textContent = message;
    byId<HTMLButtonElement>("lobby-host").disabled = busy;
    byId<HTMLButtonElement>("lobby-join-button").disabled = busy;
  }

  ended(reason: RoomEnd): void {
    this.showDoor();
    this.say(text.ends[reason]);
  }

  setCode(code: string | undefined, site = this.site): void {
    this.code = code;
    this.site = site;
    byId("lobby-code").textContent = code ?? "";
    byId("lobby-code-box").hidden = code === undefined || this.page === "door";
    byId("lobby-open-seats").toggleAttribute("data-invites", code !== undefined);
  }

  /** What the first page says about the address of the player. `hidden`: the relay hides it from the other players. */
  setHidden(hidden: boolean): void {
    byId("lobby-ip-note").textContent = hidden ? text.ipHidden : text.ipShown;
  }

  setRoom(room: RoomState): void {
    this.room = room;
    const leads = room.you === room.leader;
    this.picker.setCostume(room.members.find(({ id }) => id === room.you)?.costume ?? 0);
    this.setupBox.disabled = !leads;
    this.showSetup(room.setup);
    // After the first match, the players stand in the order of the scoreboard.
    const played = room.members.some(({ total }) => total.matches > 0);
    const ranked = played ? [...room.members].sort((a, b) => b.total.points - a.total.points || b.total.wins - a.total.wins) : room.members;
    byId("lobby-players").replaceChildren(
      ...ranked.map((member) => {
        const seat = document.createElement("li");
        seat.className = "seat";
        seat.dataset.own = String(member.id === room.you);
        const portrait = document.createElement("img");
        const faceUrl = portraitUrl(member.character);
        if (faceUrl) portrait.src = faceUrl;
        // The costume color of the player, as in the HUD.
        portrait.style.backgroundColor = costumeColor(member.character, member.costume) ?? "";
        portrait.alt = "";
        portrait.width = portrait.height = 160;
        const face = part("span", "seat-face", "");
        face.append(portrait);
        if (member.id === room.leader) face.append(part("span", "seat-host", "Host"));
        seat.append(face, part("span", "seat-name", member.name));
        if (played) {
          const { points, wins } = member.total;
          const total = part("span", "seat-total", "");
          total.append(part("strong", "", `${points} points`), part("span", "", wins === 1 ? "1 win" : `${wins} wins`));
          seat.append(total);
        }
        return seat;
      }),
    );
    const open = Math.max(0, world.maxPlayers - room.members.length);
    byId("lobby-open-seats").replaceChildren(...Array.from({ length: open }, () => part("li", "seat seat-open", text.openSeat)));
    byId("lobby-invite").hidden = open === 0;
    // Alone, the invitation is the loudest thing on the page. With friends in the room, the start is.
    this.root.dataset.company = room.members.length > 1 ? "friends" : "alone";
    byId("lobby-tab-room-note").textContent = text.players.replace("{n}", String(room.members.length)).replace("{all}", String(world.maxPlayers));
    if (room.members.length === 1 || !leads) this.closing = false;
    const start = byId<HTMLButtonElement>("lobby-start");
    start.disabled = !leads;
    start.textContent = !leads ? text.waiting.replace("{name}", room.members.find(({ id }) => id === room.leader)?.name ?? "the host") : this.page === "results" ? "Play again" : "Start match";
    byId("lobby-change").hidden = !leads || this.page !== "results";
    this.say(this.closing ? text.closeRoomWhy : "");
  }

  showRoom(): void {
    const fresh = this.page !== "room" || !this.open;
    if (fresh) this.showTab(this.tabs[0]!);
    this.show("room");
    if (this.room) this.setRoom(this.room);
    if (fresh) (byId<HTMLButtonElement>("lobby-start").disabled ? this.picker.pickers.character : byId("lobby-start")).focus();
  }

  showResults(versus: VersusState, ownId: number): void {
    const winners = versus.scores.filter(({ id }) => versus.winners?.includes(id));
    const names = winners.map(({ name }) => name).join(" and ");
    const alone = winners.length === 1;
    const { own, one, draw } = text.teamWinner;
    byId("lobby-winner").textContent = versus.team
      ? alone && winners[0]!.id === ownId ? own : alone ? one.replace("{name}", names) : draw.replace("{names}", names)
      : winners.length === 1 ? (winners[0]!.id === ownId ? "You win!" : `${winners[0]!.name} wins!`) : `A draw: ${names}`;
    byId("lobby-score-label").textContent = modeText[versus.mode]!.score;
    byId("lobby-scores").replaceChildren(
      ...versus.scores.map((entry) => {
        const row = document.createElement("tr");
        row.dataset.own = String(entry.id === ownId);
        row.append(cell("th", entry.name), cell("td", String(entry.score)), cell("td", String(entry.knockouts)), cell("td", String(entry.downs)), cell("td", String(this.room?.members.find(({ player }) => player === entry.id)?.total.points ?? "")));
        return row;
      }),
    );
    const awards = awardsOf(versus.scores).map(({ name, title, text: reason }) => {
        const item = document.createElement("li");
        const heading = document.createElement("strong");
        heading.textContent = title;
        item.append(heading, ` ${name} ${reason}.`);
        return item;
    });
    if (awards.length === 0) awards.push(Object.assign(document.createElement("li"), { textContent: text.quiet }));
    byId("lobby-awards").replaceChildren(...awards);
    this.show("results");
    if (this.room) this.setRoom(this.room);
    byId(byId<HTMLButtonElement>("lobby-start").disabled ? "lobby-back" : "lobby-start").focus();
  }

  /** The controller buttons of the open page. B leaves only the first page: one press must not leave a room. */
  get hints(): PadHint[] {
    if (padKeyboard.isOpen) return padKeyboard.hints;
    return this.page === "door" ? [...sheetHints(this.root), { keys: ["back"], label: "Back" }] : sheetHints(this.root);
  }

  /** Opens the keyboard on the screen for a text field: for a controller and for a headset. */
  type(field: HTMLInputElement): void {
    if (field === this.name) padKeyboard.open({ field, title: "Your name", kind: "name" });
    else padKeyboard.open({ field, title: "Room code", kind: "code", next: byId("lobby-join-button") });
  }

  /** The screen for a headset: the keyboard covers the page. */
  get screen(): "pad-keyboard" | "lobby" {
    return padKeyboard.isOpen ? "pad-keyboard" : "lobby";
  }

  nav(action: MenuAction): void {
    if (padKeyboard.isOpen) return padKeyboard.nav(action);
    const field = document.activeElement;
    if (action === "confirm" && (field === this.name || field === this.codeInput)) return this.type(field as HTMLInputElement);
    if (action === "back") {
      if (this.page === "door") this.back();
      return;
    }
    navigateSheet(this.root, action);
  }

  private back(): void {
    if (this.page === "door") {
      this.hide();
      this.handlers.onClose();
      return;
    }
    // One tap must not end the game of everybody.
    const { room } = this;
    if (room && room.you === room.leader && room.members.length > 1 && !this.closing) return this.askToClose(true);
    this.askToClose(false);
    this.handlers.onLeave();
  }

  private askToClose(ask: boolean): void {
    if (ask === this.closing) return;
    this.closing = ask;
    byId("lobby-back").textContent = ask ? text.closeRoom : text.leave;
    this.say(ask ? text.closeRoomWhy : "");
  }

  private show(page: Page): void {
    padKeyboard.close();
    this.page = page;
    this.root.hidden = false;
    this.root.dataset.page = page;
    byId("lobby-title").textContent = page === "results" ? "Results" : page === "room" ? "Room" : this.root.hasAttribute("data-invited") ? text.friendsRoom : "Multiplayer";
    this.closing = false;
    byId("lobby-back").textContent = page === "door" ? "Back" : text.leave;
    this.showInvitation("ask");
    for (const part of this.root.querySelectorAll<HTMLElement>("[data-pages]")) part.hidden = !part.dataset.pages!.split(" ").includes(page);
    if (page === "door") this.setupBox.disabled = false;
    byId("lobby-cast").hidden = !this.picker.offered;
    if (page !== "results") this.picker.showIn(byId("lobby-cast"));
    this.picker.setActive(page !== "results");
    this.showWeaponRule();
    this.setCode(this.code);
  }

  /** The tabs show only on a phone (style.css). A larger screen has room for both parts. */
  private showTab(chosen: HTMLElement): void {
    for (const tab of this.tabs) {
      tab.setAttribute("aria-selected", String(tab === chosen));
      tab.tabIndex = tab === chosen ? 0 : -1;
    }
    this.root.dataset.tab = chosen === this.tabs[0] ? "room" : "match";
  }

  private showSetup(setup: VersusSetup): void {
    this.selects.mode.value = setup.mode;
    this.selects.level.value = setup.level;
    this.selects.difficulty.value = setup.difficulty;
    this.selects.minutes.value = String(setup.minutes);
    this.selects.weapons.value = setup.weapons;
    this.oneHit.checked = setup.oneHit;
    for (const [id, box] of this.switches) box.checked = setup.switches[id] === true;
    byId("lobby-rule").textContent = modeText[setup.mode]!.rule;
    byId("lobby-tab-match-note").textContent = modeText[setup.mode]!.name;
    // A team mission has guards and no clock. Its other rules are the rules of the single player mission.
    const team = isTeamMode(setup.mode);
    this.selects.difficulty.parentElement!.hidden = !team;
    for (const control of [this.selects.minutes, this.oneHit, ...this.switches.values()]) control.parentElement!.hidden = team;
    // The ladder has its own weapons.
    this.selects.weapons.parentElement!.hidden = team || setup.mode === "ladder";
    this.showWeaponRule();
    if (this.open) preloadBriefing(modeBriefing(setup.mode));
  }

  /** In a room, the rules of the match can choose the weapon. The page then says so in the place of the icons. */
  private showWeaponRule(): void {
    if (!this.open) return;
    const { mode, weapons } = this.setup();
    if (this.page !== "room" || isTeamMode(mode)) this.picker.setWeaponRule();
    else if (mode === "ladder") this.picker.setWeaponRule(text.ladderWeapons);
    else if (weapons !== "own") this.picker.setWeaponRule(text.oneWeapon.replace("{name}", getWeapon(weapons).displayName), weapons);
    else this.picker.setWeaponRule();
  }

  /** The button answers for a moment, then it asks again: a room has more than one open seat. */
  private showInvitation(state: Invitation): void {
    const [label, note] = text.invite[state] as [string, string];
    byId("lobby-invite-label").textContent = label;
    byId("lobby-invite-note").textContent = note;
    clearTimeout(this.inviteTimer);
    if (state !== "ask") this.inviteTimer = window.setTimeout(() => this.showInvitation("ask"), text.invite.showSeconds * 1000);
  }

  private async invite(): Promise<void> {
    if (this.code === undefined) return;
    const local = location.hostname === "localhost";
    if (local && this.site === undefined) return this.say(text.localLink);
    const link = new URL(local ? this.site! : location.href);
    link.search = "";
    link.hash = "";
    link.searchParams.set("room", this.code);
    this.say("");
    const shared = await shareLink(text.invite.message.replace("{code}", this.code), link.href, link.href);
    if (shared === "closed") return;
    this.showInvitation(shared);
    if (shared !== "failed") return;
    this.say(text.invite.byHand);
    this.status.append(" ", part("span", "invite-link", link.href));
  }
}
