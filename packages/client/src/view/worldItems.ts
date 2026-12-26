// The items in the world. The sim owns them (`pickups.ts`). This view only draws them.
// A weapon spot is an open trunk with its weapon in it (`trunk` in weaponItems.json), or a plain box in a game without a
// trunk model. The lucky crate is a closed trunk: it opens, shows its roll and then its offer. A loose weapon turns low
// above the floor. A restoring item (first aid kit) lies on its place until somebody uses it.
import { Box3, BoxGeometry, Group, Mesh, Vector3 } from "three";
import type { Object3D } from "three";
import { crateRollWeapon } from "@kit/sim";
import type { CratePhase, PlayerState, WorldItem } from "@kit/sim";
import type { ItemLook } from "../module.ts";
import data from "@game/data/view/weaponItems.json" with { type: "json" };
import { isTool, plainTool } from "./plainTool.ts";
import { createMaterial } from "./materials.ts";
import { loadModel } from "./models.ts";
import type { WeaponModel } from "./weaponModel.ts";

/** The model of a weapon id: `null` has no model (boxes), `undefined` loads. */
export type ItemModels = (weapon: string) => WeaponModel | null | undefined;

/** The look of a restoring item (`restores` in weaponItems.json): a model, or a box with a cross. */
interface RestoreLook {
  readonly model?: string;
  readonly color?: string;
  readonly cross?: string;
  /** Width, height, depth of the box in meters. */
  readonly size?: readonly [number, number, number];
  /** Its name in the line of the kept items. */
  readonly name?: string;
  /** What the player reads after taking one for later. */
  readonly taken?: string;
  /** What the player reads after the use. */
  readonly message: string;
}

export function restoreLook(id: string): RestoreLook {
  const look = (data as unknown as { readonly restores?: Readonly<Record<string, RestoreLook>> }).restores?.[id];
  if (!look) throw new Error(`The restoring item "${id}" has no look. Add it to restores in view/weaponItems.json.`);
  return look;
}

interface Shown {
  readonly root: Group;
  /** It holds the weapon. For a loose weapon it turns and bobs. In a trunk it lies. */
  readonly holder: Group;
  /** The weapon lies in a trunk. */
  readonly lies: boolean;
  /** It lies on a thing of the level, without furniture. */
  readonly bare: boolean;
  /** The lid of a crate, when its model is there. It turns around the hinge. */
  lid?: Group;
  /** The look of a module for an item of its own kind. */
  readonly look?: ItemLook;
  /** The model key that shows, or "" for none. */
  key: string;
}

/** The look of an ammo box, and the words for its ammo (`ammo` in weaponItems.json). */
interface AmmoLook {
  /** The word for several rounds, for example "charges". */
  readonly name: string;
  readonly model?: string;
  /** The box, and the band around it. */
  readonly color?: string;
  readonly band?: string;
  /** Width, height, depth in meters. */
  readonly size?: readonly [number, number, number];
}

export function ammoLook(id: string): AmmoLook {
  const look = (data as unknown as { readonly ammo?: Readonly<Record<string, AmmoLook>> }).ammo?.[id];
  if (!look) throw new Error(`The ammo "${id}" has no look. Add it to ammo in view/weaponItems.json.`);
  return look;
}

/** The model of the furniture. A game without one has a plain grey box below the weapon. */
const furniture = (data.trunk as { readonly model?: string }).model;
const placeholderMaterial = createMaterial({ color: data.placeholder.color });
const placeholderGeometry = new BoxGeometry(...(data.placeholder.size as [number, number, number]));

/** The stand-in of a weapon without a model: a box, or a plain tool that lies with its head to the front. */
function standIn(weapon: string): Object3D {
  if (!isTool(weapon)) return new Mesh(placeholderGeometry, placeholderMaterial);
  const tool = plainTool(placeholderMaterial);
  tool.rotation.x = -Math.PI / 2;
  return new Group().add(tool);
}

/** The weapon that an item shows now: the roll of a crate changes with the tick. */
export function shownWeapon(item: WorldItem, tick: number): string | undefined {
  if (item.kind === "crate" && item.phase === "rolling") return crateRollWeapon(tick);
  return item.weapon;
}

/** Tells if the lid of a trunk is open: always at a weapon spot, at a crate in some phases. */
export function lidOpen(kind: WorldItem["kind"], phase: CratePhase | undefined): boolean {
  return kind === "spot" || phase === "rolling" || phase === "offer";
}

export class WorldItemsView {
  readonly root = new Group();
  private readonly shown = new Map<number, Shown>();
  private time = 0;
  private readonly models: ItemModels;
  private readonly onError: (message: string) => void;
  private readonly lookOf: (item: WorldItem) => ItemLook | undefined;

