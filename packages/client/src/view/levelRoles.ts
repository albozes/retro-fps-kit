// The role of an object in a level file, by its name. A module without imports: tools in Node read it too
// (tools/levels/tjunctions.ts).

/** What the game does with a level object. The prefixes are in skills/make-art/object-names.md. */
export type LevelObjectRole = "hidden" | "light" | "visible";

/** These objects give data to `sim` (collision, navmesh, spawns, routes, zones). The game does not draw them. */
const HIDDEN_PREFIXES = ["COL_", "NAV_", "ZONE_TARGET_", "CONCEAL_", "WATER_", "SPAWN_", "PATROL_", "PICKUP_"];

export function levelObjectRole(name: string): LevelObjectRole {
  if (name.startsWith("LIGHT_")) return "light";
  return HIDDEN_PREFIXES.some((prefix) => name.startsWith(prefix)) ? "hidden" : "visible";
}
