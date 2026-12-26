import { hash01, levelObjects, nearNode, objectKind, secondsToTicks } from "@kit/sim";
import type { GameModule, LevelEnemy, Vec3 } from "@kit/sim";
import values from "@game/data/lastStand.json" with { type: "json" };

declare module "@kit/sim" {
  interface ModuleEvents {
    /** An alien arrives here in a moment. */
    readonly beamIn: { readonly type: "beamIn"; readonly place: Vec3 };
  }
}

/** While the escape pod gets ready, more aliens beam in when the player has beaten the ones around him. So nobody waits alone. */
export const lastStand: GameModule = {
  name: "lastStand",
  checkLevel(level, fail) {
    if (level.id === "ship" && !levelObjects(level).some(({ id }) => id === values.timer)) fail(`it has no object "${values.timer}" for the last stand`);
  },
  start(match) {
    const index = levelObjects(match.base).findIndex(({ id }) => id === values.timer);
    if (index < 0) return undefined;
    const whole = objectKind(levelObjects(match.base)[index]!.kind).work ?? 0;
    let quietSince: number | undefined;
    let coming: { readonly at: number; readonly enemies: LevelEnemy[] } | undefined;
    const clear = () => {
      quietSince = undefined;
      coming = undefined;
    };
    return {
      afterPlayers() {
        const timer = match.objects[index]!;
        const work = timer.work ?? 0;
        const people = [...match.seats.values()].filter(({ bot, state }) => !bot && state.alive).map(({ state }) => state);
        if (timer.done || work <= 0 || match.won || people.length === 0) return clear();
        const from = (place: { readonly x: number; readonly z: number }) => Math.min(...people.map((player) => Math.hypot(player.x - place.x, player.z - place.z)));
        if (coming) {
          if (match.tick < coming.at) return;
          for (const enemy of coming.enemies) {
            const { state, bot } = match.seats.get(match.add(enemy))!;
            const player = [...people].sort((a, b) => Math.hypot(a.x - state.x, a.z - state.z) - Math.hypot(b.x - state.x, b.z - state.z))[0]!;
            bot!.alarm(player.id, { x: player.x, y: player.y, z: player.z }, match.world);
          }
          return clear();
        }
        if ([...match.seats.values()].some(({ bot, state }) => bot && state.alive && from(state) < values.nearMeters)) return void (quietSince = undefined);
        quietSince ??= match.tick;
        if (match.tick - quietSince < secondsToTicks(values.pauseSeconds) || work > whole - values.endSeconds) return;
        const size = (values.group as Record<string, number>)[match.options.difficulty ?? "normal"] ?? values.group.normal;
        const enemies = values.places
          .map(([x, y, z, yaw], i) => ({ position: [x, y, z] as Vec3, yaw: (yaw! * Math.PI) / 180, order: hash01(match.tick, i) }))
          .filter(({ position: [x, y, z] }) => from({ x, z }) >= values.clearMeters && nearNode(match.world.nav, { x, y, z }) >= 0)
          .sort((a, b) => a.order - b.order)
          .slice(0, size)
          .map(({ position, yaw }, i): LevelEnemy => ({ name: `beam_${match.tick}_${i}`, position, yaw, character: values.character }));
        for (const { position } of enemies) match.emit({ type: "beamIn", place: position });
        coming = { at: match.tick + secondsToTicks(values.lightSeconds), enemies };
      },
      reset: clear,
      restart: clear,
    };
  },
};