  /** `lookOf`: the look of a module for an item of its own kind (`ViewPart.item`). */
  constructor(models: ItemModels, onError: (message: string) => void, lookOf: (item: WorldItem) => ItemLook | undefined) {
    this.lookOf = lookOf;
    this.models = models;
    this.onError = onError;
    this.root.name = "world-items";
  }

  update(items: readonly WorldItem[], tick: number, seconds: number, own: PlayerState): void {
    this.time += seconds;
    const seen = new Set<number>();
    const bob = Math.sin((this.time * Math.PI * 2) / data.bobSeconds) * data.bobMeters;
    for (const item of items) {
      seen.add(item.id);
      const entry = this.shown.get(item.id) ?? this.create(item);
      this.showWeapon(entry, shownWeapon(item, tick));
      if (entry.lid) turnLid(entry.lid, lidOpen(item.kind, item.phase), seconds);
      entry.look?.update?.(own);
      if (item.kind === "restore") entry.root.visible = item.restores !== undefined;
      if (item.kind === "ammo") entry.root.visible = item.ammo !== undefined;
      if (item.kind !== "loose") continue;
      // A weapon that a guard dropped on the train moves with it.
      entry.root.position.set(...item.position);
      entry.holder.position.y = data.looseHeight + bob;
      entry.holder.rotation.y = item.yaw + this.time * data.turnRadiansPerSecond;
    }
    for (const [id, entry] of this.shown) {
      if (seen.has(id)) continue;
      this.root.remove(entry.root);
      this.shown.delete(id);
    }
  }

  /** The id and shown weapon of each item, and the state of the look of a module. Tests read it. */
  state(): { id: number; weapon: string }[] {
    return [...this.shown].map(([id, entry]) => ({ id, weapon: entry.key, ...entry.look?.state?.() }));
  }

  private create(item: WorldItem): Shown {
    const root = new Group();
    root.position.set(...item.position);
    root.rotation.y = item.yaw;
    const holder = new Group();
    root.add(holder);
    this.root.add(root);
    const look = this.lookOf(item);
    if (look) root.add(look.root);
    const entry: Shown = { root, holder, ...(look ? { look } : {}), lies: item.kind !== "loose", bare: item.bare === true, key: "" };
    this.shown.set(item.id, entry);
    if (item.kind === "restore") {
      const { model, color = "#f2f2ee", cross = "#e0322b", size = [0.44, 0.3, 0.24] } = restoreLook(item.home!);
      if (model === undefined) root.add(plainKit(size, color, cross));
      else
        loadModel(model).then(
          ({ scene }) => void root.add(scene.clone()),
          (error: unknown) => this.onError(`The model "${model}" did not load: ${error instanceof Error ? error.message : String(error)}`),
        );
    } else if (item.kind === "ammo") {
      const { model, color = "#4a5240", band = "#ffd23f", size = [0.36, 0.24, 0.24] } = ammoLook(item.home!);
      if (model === undefined) root.add(plainAmmoBox(size, color, band));
      else
        loadModel(model).then(
          ({ scene }) => void root.add(scene.clone()),
          (error: unknown) => this.onError(`The model "${model}" did not load: ${error instanceof Error ? error.message : String(error)}`),
        );
    } else if (item.bare) {
      // Flat on its side, with the barrel to the left. `showWeapon` puts it on the surface.
      holder.rotation.set(-Math.PI / 2, Math.PI, 0, "YXZ");
    } else if (item.kind !== "loose" && !look) {
      const add = async (model: string, use: (scene: Object3D) => void) => {
        try {
          const scene = (await loadModel(model)).scene.clone();
          root.add(scene);
          use(scene);
        } catch (error) {
          this.onError(`The model "${model}" did not load: ${error instanceof Error ? error.message : String(error)}`);
        }
      };
      // The front of the furniture is +Z. An item with yaw 0 looks to -Z.
      const turn = (scene: Object3D) => void (scene.rotation.y = Math.PI);
        const { position, leanDegrees, riseDegrees } = data.trunk.weapon;
        const [x, y, z] = position as [number, number, number];
        holder.position.set(-x, y, -z);
        holder.rotation.set((-leanDegrees * Math.PI) / 180, Math.PI, (-riseDegrees * Math.PI) / 180, "YXZ");
        if (furniture) void add(furniture, (scene) => {
          turn(scene);
          // `lid`: "" in the data: a furniture without a lid.
          if (data.trunk.lid) entry.lid = hingeLid(scene, lidOpen(item.kind, item.phase));
        });
        else root.add(plainStand(y));
    }
    return entry;
  }

