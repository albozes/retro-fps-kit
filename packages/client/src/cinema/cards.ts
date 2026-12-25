import { cards } from "@game/data/client/cards.ts";
import type { Card, Cue } from "./api.ts";

/** A clip without a scene. `show` draws the picture at a time, in any order. */
export interface CardView {
  readonly canvas: HTMLCanvasElement;
  readonly cues: Cue[];
  show(seconds: number): void;
}

/** Makes a clip. The game gives its clips by name in `client/cards.ts`. */
export type CardMaker = (canvas: HTMLCanvasElement, card: Card) => Promise<CardView>;

export async function createCard(canvas: HTMLCanvasElement, card: Card): Promise<CardView> {
  const make = cards[card.card];
  if (!make) throw new Error(`The card "${card.card}" does not exist. The game has: ${Object.keys(cards).join(", ") || "none"} (client/cards.ts).`);
  return make(canvas, card);
}
