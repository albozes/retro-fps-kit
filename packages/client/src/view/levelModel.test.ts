import { describe, expect, it } from "vitest";
import { levelObjectRole, pointLightSettings } from "./levelModel.ts";

describe("level objects", () => {
  it("hides the data objects of sim and keeps the visible geometry", () => {
    for (const name of ["COL_kit_stone_wall", "NAV_floor", "ZONE_TARGET_altar", "CONCEAL_1", "SPAWN_PLAYER_1", "SPAWN_ENEMY_2", "PATROL_a_1", "PICKUP_ammo_1"]) {
      expect(levelObjectRole(name), name).toBe("hidden");
    }
    for (const name of ["kit_stone_wall_v1", "DOOR_gate", "FX_shaft", "decal_ground_patches_512x512_ground"]) {
      expect(levelObjectRole(name), name).toBe("visible");
    }
    expect(levelObjectRole("LIGHT_brazier_1")).toBe("light");
  });

  it("reads the custom properties of a light and refuses bad values", () => {
    expect(pointLightSettings("LIGHT_a", { color: "ffaa55", intensity: 4, range: 8 })).toEqual({ color: "#ffaa55", intensity: 4, range: 8, flicker: 0, loose: 0 });
    expect(pointLightSettings("LIGHT_a", { color: "#ffaa55", intensity: 4, range: 8, flicker: 3 }).flicker).toBe(1);
    expect(() => pointLightSettings("LIGHT_a", { color: "orange", intensity: 4, range: 8 })).toThrow(/LIGHT_a.*hex/);
    expect(() => pointLightSettings("LIGHT_b", { color: "#ffaa55", range: 8 })).toThrow(/LIGHT_b.*intensity/);
    expect(() => pointLightSettings("LIGHT_c", { color: "#ffaa55", intensity: 4, range: -1 })).toThrow(/LIGHT_c.*range/);
  });
});
