import { pictures } from "@game/data/files.ts";
import { versusLadderSteps, versusModeRules } from "@kit/sim";
import briefings from "@game/data/view/briefings.json" with { type: "json" };
import multiplayer from "@game/data/view/multiplayer.json" with { type: "json" };
import { adventures } from "../missions.ts";

/** What the player has to do, for the card on the loading screen. */
export interface Briefing {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly note: string;
  /** Undefined: a card without a picture. Only for a game that has no briefing pictures at all. */
  readonly picture: string | undefined;
}

interface Text {
  readonly goal: string;
  readonly note: string;
}

function briefing(id: string, title: string, text: Text | undefined, goal = text?.goal): Briefing {
  const picture = pictures[`briefing/${id}.webp`];
  const drawn = Object.keys(pictures).some((path) => path.startsWith("briefing/"));
  if (!text || !goal || (drawn && !picture)) throw new Error(`The briefing "${id}" has no text or no picture (game/data/view/briefings.json).`);
  return { id, title, goal, note: text.note, picture };
}

export function missionBriefing(adventure: string): Briefing {
  const title = adventures.find(({ id }) => id === adventure)?.mission.title ?? "";
  return briefing(adventure, title, (briefings.missions as Readonly<Record<string, Text>>)[adventure]);
}

export function modeBriefing(mode: string): Briefing {
  const text = (briefings.modes as Readonly<Record<string, Text>>)[mode];
  const { target, lives } = versusModeRules(mode);
  const goal = text?.goal.replace("{target}", String(target)).replace("{lives}", String(lives)).replace("{steps}", String(versusLadderSteps));
  return briefing(mode, (multiplayer.modes as Readonly<Record<string, { name: string }>>)[mode]?.name ?? "", text, goal);
}

const loads = new Map<string, HTMLImageElement>();

/** Loads the picture before the level files take the line. The image element stays, so the browser keeps the picture. */
export function preloadBriefing({ picture }: Briefing): void {
  if (!picture || loads.has(picture)) return;
  const image = new Image();
  image.fetchPriority = "high";
  image.src = picture;
  loads.set(picture, image);
}
