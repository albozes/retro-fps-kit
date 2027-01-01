import type { VersusScore } from "@kit/sim";
import text from "@game/data/view/multiplayer.json" with { type: "json" };

export interface Award {
  readonly name: string;
  readonly title: string;
  readonly text: string;
}

/** The funny awards after a match (`awards` in multiplayer.json). They never change the score. */
export function awardsOf(scores: readonly Readonly<VersusScore>[]): Award[] {
  const given = new Set<number>();
  return text.awards.flatMap((award) => {
    const field = award.field as "drowned" | "melees" | "heads" | "downs" | "shots" | "knockouts" | "goals" | "bonus";
    const best = Math.max(...scores.map((entry) => entry[field]));
    const holders = scores.filter((entry) => entry[field] === best);
    const [holder] = holders;
    if (!holder || holders.length > 1 || best < award.least || given.has(holder.id)) return [];
    given.add(holder.id);
    return [{ name: holder.name, title: award.title, text: award.text.replace("{n}", String(best)) }];
  });
}
