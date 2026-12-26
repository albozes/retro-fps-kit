import type { ClientModule } from "@kit/client/parts";
import { beamView } from "./beam.ts";
import { powerView } from "./power.ts";

/** What only this game shows (`ClientModule` in `packages/client/src/module.ts`). The rules are in `rules/`. */
export const modules = (): readonly ClientModule[] => [powerView, beamView];
