// The people of a level who speak (`LevelNpc.talk`), and those who hold a calm pose (`LevelNpc.pose`).
import { Group } from "three";
import { getCharacter, levelNpcs, raycastLevel } from "@kit/sim";
import type { Level, LevelNpc, PlayerState, RemotePlayer, Vec3 } from "@kit/sim";
import tuning from "../data/animation.json" with { type: "json" };
import data from "@game/data/view/people.json" with { type: "json" };
import { CastPoser, readPoses } from "../ui/castPose.ts";
import type { Speech } from "../ui/speechBubble.ts";
import { CharacterView } from "./characterView.ts";
import type { Model } from "./models.ts";

let poses = readPoses(data.poses);

/** Replaces the poses: the review of new poses tries several in one page. */
export function reviewPoses(entries: Parameters<typeof readPoses>[0]): void {
  poses = readPoses(entries);
}

const HEAD_HEIGHT = 1.6;
/** The tail of the speech bubble points here. */
const HAT_HEIGHT = 1.95;

/**
 * Decides when a person speaks. It has no 3D code, so a unit test can run it. A person says its lines in turn while
 * the player is near, one each `everySeconds`. After the last line it is silent until the player has been away.
 */
export class Talk {
  private next = 0;
  private wait = 0;
  private readonly lines: readonly string[];

  constructor(lines: readonly string[]) {
    this.lines = lines;
  }

  update(near: boolean, free: boolean, seconds: number): string | undefined {
    this.wait = Math.max(0, this.wait - seconds);
    if (!near) {
      if (this.next >= this.lines.length && this.wait === 0) this.next = 0;
      return undefined;
    }
    if (!free || this.wait > 0 || this.next >= this.lines.length) return undefined;
    this.wait = data.everySeconds;
    this.next += 1;
    return this.lines[this.next - 1];
  }
}

/** How a person calls the character that the player plays: "The Professor" is "Professor". */
export function calledName(character: string): string {
  return getCharacter(character).displayName.replace(/^The /, "");
}

interface Person {
  readonly npc: LevelNpc;
  readonly talk?: Talk;
  view?: CharacterView;
  poser?: CastPoser;
}

/** The people of the shown level: the figures with a pose, and the words of all. */
export class People {
  readonly group = new Group();
  private people: Person[] = [];
  private key = "";
  private readonly modelOf: (character: string) => Model | undefined;

  /** `modelOf` gives a character model, or undefined while it loads. */
  constructor(modelOf: (character: string) => Model | undefined) {
    this.modelOf = modelOf;
  }

  /** The characters with a pose that stand in the level now. Tests read it. */
  get shown(): string[] {
    return this.people.filter((person) => person.view).map(({ npc }) => npc.character);
  }

  /** Moves the people. It gives the words that somebody says now, or undefined. `free`: nobody speaks. `eye`: the camera. */
  update(level: Level, own: PlayerState, eye: Vec3, free: boolean, seconds: number): Speech | undefined {
    // Players against players do not meet them.
    const key = own.versus ? "versus" : `${level.id}:${own.character}`;
    if (key !== this.key) this.place(own.versus ? [] : levelNpcs(level, own.character), key);
    let speech: Speech | undefined;
    for (const person of this.people) {
      this.pose(person, seconds);
      const { npc, talk } = person;
      const line = talk?.update(own.alive && this.near(level, eye, npc), free && speech === undefined, seconds);
      if (line === undefined) continue;
      const [x, y, z] = npc.position;
      speech = { name: npc.talk!.name, text: line.replace("{name}", calledName(own.character)), at: [x, y + HAT_HEIGHT, z] };
    }
    return speech;
  }

  private place(npcs: readonly LevelNpc[], key: string): void {
    this.key = key;
    for (const { view } of this.people) view?.dispose();
    this.people = npcs.filter(({ pose, talk }) => pose !== undefined || talk).map((npc) => ({ npc, ...(npc.talk ? { talk: new Talk(npc.talk.lines) } : {}) }));
  }

  private pose(person: Person, seconds: number): void {
    const { character, name, pose: wanted, position: [x, y, z], yaw } = person.npc;
    if (wanted === undefined) return;
    if (!person.view) {
      const model = this.modelOf(character);
      if (!model) return;
      // `undefined` as the weapon model: it "loads", so nothing shows in the hand.
      person.view = new CharacterView(model, () => undefined);
      person.view.unarmed = true;
      person.poser = new CastPoser(person.view.root);
      this.group.add(person.view.root);
    }
    const id = -1000 - this.people.indexOf(person);
    person.view.update({ id, character, weapon: data.weapon, x, y, z, yaw, pitch: 0, vx: 0, vy: 0, vz: 0, onGround: true, alive: true, reloadTicks: 0, shotCount: 0 } as unknown as RemotePlayer, seconds);
    const pose = poses.find((entry) => entry.name === wanted);
    if (!pose) throw new Error(`people.json has no pose "${wanted}" for the person "${name}".`);
    person.poser!.calm(data.calmShare);
    person.poser!.apply(pose, tuning.gun.twistShare, false);
  }

  private near(level: Level, eye: Vec3, { position: [x, y, z] }: LevelNpc): boolean {
    const to: Vec3 = [x - eye[0], y + HEAD_HEIGHT - eye[1], z - eye[2]];
    const distance = Math.hypot(...to);
    if (distance > data.nearMeters) return false;
    if (distance < 1e-6) return true;
    return raycastLevel(level, eye, [to[0] / distance, to[1] / distance, to[2] / distance], distance) === undefined;
  }
}
