import type { Level, LevelBox, Vec3 } from "@kit/sim";
import { describe, expect, test } from "vitest";
import tuning from "../data/acoustics.json" with { type: "json" };
import { impulseResponse, probeRoom, roomMix } from "./acoustics.ts";

const FLOOR: LevelBox = { kind: "floor", min: [-100, -1, -100], max: [100, 0, 100] };

/** Four walls around the origin, `half` meters from it, and a roof at `roof` meters when given. */
function room(half: number, height: number, roof?: number): Level {
  const t = 0.3;
  const boxes: LevelBox[] = [
    FLOOR,
    { kind: "wall", min: [-half - t, 0, -half], max: [-half, height, half] },
    { kind: "wall", min: [half, 0, -half], max: [half + t, height, half] },
    { kind: "wall", min: [-half, 0, -half - t], max: [half, height, -half] },
    { kind: "wall", min: [-half, 0, half], max: [half, height, half + t] },
  ];
  if (roof !== undefined) boxes.push({ kind: "wall", min: [-half - t, roof, -half - t], max: [half + t, roof + t, half + t] });
  return { id: "test", boxes, spawns: [{ position: [0, 0, 0], yaw: 0 }] };
}

const EAR: Vec3 = [0.2, 1.62, 0.1];

describe("probeRoom and roomMix", () => {
  test("an open field has only the faint outdoor echo", () => {
    const field: Level = { id: "field", boxes: [FLOOR], spawns: [{ position: [0, 0, 0], yaw: 0 }] };
    const probe = probeRoom(field, EAR);
    expect(probe).toEqual({ roof: 0, walls: 0, meters: 0 });
    expect(roomMix(probe)).toEqual({ outdoor: tuning.sends.outdoor, room: 0, hall: 0 });
  });

  test("walls without a roof make a courtyard: more outdoor echo, no room", () => {
    const mix = roomMix(probeRoom(room(6, 5), EAR));
    expect(mix.outdoor).toBeCloseTo(tuning.sends.outdoor + tuning.sends.courtyard, 5);
    expect(mix.room + mix.hall).toBe(0);
  });

  test("a small roofed room gets the room reverb, a large one the hall reverb", () => {
    const small = roomMix(probeRoom(room(2.5, 3, 3), EAR));
    expect(small).toEqual({ outdoor: 0, room: tuning.sends.room, hall: 0 });
    const large = roomMix(probeRoom(room(20, 12, 12), EAR));
    expect(large.outdoor).toBe(0);
    expect(large.hall).toBeGreaterThan(large.room);
  });
});

describe("impulseResponse", () => {
  let seed = 1;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const energy = (samples: Float32Array, from: number, to: number) =>
    samples.slice(Math.floor(from * samples.length), Math.floor(to * samples.length)).reduce((sum, v) => sum + v * v, 0);

  for (const name of ["outdoor", "room", "hall"] as const) {
    test(`${name}: the length is the pre-delay and the decay, and the tail dies away`, () => {
      const rate = 48_000;
      const [left, right] = impulseResponse(name, rate, random);
      const { seconds, preDelayMs } = tuning.reverbs[name];
      expect(left.length).toBe(Math.round((preDelayMs / 1000) * rate) + Math.round(seconds * rate));
      expect(right.length).toBe(left.length);
      expect(left.slice(0, Math.round((preDelayMs / 1000) * rate) - 1).every((v) => v === 0)).toBe(true);
      expect(energy(left, 0.9, 1)).toBeLessThan(energy(left, 0, 0.3) / 1000);
      // The two channels differ, so the reverb is wide.
      expect(left.some((v, i) => v !== right[i])).toBe(true);
    });
  }
});
