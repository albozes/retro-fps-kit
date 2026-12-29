import { getCharacter, getWeapon } from "@kit/sim";
import { CastView } from "./castView.ts";
import { byId } from "./dom.ts";
import { characterChoices, weaponChoices } from "./loadout.ts";
import type { Loadout } from "./loadout.ts";
import { nextIndex } from "./sheetNav.ts";

export type PickerKind = "character" | "weapon";

export interface CastPickerEvents {
  /** The player chose another character or weapon. */
  onChoose(loadout: Loadout): void;
  /** The choice moved with an arrow, a key or a click on an icon. */
  onMove(): void;
  onError(message: string): void;
}

/** A character with its own start weapon: a change of character selects the weapon of that character. */
function withCharacter(character: string): Loadout {
  return { character, weapon: getCharacter(character).weapon };
}

/**
 * The choice of the character and the weapon: the 3D cast in its panel, the character arrows and the row of weapon
 * icons. The open mission page and the multiplayer sheet show the same one. It moves into the page that is open
 * (`showIn`), so there is one 3D canvas and one choice for both.
 */
export class CastPicker {
  readonly pickers: Readonly<Record<PickerKind, HTMLElement>> = { character: byId("pick-character"), weapon: byId("pick-weapon") };
  /** The game lets the player choose (`chooseFrom` in game.json). Without it, the picker does not show and loads no models. */
  readonly offered = characterChoices().length > 0;
  private readonly root = byId("cast-picker");
  private readonly rule = byId("weapon-rule");
  private readonly lists: Readonly<Record<PickerKind, readonly string[]>> = { character: characterChoices(), weapon: weaponChoices() };
  private readonly events: CastPickerEvents;
  private cast: CastView | undefined;
  private current: Loadout;
  /** The weapon that the rules of a match give to everybody. */
  private ruleWeapon: string | undefined;

  constructor(loadout: Loadout, events: CastPickerEvents) {
    this.events = events;
    // Only these two fields: the caller can hand in a `Choice`, and its empty level then replaced the level of the mission
    // at the next weapon change.
    this.current = { character: loadout.character, weapon: loadout.weapon };
    if (!this.offered) {
      this.root.hidden = true;
      return;
    }
    try {
      const stage = byId<HTMLCanvasElement>("cast-stage");
      stage.dataset.vr = "live";
      this.cast = new CastView(stage, loadout.character, loadout.weapon, (message) => events.onError(message));
      stage.addEventListener("click", (event) => {
        const character = this.cast?.pick(event.clientX, event.clientY);
        if (character) this.choose(withCharacter(character));
      });
    } catch (error) {
      // Without 3D in the menu, the pickers still work.
      console.error(error);
      events.onError("The cast cannot show 3D models in this browser. The character pickers still work.");
    }
    for (const [kind, picker] of Object.entries(this.pickers) as [PickerKind, HTMLElement][]) {
      for (const button of picker.querySelectorAll<HTMLButtonElement>(".picker-step")) {
        button.addEventListener("click", () => {
          picker.focus();
          this.step(kind, Number(button.dataset.step) as 1 | -1);
        });
      }
    }
    this.makeWeaponIcons();
    this.show();
  }

  get loadout(): Loadout {
    return this.current;
  }

  /** Moves the picker into `place`. The 3D cast keeps its models. */
  showIn(place: HTMLElement): void {
    if (this.root.parentElement !== place) place.append(this.root);
  }

  /** The cast moves and draws only while its page is open. */
  setActive(active: boolean): void {
    this.cast?.setActive(active);
  }

  /**
   * The rules of a match choose the weapon: `text` says so in the place of the weapon icons. `weapon`: everybody
   * carries it, so the chosen figure holds it. Without `text`, the player chooses again.
   */
  setWeaponRule(text?: string, weapon?: string): void {
    this.rule.textContent = text ?? "";
    this.rule.hidden = text === undefined;
    this.pickers.weapon.hidden = text !== undefined;
    this.ruleWeapon = weapon;
    this.show();
  }

  /** The costume color of the player in a room. 0: the normal look. */
  setCostume(costume: number): void {
    this.cast?.setCostume(costume);
  }

  /** The picker with the focus. */
  focused(): PickerKind | undefined {
    return (Object.keys(this.pickers) as PickerKind[]).find((kind) => this.pickers[kind] === document.activeElement);
  }

  step(kind: PickerKind, direction: 1 | -1): void {
    const list = this.lists[kind];
    const next = list[nextIndex(list.indexOf(this.current[kind]), list.length, direction)];
    if (next === undefined) return;
    this.events.onMove();
    this.choose(kind === "character" ? withCharacter(next) : { ...this.current, weapon: next });
  }

  /** Debug data for tests. */
  castState(): ReturnType<CastView["state"]> | undefined {
    return this.cast?.state();
  }

  private choose(loadout: Loadout): void {
    if (loadout.character === this.current.character && loadout.weapon === this.current.weapon) return;
    this.current = loadout;
    this.show();
    this.events.onChoose(loadout);
  }

  private show(): void {
    if (!this.offered) return;
    const { character, weapon } = this.current;
    const characterName = getCharacter(character).displayName;
    const weaponName = getWeapon(weapon).displayName;
    byId("pick-character-value").textContent = characterName;
    byId("pick-weapon-value").textContent = weaponName;
    for (const button of byId("weapon-icons").querySelectorAll<HTMLButtonElement>(".weapon-icon")) {
      button.setAttribute("aria-pressed", String(button.dataset.weapon === weapon));
    }
    this.pickers.character.setAttribute("aria-valuetext", characterName);
    this.pickers.weapon.setAttribute("aria-valuetext", weaponName);
    this.cast?.setChoice(character, this.ruleWeapon ?? weapon);
  }

  /**
   * One button for each weapon, with the side view of its model as an icon (`CastView.weaponIcon`).
   * Without the 3D cast the buttons show the weapon names.
   */
  private makeWeaponIcons(): void {
    const row = byId("weapon-icons");
    for (const weapon of this.lists.weapon) {
      const name = getWeapon(weapon).displayName;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "weapon-icon";
      button.tabIndex = -1;
      button.dataset.weapon = weapon;
      button.setAttribute("aria-label", name);
      const icon = document.createElement("span");
      icon.className = "weapon-icon-mask";
      icon.setAttribute("aria-hidden", "true");
      button.append(icon);
      button.addEventListener("click", () => {
        this.pickers.weapon.focus();
        if (weapon !== this.current.weapon) this.events.onMove();
        this.choose({ ...this.current, weapon });
      });
      row.append(button);
      if (!this.cast) {
        button.textContent = name;
        button.classList.add("weapon-icon-text");
        continue;
      }
      this.cast
        .weaponIcon(weapon)
        .then((url) => {
          icon.style.maskImage = `url("${url}")`;
          icon.style.setProperty("-webkit-mask-image", `url("${url}")`);
        })
        .catch((error: unknown) => {
          console.error(error);
          button.textContent = name;
          button.classList.add("weapon-icon-text");
          this.events.onError(`The icon of the weapon "${name}" did not load. The picker shows its name.`);
        });
    }
  }
}
