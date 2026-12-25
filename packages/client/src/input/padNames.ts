import tuning from "../data/input.json" with { type: "json" };
import padButtons from "../data/padButtons.json" with { type: "json" };

type ControllerAction = keyof typeof tuning.bindings.controller;
export type PadKind = keyof typeof padButtons.kinds;

/** The kind of a controller from the id that the browser gives. An unknown controller has the names of the Xbox controller. */
export function padKindOf(id: string): PadKind {
  const kinds = Object.entries(padButtons.kinds) as [PadKind, { match: string }][];
  return kinds.find(([, { match }]) => new RegExp(match, "i").test(id))![0];
}

/** The name on the button of an action, from the bindings in input.json. */
export function padButtonName(kind: PadKind, action: ControllerAction): string {
  const index = tuning.bindings.controller[action][0];
  const name = (padButtons.kinds[kind].names as Readonly<Record<string, string>>)[String(index)];
  if (name === undefined) throw new Error(`padButtons.json has no name for button ${index} (${action}).`);
  return name;
}
