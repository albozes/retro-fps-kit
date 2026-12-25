import { describe, expect, it } from "vitest";
import tuning from "../data/input.json" with { type: "json" };
import { applyAimAssist, createTargetTracker } from "./aimAssist.ts";
import type { AimAssistQuery } from "./aimAssist.ts";
import { readPad } from "./devices.ts";
import type { PadState } from "./devices.ts";
import { cleanStick } from "./stick.ts";

describe("stick", () => {
  it("ignores small drift and reaches the full value", () => {
    expect(cleanStick(0.08, -0.08)).toEqual({ x: 0, y: 0 });
    expect(cleanStick(1, 0).x).toBe(1);
    expect(cleanStick(0.97, 0).x).toBe(1);
    expect(Math.hypot(cleanStick(1, 1).x, cleanStick(1, 1).y)).toBeCloseTo(1, 9);
  });

  it("starts at zero at the edge of the dead zone", () => {
    expect(cleanStick(tuning.controller.innerDeadZone + 0.001, 0).x).toBeLessThan(0.01);
  });
});

describe("controller", () => {
  const pad = (axes: number[], pressed: number[] = []): PadState => ({
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => ({
      pressed: pressed.includes(index),
      value: pressed.includes(index) ? 1 : 0,
    })),
  });

  it("maps sticks and buttons to actions", () => {
    const actions = readPad(pad([0, -1, 1, 0], [3, 7]), 1 / 60, 1);
    expect(actions.moveForward).toBe(1);
    expect(actions.look.yaw).toBeCloseTo(-tuning.controller.yawRadiansPerSecond / 60, 9);
    expect(actions.held).toEqual({ jump: true, fire: true, reload: false, run: false, crouch: false, interact: false, melee: false, heal: false, special: false });
    // A runs, Y jumps, the left stick click crouches.
    expect(readPad(pad([0, -1, 0, 0], [0, 10]), 1 / 60, 1).held).toMatchObject({ jump: false, run: true, crouch: true });
    // B takes the mission photo.
    expect(readPad(pad([0, 0, 0, 0], [1]), 1 / 60, 1).held).toMatchObject({ interact: true, reload: false });
    // The right stick click swings the weapon (melee).
    expect(readPad(pad([0, 0, 0, 0], [11]), 1 / 60, 1).held).toMatchObject({ melee: true, crouch: false });
    // The left bumper is the special action of the game.
    expect(readPad(pad([0, 0, 0, 0], [4]), 1 / 60, 1).held).toMatchObject({ special: true, fire: false });
  });

  it("does nothing without input", () => {
    expect(readPad(pad([0, 0, 0, 0]), 1 / 60, 1)).toEqual({
      moveRight: 0,
      moveForward: 0,
      look: { yaw: 0, pitch: 0 },
      held: { jump: false, fire: false, reload: false, run: false, crouch: false, interact: false, melee: false, heal: false, special: false },
    });
  });
});

describe("aim assist", () => {
  const degrees = Math.PI / 180;
  /** The target is 10 m in front of the player and 3 degrees to the left of the crosshair. */
  const query = (changes: Partial<AimAssistQuery> = {}): AimAssistQuery => ({
    look: { yaw: -3 * degrees, pitch: 0 },
    change: { yaw: 0, pitch: 0 },
    eye: [0, 1.62, 0],
    targets: [{ x: 0, y: 0, z: -10 }],
    inputType: "controller",
    active: true,
    seconds: 1 / 60,
    ...changes,
  });

  it("pulls toward the target for a controller, more for touch, not for a mouse", () => {
    const pull = (inputType: AimAssistQuery["inputType"]) =>
      applyAimAssist(query({ inputType })).yaw - query().look.yaw;
    expect(pull("mouse")).toBe(0);
    expect(pull("controller")).toBeGreaterThan(0);
    expect(pull("touch")).toBeGreaterThan(pull("controller"));
  });

  it("never goes past the target", () => {
    const { yaw } = applyAimAssist(query({ seconds: 100 }));
    expect(yaw).toBeCloseTo(0, 9);
  });

  it("slows the look speed near a target only", () => {
    const change = { yaw: 0.01, pitch: 0 };
    const near = applyAimAssist(query({ change, active: false, look: { yaw: 0, pitch: 0 } }));
    expect(near.yaw).toBeLessThan(0.007);
    expect(near.yaw).toBeGreaterThanOrEqual(0.01 * (1 - tuning.aimAssist.byInput.controller.slowdown));
    expect(applyAimAssist(query({ change, targets: [] })).yaw).toBeCloseTo(query().look.yaw + 0.01, 9);
    const mouse = applyAimAssist(query({ change, inputType: "mouse", look: { yaw: 0, pitch: 0 } }));
    expect(mouse.yaw).toBeGreaterThan(0.0094);
  });

  it("does nothing when the player does nothing", () => {
    expect(applyAimAssist(query({ active: false }))).toEqual(query().look);
  });

  it("never helps toward the head: it leaves the body alone and goes down from the head", () => {
    const pitchAfter = (pitch: number) => applyAimAssist(query({ look: { yaw: 1 * degrees, pitch } })).pitch;
    expect(pitchAfter(-3 * degrees)).toBe(-3 * degrees);
    expect(pitchAfter(0)).toBeLessThan(0);
  });

  it("follows the level of the setting for each input type", () => {
    const pull = (inputType: AimAssistQuery["inputType"], level: AimAssistQuery["level"]) =>
      applyAimAssist(query({ inputType, level })).yaw - query().look.yaw;
    expect(pull("mouse", "auto")).toBe(0);
    expect(pull("mouse", "low")).toBeGreaterThan(0);
    expect(pull("mouse", "high")).toBeGreaterThan(pull("mouse", "medium"));
    expect(pull("mouse", "medium")).toBeGreaterThan(pull("mouse", "low"));
    expect(pull("controller", "off")).toBe(0);
    expect(pull("controller", "auto")).toBe(pull("controller", undefined));
    const change = { yaw: 0.01, pitch: 0 };
    const slowed = applyAimAssist(query({ change, active: false, inputType: "controller", level: "off" }));
    expect(slowed.yaw).toBeCloseTo(query().look.yaw + 0.01, 9);
  });

  it("stays on a guard who runs past at 5 m, and not for a mouse", () => {
    const run = (inputType: AimAssistQuery["inputType"], level: AimAssistQuery["level"]) => {
      const track = createTargetTracker();
      let look = { yaw: 0, pitch: 0 };
      let error = 0;
      for (let frame = 0; frame < 60; frame += 1) {
        const target = { id: 1, x: (4 * frame) / 60, y: 0, z: -5 };
        look = applyAimAssist(query({ look, inputType, level, targets: track([0, 1.62, 0], [target]) }));
        error = Math.max(error, Math.abs(look.yaw - Math.atan2(-target.x, 5)));
      }
      return error / degrees;
    };
    // The body is 0.4 m wide: 2.3 degrees to each side at 5 m.
    expect(run("controller", "high")).toBeLessThan(2.3);
    expect(run("controller", "auto")).toBeLessThan(2.3);
    expect(run("controller", "off")).toBeGreaterThan(30);
    expect(run("mouse", "auto")).toBeGreaterThan(30);
  });

  it("works across the border from PI to -PI", () => {
    const behind = query({ look: { yaw: Math.PI - 2 * degrees, pitch: 0 }, targets: [{ x: 0.01, y: 0, z: 10 }] });
    const turned = applyAimAssist(behind).yaw - behind.look.yaw;
    expect(turned).toBeGreaterThan(0);
    expect(turned).toBeLessThan(1 * degrees);
  });
});
