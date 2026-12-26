import type { GameModule } from "@kit/sim";
import { lastStand } from "./lastStand.ts";
import { power } from "./power.ts";

/** The rules that only this game has (`GameModule` in `packages/sim/src/module.ts`). */
export const modules = (): readonly GameModule[] => [power, lastStand];
