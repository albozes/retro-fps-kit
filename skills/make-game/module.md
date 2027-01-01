# Own rules: a rule module

A module adds rules to the engine without a change of `kit/`. It has two halves:

- `game/rules/<name>.ts`: the rule. It runs on the server too. It must not use the page, the screen, `Math.random` or the clock. Use `match.tick` for the time.
- `game/client/<name>.ts`: what the rule shows. It must not decide anything.

All parts that a module can have, with explanations: `GameModule` in `kit/packages/sim/src/module.ts` and `ClientModule` in `kit/packages/client/src/module.ts`. Read them first. Use the smallest part that does the work.

## Example: healing pads

A player who stands on a pad gets health back. A level says where the pads are.

`game/rules/healPads.ts`:

```ts
import { getCharacter, inside } from "@kit/sim";
import type { GameModule, LevelZone } from "@kit/sim";
import values from "@game/data/healPads.json" with { type: "json" };

// The module adds a field to the level file.
declare module "@kit/sim" {
  interface Level {
    readonly healPads?: readonly LevelZone[];
  }
}

export const healPads: GameModule = {
  name: "healPads",
  checkLevel(level, fail) {
    if (level.healPads?.length === 0) fail("its healPads list is empty");
  },
  start(match) {
    const pads = match.base.healPads;
    if (!pads) return undefined;
    return {
      afterPlayers() {
        if (match.tick % values.everyTicks !== 0) return;
        for (const { state } of match.seats.values()) {
          if (!state.alive || !pads.some((pad) => inside(pad, [state.x, state.y, state.z]))) continue;
          state.health = Math.min(getCharacter(state.character).health, state.health + values.health);
        }
      },
    };
  },
};
```

`game/data/healPads.json` has the values: `{ "everyTicks": 30, "health": 5 }`. There are 60 ticks in a second.

`game/rules/index.ts`:

```ts
import type { GameModule } from "@kit/sim";
import { healPads } from "./healPads.ts";

export const modules = (): readonly GameModule[] => [healPads];
```

`game/client/healPads.ts` shows the pads:

```ts
import { BoxGeometry, Mesh, MeshBasicMaterial } from "three";
import type { ClientModule } from "@kit/client/parts";

export const healPadsView: ClientModule = {
  name: "healPads",
  view: () => ({
    showLevel({ level, group }) {
      for (const { min, max } of level.healPads ?? []) {
        const pad = new Mesh(new BoxGeometry(max[0] - min[0], 0.03, max[2] - min[2]), new MeshBasicMaterial({ color: "#5fbf7f" }));
        pad.position.set((min[0] + max[0]) / 2, min[1] + 0.02, (min[2] + max[2]) / 2);
        group.add(pad);
      }
    },
  }),
};
```

`game/client/modules.ts`: add `healPadsView` to its list in the same way.

In the level file: `"healPads": [{ "name": "pad", "min": [-1, 0, 3], "max": [1, 2, 5] }]`.

A layout does not know the own fields of a game, and `greybox.py` writes the level file again. So a script of the game must add the fields after it. Put the script into `game/tools/`.

## Change the light

`update({ light, fog })` of a client view gives the even light of the level (`light.ambient`, `light.bounce`, `light.sun`). Remember the first intensity and multiply it, for example for a power cut. `light.pool.artShare` dims the lights of the art. `lampStop`, `lampStart` and `roomStart` from `@kit/client/parts` give the brightness while the power goes and comes back: a surge, darkness, short strikes, then too bright for a moment. `lampWeak` is the tremble of an emergency lamp, `lampEbb` lets light go away for some seconds. Start each lamp a little later the farther away it is. The lamps of a layout are the `PointLight` children of `group.getObjectByName("lamps")` in `showLevel`, in the order of `level.lamps`.

To look at such a state: read an own option of the address in the module, then `npm run look -- --level <id> --flag power=on`.

## Rules for a module

1. Put all values into a data file.
2. The state that the screen needs goes into the snapshot: `state()` and `ModuleState`. Keep it small, because it goes over the network 30 times a second.
   One more enemy during the match: `match.add({ name, position, yaw, character })`. It gives the id. Call `match.seats.get(id)!.bot!.alarm(...)` when it must know the player at once. Show its place a moment before (an own event), or it looks like a fault.
3. Tell the client about a moment with `match.emit` and `ModuleEvents`, for example to play a sound.
4. A thing that moves with people on it, like a lift or a train, needs `Carrier` in the rule and `Prediction` in `game/client/predict.ts`. This is the hardest kind of module. Make everything else first.
5. Test with two players before you call it done. First without devices: `npm run look -- --seen --level <id> --flag <name>=<value> --press KeyE`. Then `npm run host`, and open the address on two devices.
6. Give the module a debug flag (`flags` and `options` of `GameModule`) that starts a match right before the new thing, with all that it needs. The flag of the host also works in a room. Without it, each test begins with a long walk.
7. A thing that a player must be able to win needs a test that plays it: a small loop in the sim that aims, walks and ends the rule. It finds an enemy in a wall or a goal that never ends.

## Recipes

Finished special features, with what failed. The code is not in the kit, because few games need it.

| Recipe | Read it for |
|---|---|
| `recipes/changed-enemies.md` | Enemies that panic, hide, or become something else. A tool that holds and drains. Points for it with more players |
| `recipes/worn-gear.md` | A thing in the hands or on the back of another player, straps, a cable that hangs between them |
