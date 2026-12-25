import rumbleData from "@game/data/view/rumble.json" with { type: "json" };

export interface RumbleEffect {
  readonly strong: number;
  readonly weak: number;
  readonly seconds: number;
}

/** An effect of rumble.json: `hurt`, `down` and `melee` of the engine, and those that a module asks for. */
export type RumbleEvent = string;

export function shotRumble(weapon: string): RumbleEffect {
  const shots: Readonly<Record<string, RumbleEffect>> = rumbleData.shots;
  return shots[weapon] ?? rumbleData.shots.default;
}

export function eventRumble(event: RumbleEvent): RumbleEffect {
  const effect = (rumbleData as Readonly<Record<string, unknown>>)[event] as RumbleEffect | undefined;
  if (!effect) throw new Error(`rumble.json has no effect "${event}".`);
  return effect;
}

const strength = (effect: RumbleEffect) => Math.max(effect.strong, effect.weak);

/** Decides if an effect starts: the shots of a fast weapon must not cut off the rumble of a hit on the player. */
export function createRumbleGate(): (effect: RumbleEffect, now: number) => boolean {
  let running = 0;
  let until = -Infinity;
  return (effect, now) => {
    if (now < until && strength(effect) < running) return false;
    running = strength(effect);
    until = now + effect.seconds;
    return true;
  };
}