  private showWeapon(entry: Shown, weapon: string | undefined): void {
    const found = weapon === undefined ? null : this.models(weapon);
    // While a model loads, the old picture stays.
    if (found === undefined) return;
    const key = weapon === undefined ? "" : (found?.key ?? weapon);
    if (key === entry.key) return;
    entry.key = key;
    entry.holder.clear();
    if (weapon === undefined) return;
    const model = found ? found.model.scene.clone() : standIn(weapon);
    if (entry.lies) {
      // The barrel (-Z) goes to the left, and the middle of the weapon goes to the holder.
      const middle = new Box3().setFromObject(model).getCenter(new Vector3());
      const side = new Group();
      side.rotation.y = Math.PI / 2;
      model.position.sub(middle);
      side.add(model);
      entry.holder.add(side);
    } else entry.holder.add(model);
    if (!entry.bare) return;
    entry.holder.position.y = 0;
    entry.root.updateMatrixWorld(true);
    entry.holder.position.y = entry.root.position.y - new Box3().setFromObject(entry.holder).min.y;
  }
}

/** A box with a cross on each long side and on its top. It glows a little, so it shows in a dark room. */
function plainKit([w, h, d]: readonly [number, number, number], color: string, cross: string): Object3D {
  const kit = new Group();
  const part = (size: [number, number, number], y: number, tint: string) => {
    const mesh = new Mesh(new BoxGeometry(...size), createMaterial({ color: tint, emissive: tint, emissiveIntensity: 0.35 }));
    mesh.position.y = y;
    kit.add(mesh);
  };
  part([w, h, d], h / 2, color);
  const [long, wide, out] = [h * 0.64, h * 0.22, 0.012];
  part([long, wide, d + out], h / 2, cross);
  part([wide, long, d + out], h / 2, cross);
  part([Math.min(long, w * 0.8), out, wide], h, cross);
  part([wide, out, Math.min(long, d * 0.8)], h, cross);
  return kit;
}

/** A box with a bright band and a handle. The band glows a little, so it shows in a dark room. */
function plainAmmoBox([w, h, d]: readonly [number, number, number], color: string, band: string): Object3D {
  const box = new Group();
  const part = (size: [number, number, number], y: number, tint: string, glow: number) => {
    const mesh = new Mesh(new BoxGeometry(...size), createMaterial({ color: tint, emissive: tint, emissiveIntensity: glow }));
    mesh.position.y = y;
    box.add(mesh);
  };
  part([w, h, d], h / 2, color, 0.15);
  part([w + 0.012, h * 0.3, d + 0.012], h * 0.55, band, 0.5);
  part([w * 0.5, 0.03, 0.04], h + 0.03, color, 0.15);
  return box;
}

/** A plain grey box that ends a little below the weapon at `height`. */
function plainStand(height: number): Object3D {
  const top = height - 0.1;
  const stand = new Mesh(new BoxGeometry(0.7, top, 0.35), placeholderMaterial);
  stand.position.y = top / 2;
  return stand;
}

/** Puts the lid of the trunk into a group with its origin on the hinge. */
function hingeLid(furniture: Object3D, open: boolean): Group {
  const lid = furniture.getObjectByName(data.trunk.lid);
  if (!lid?.parent) throw new Error(`The trunk model has no object "${data.trunk.lid}".`);
  const hinge = new Group();
  hinge.position.set(...(data.trunk.hinge as [number, number, number]));
  lid.parent.add(hinge);
  // attach keeps the place of the lid, also with the scale that a compressed model has on its nodes.
  hinge.attach(lid);
  hinge.rotation.x = open ? data.trunk.openRadians : 0;
  return hinge;
}

/** Moves the lid toward open or closed at an even speed. */
function turnLid(lid: Group, open: boolean, seconds: number): void {
  const target = open ? data.trunk.openRadians : 0;
  const step = (Math.abs(data.trunk.openRadians) / data.trunk.openSeconds) * seconds;
  const rest = target - lid.rotation.x;
  lid.rotation.x += Math.sign(rest) * Math.min(step, Math.abs(rest));
}

/** The prompt text of an item offer, for example "Swap for the Blaster". */
export function itemPrompt(offer: { readonly action: "take"; readonly weapon: string } | { readonly action: string }, displayName: (weapon: string) => string, freeSlot = false): string {
  if (!("weapon" in offer)) return (data.prompts as Readonly<Record<string, string>>)[offer.action] ?? "";
  return data.prompts[freeSlot ? "add" : "take"].replace("{weapon}", displayName(offer.weapon));
}

/** The note at a trunk that offers nothing (`refusedTrunk`). `weapon` is the display name of the weapon in the hand. */
export function refusedNote(reason: string, weapon: string): string {
  return ((data.refused as Readonly<Record<string, string>>)[reason] ?? (reason === "noWeapon" ? "You do not have the weapon for this ammo" : "")).replace("{weapon}", weapon);
}
