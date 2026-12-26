import ship from "./levels/ship.json" with { type: "json" };
import start from "./levels/start.json" with { type: "json" };

/** All levels. Add each new file of `levels/` here. The grey room `start` is only the map that the kit wants for multiplayer. */
export const levelFiles: readonly unknown[] = [ship, start];
