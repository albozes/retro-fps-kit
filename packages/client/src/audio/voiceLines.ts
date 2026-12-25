import type { GameEvent } from "@kit/sim";
import sfxData from "@game/data/view/sfx.json" with { type: "json" };

export type GuardLine = keyof typeof sfxData.voices.guardRules;
export type HeroLine = keyof typeof sfxData.voices.heroRules;

type Entry = string | { readonly group: string; readonly for: readonly string[] };
type VoiceSet = Readonly<Record<string, readonly Entry[] | undefined>>;

interface Rule {
  readonly chance: number;
  readonly cooldownSeconds: number;
  readonly urgent?: boolean;
  readonly delaySeconds?: number;
  readonly maxMeters?: number;
  readonly volume?: number;
}

/** A voice line to play: the clip groups to pick from and the player who speaks. */
export interface Voice {
  readonly groups: readonly string[];
  readonly speaker: number;
  readonly delaySeconds: number;
  readonly volume: number;
}

/** A player as the voice lines need it. `meters`: the distance to the own player. */
export interface Speaker {
  readonly id: number;
  readonly character: string;
  readonly bot: boolean;
  readonly meters: number;
}

const { voices } = sfxData;
const guards: readonly VoiceSet[] = voices.guards;
const heroes: Readonly<Record<string, VoiceSet | undefined>> = voices.heroes;

/**
 * Selects the voice lines of the fight. It has no audio code, so a unit test can run it.
 * Each character has only its own voice. A character without a voice is silent.
 */
export function createVoiceLines(random: () => number = Math.random) {
  const lastLine = new Map<string, number>();
  const lastOfSide = new Map<string, number>();

  function say(side: "guards" | "heroes", line: string, key: string, rule: Rule, set: VoiceSet | undefined, speaker: Speaker, own: string, now: number): Voice[] {
    const groups = (set?.[key] ?? []).flatMap((entry) => (typeof entry === "string" ? [entry] : entry.for.includes(own) ? [entry.group] : []));
    if (groups.length === 0 || speaker.meters > (rule.maxMeters ?? Infinity)) return [];
    if (!rule.urgent && now - (lastOfSide.get(side) ?? -Infinity) < voices.pauseSeconds) return [];
    const kind = `${side} ${line}`;
    if (now - (lastLine.get(kind) ?? -Infinity) < rule.cooldownSeconds) return [];
    if (random() >= rule.chance) return [];
    const delaySeconds = rule.delaySeconds ?? 0;
    lastLine.set(kind, now);
    lastOfSide.set(side, now + delaySeconds);
    return [{ groups, speaker: speaker.id, delaySeconds, volume: rule.volume ?? 1 }];
  }

  function guard(line: GuardLine, speaker: Speaker, own: Speaker, now: number): Voice[] {
    return say("guards", line, line, voices.guardRules[line], guards[speaker.id % guards.length], speaker, own.character, now);
  }

  /** A line of a hero. `weapon`: the weapon of a pickup. */
  function hero(line: HeroLine, speaker: Speaker, now: number, weapon?: string): Voice[] {
    const key = weapon === undefined ? line : `${line}-${weapon}`;
    return say("heroes", line, key, voices.heroRules[line], heroes[speaker.character], speaker, speaker.character, now);
  }

  /** Gives the lines for one event. `find` gives a player of the match. */
  function event(event: GameEvent, own: Speaker | undefined, find: (id: number) => Speaker | undefined, now: number): Voice[] {
    if (!own) return [];
    if (event.type === "spot") {
      const speaker = find(event.player);
      if (event.target !== own.id || !speaker) return [];
      return [...guard("spot", speaker, own, now), ...hero("answer", own, now)];
    }
    if (event.type === "remark") {
      const speaker = find(event.player);
      return speaker ? guard(event.remark, speaker, own, now) : [];
    }
    if (event.type === "swap") return event.player === own.id ? hero("pickup", own, now, event.weapon) : [];
    if (event.type === "drown") {
      const victim = event.player === own.id ? own : find(event.player);
      return victim && !victim.bot ? hero("death", victim, now) : [];
    }
    if (event.type !== "hit") return [];
    const victim = event.victim === own.id ? own : find(event.victim);
    if (!victim) return [];
    const lines: Voice[] = [];
    if (victim.bot) lines.push(...guard(event.killed ? "death" : "hurt", victim, own, now));
    else lines.push(...hero(event.killed ? "death" : "hurt", victim, now));
    if (victim === own && !event.killed) {
      const attacker = find(event.attacker);
      if (attacker?.bot) lines.push(...guard("taunt", attacker, own, now));
    }
    if (event.attacker === own.id && victim !== own && event.killed) lines.push(...hero("kill", own, now));
    return lines;
  }

  return { event, hero };
}

/** Finds the jumps and the hard landings of the own player. */
export function createJumpWatch(): (player: { readonly vy: number; readonly onGround: boolean; readonly alive: boolean }, seconds: number) => "jump" | "land" | undefined {
  let grounded = false;
  let airSeconds = 0;
  return ({ vy, onGround, alive }, seconds) => {
    const [before, fell] = [grounded, airSeconds];
    grounded = onGround && alive;
    airSeconds = onGround || !alive ? 0 : airSeconds + seconds;
    if (!alive) return undefined;
    if (before && !onGround && vy > 0) return "jump";
    return onGround && fell >= voices.hardLandingSeconds ? "land" : undefined;
  };
}
