import { modules } from "./module.ts";
import type { BotTuning } from "./bot.ts";
import botData from "@game/data/bots.json" with { type: "json" };
import { raycastLevel } from "./level.ts";
import type { Level, LevelEnemy } from "./level.ts";
import movement from "@game/data/movement.json" with { type: "json" };

const { kinds, shares, view } = botData.styles;

interface StyleKind {
  readonly combat: Partial<BotTuning["combat"]>;
  readonly reaction: Partial<BotTuning["reaction"]>;
  readonly aimScale: Readonly<Record<string, number>>;
  readonly retreatShare: number;
}

export type BotStyle = keyof typeof kinds;

const isStyle = (id: string): id is BotStyle => Object.hasOwn(kinds, id);

/** The mean open distance in front of a post, in meters. */
export function openView(level: Level, post: Pick<LevelEnemy, "position" | "yaw">): number {
  const [x, y, z] = post.position;
  const eye = [x, y + movement.height * 0.9, z] as const;
  let sum = 0;
  for (let ray = 0; ray < view.rays; ray += 1) {
    const yaw = post.yaw + ((ray / (view.rays - 1)) * 2 - 1) * view.halfAngleDegrees * (Math.PI / 180);
    sum += raycastLevel(level, [...eye], [-Math.sin(yaw), 0, -Math.cos(yaw)], view.maxMeters) ?? view.maxMeters;
  }
  return sum / view.rays;
}

/**
 * Gives each guard of a level its fighting style: the guards with the longest view shoot from far away, those with
 * the shortest view rush, the others are nervous. The order of the posts decides, not a fixed distance, so each map
 * gets the same mix. A guard with `style` keeps it. A guard that a rule module moves has no style.
 */
export function guardStyles(level: Level): ReadonlyMap<string, BotStyle> {
  const styles = new Map<string, BotStyle>();
  const free: { name: string; open: number }[] = [];
  for (const enemy of level.enemies ?? []) {
    if (enemy.action !== undefined || modules().some((module) => module.movesEnemy?.(enemy))) continue;
    if (enemy.style === undefined) free.push({ name: enemy.name, open: openView(level, enemy) });
    else if (isStyle(enemy.style)) styles.set(enemy.name, enemy.style);
    else throw new Error(`The guard ${enemy.name} of "${level.id}" has the unknown style "${enemy.style}".`);
  }
  free.sort((a, b) => b.open - a.open || (a.name < b.name ? -1 : 1));
  const marksmen = Math.round(free.length * shares.marksman);
  const rushers = Math.round(free.length * shares.rusher);
  free.forEach(({ name }, index) =>
    styles.set(name, index < marksmen ? "marksman" : index >= free.length - rushers ? "rusher" : "nervous"),
  );
  return styles;
}

/** The bot values of a guard with a style. `health` is its start health. */
export function styleTuning(tuning: BotTuning, style: BotStyle | undefined, health: number): BotTuning {
  if (style === undefined) return tuning;
  const kind = kinds[style] as StyleKind;
  const aim = Object.fromEntries(
    Object.entries(tuning.aim).map(([key, value]) => {
      const scale = kind.aimScale[key] ?? 1;
      return [key, Array.isArray(value) ? value.map((part: number) => part * scale) : (value as number) * scale];
    }),
  ) as BotTuning["aim"];
  return {
    ...tuning,
    aim,
    reaction: { ...tuning.reaction, ...kind.reaction },
    combat: { ...tuning.combat, ...kind.combat, retreatHealth: health * kind.retreatShare },
  };
}
