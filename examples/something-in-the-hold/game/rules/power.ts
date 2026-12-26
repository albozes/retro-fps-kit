import { nearNode, objectDone, secondsToTicks } from "@kit/sim";
import type { GameModule } from "@kit/sim";
import values from "@game/data/power.json" with { type: "json" };

/** The repair makes noise: after each step, more aliens near the reactor know where the player is. After the last one, all aliens hunt the players to the end. */
export const power: GameModule = {
  name: "power",
  checkLevel(level, fail) {
    if (level.id !== "ship") return;
    for (const id of [values.source, ...values.repairs]) if (!level.objects?.some((object) => object.id === id)) fail(`it has no object "${id}" for the power`);
  },
  start(match) {
    const source = match.base.objects?.find(({ id }) => id === values.source);
    if (!source) return undefined;
    const middle = { x: (source.min[0] + source.max[0]) / 2, z: (source.min[2] + source.max[2]) / 2 };
    const away = (body: { readonly x: number; readonly z: number }) => Math.hypot(body.x - middle.x, body.z - middle.z);
    let heard = 0;
    /** Each alien goes to the nearest player that it can reach. One behind a closed door waits for the door. */
    const hunt = () => {
      const { nav } = match.world;
      const seats = [...match.seats.values()].filter(({ state }) => state.alive);
      const routes = seats.filter(({ bot }) => !bot).map(({ state }) => {
        const node = nearNode(nav, state);
        return { id: state.id, route: { place: node >= 0 ? nav.position(node) : state, distances: nav.distancesTo(node) } };
      });
      for (const { state, bot } of seats) {
        const node = bot ? nearNode(nav, state) : -1;
        const best = node < 0 ? undefined : routes.filter(({ route }) => Number.isFinite(route.distances[node])).sort((a, b) => a.route.distances[node]! - b.route.distances[node]!)[0];
        if (best) bot!.track(best.id, best.route, match.world);
      }
    };
    return {
      afterPlayers() {
        const repaired = values.repairs.filter((id) => objectDone(match.base, match.objects, id)).length;
        if (repaired === values.repairs.length) {
          heard = repaired;
          if (!match.won && match.tick % secondsToTicks(values.huntSeconds) === 0) hunt();
          return;
        }
        if (repaired <= heard) return;
        heard = repaired;
        const meters = values.wakes[repaired - 1]!;
        const seats = [...match.seats.values()].filter(({ state }) => state.alive);
        const player = seats.filter(({ bot }) => !bot).sort((a, b) => away(a.state) - away(b.state))[0]?.state;
        if (!player) return;
        for (const { state, bot } of seats) if (bot && away(state) < meters) bot.alarm(player.id, { x: player.x, y: player.y, z: player.z }, match.world);
      },
      reset: () => void (heard = 0),
    };
  },
};
