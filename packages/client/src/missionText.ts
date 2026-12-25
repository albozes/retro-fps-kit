import type { PlayerState } from "@kit/sim";
import data from "@game/data/view/mission.json" with { type: "json" };

type Reasons = Readonly<Record<string, string | undefined>>;

/** The message for a shot that did not fire near a protected person (`protect` in sim/src/npcs.ts). */
export function blockedMessage({ blockedBy }: Pick<PlayerState, "blockedBy">, levelId: string): string {
  const own = (data.levels as Readonly<Record<string, { readonly blocked?: Reasons } | string | undefined>>)[levelId];
  const reason = blockedBy ?? "";
  return (typeof own === "object" ? own.blocked?.[reason] : undefined) ?? (data.blocked as Reasons)[reason] ?? "";
}
