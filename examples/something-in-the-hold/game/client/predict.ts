import type { Level } from "@kit/sim";
import type { Prediction } from "@kit/client/prediction";

/** The moving thing of a level, for the prediction in the client, for example a lift. Undefined: there is none. */
export const predict = (_level: Level): Prediction | undefined => undefined;
