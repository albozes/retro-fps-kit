import { describe, expect, it } from "vitest";
import tuning from "../data/animation.json" with { type: "json" };
import { AnimationPicker } from "./characterAnimation.ts";
import type { Motion } from "./characterAnimation.ts";

const still: Motion = { vx: 0, vz: 0, onGround: true, alive: true, reloadTicks: 0, yaw: 0 };
const DEGREES = Math.PI / 180;
const frame = 1 / 60;

describe("AnimationPicker", () => {
  it("selects idle, walk and run from the speed", () => {
    const picker = new AnimationPicker();
    expect(picker.update(still, frame).base).toBe("idle");
    expect(picker.update({ ...still, vx: tuning.walkFromSpeed }, frame).base).toBe("walk");
    expect(picker.update({ ...still, vz: -tuning.runFromSpeed }, frame).base).toBe("run");
  });

  it("selects the crouch clips for a crouched character, and stands up again", () => {
    const picker = new AnimationPicker();
    expect(picker.update({ ...still, crouch: 1 }, frame).base).toBe("crouch_idle");
    // Half down is enough. The clip fades in while the body goes down.
    expect(picker.update({ ...still, crouch: tuning.crouch.from }, frame).base).toBe("crouch_idle");
    const walk = picker.update({ ...still, crouch: 1, vz: -3.3 }, frame);
    expect(walk.base).toBe("crouch_walk");
    expect(walk.rate).toBe(tuning.crouch.maxRate);
    expect(picker.update({ ...still, crouch: 1, vz: -tuning.crouch.walkClipSpeed }, frame).rate).toBeCloseTo(1, 6);
    expect(picker.update({ ...still, crouch: 0.2, vz: -3.3 }, frame).base).toBe("run");
    expect(picker.update({ ...still, crouch: 0 }, frame).base).toBe("idle");
  });

  it("plays the run clip faster when the character moves faster", () => {
    const picker = new AnimationPicker();
    const slow = picker.update({ ...still, vx: tuning.runFromSpeed }, frame).rate;
    const fast = picker.update({ ...still, vx: tuning.runClipSpeed }, frame).rate;
    expect(fast).toBe(1);
    expect(slow).toBeLessThan(fast);
  });

  it("turns the legs to a side step and keeps the clip forward", () => {
    const picker = new AnimationPicker();
    // Yaw 0 looks to -Z. A step to -X goes to the left.
    let choice = picker.update({ ...still, vx: -tuning.runClipSpeed }, frame);
    for (let i = 0; i < 60; i += 1) choice = picker.update({ ...still, vx: -tuning.runClipSpeed }, frame);
    expect(choice.base).toBe("run");
    expect(choice.rate).toBe(1);
    expect(choice.legYaw).toBeCloseTo(tuning.legTurn.maxDegrees * DEGREES, 3);
  });

  it("plays the clip backward when the character moves back", () => {
    const picker = new AnimationPicker();
    // The view turns 90 degrees left (to -X). A motion to +X is straight back.
    const back = { ...still, yaw: Math.PI / 2, vx: tuning.runClipSpeed };
    let choice = picker.update(back, frame);
    expect(choice.rate).toBe(-1);
    expect(choice.legYaw).toBeCloseTo(0, 6);
    // Back and to the right: the legs face front-left and walk backward.
    const diagonal = { ...back, vz: -tuning.runClipSpeed };
    for (let i = 0; i < 60; i += 1) choice = picker.update(diagonal, frame);
    expect(choice.rate).toBeLessThan(0);
    expect(choice.legYaw).toBeCloseTo(45 * DEGREES, 3);
  });

  it("keeps the leg direction between the two switch angles", () => {
    const picker = new AnimationPicker();
    const at = (degrees: number) => {
      const angle = degrees * DEGREES;
      return picker.update({ ...still, vx: -Math.sin(angle) * 5, vz: -Math.cos(angle) * 5 }, frame).rate;
    };
    const middle = (tuning.legTurn.backFromDegrees + tuning.legTurn.forwardFromDegrees) / 2;
    expect(at(middle)).toBeGreaterThan(0);
    expect(at(tuning.legTurn.backFromDegrees + 1)).toBeLessThan(0);
    expect(at(middle)).toBeLessThan(0);
    expect(at(tuning.legTurn.forwardFromDegrees - 1)).toBeGreaterThan(0);
  });

  it("turns the legs back to the front when the character stops", () => {
    const picker = new AnimationPicker();
    for (let i = 0; i < 60; i += 1) picker.update({ ...still, vx: -5 }, frame);
    let choice = picker.update(still, frame);
    expect(choice.legYaw).toBeGreaterThan(0.5);
    for (let i = 0; i < 60; i += 1) choice = picker.update(still, frame);
    expect(choice.legYaw).toBeCloseTo(0, 3);
  });

  it("shows a jump only after a short time in the air", () => {
    const picker = new AnimationPicker();
    const air = { ...still, onGround: false };
    expect(picker.update(air, tuning.airSeconds / 2).base).toBe("idle");
    expect(picker.update(air, tuning.airSeconds).base).toBe("jump");
    expect(picker.update(still, frame).base).toBe("idle");
  });

  it("starts the overlay clips of game events once", () => {
    const picker = new AnimationPicker();
    picker.fire();
    picker.hit("head");
    expect(picker.update(still, frame).start).toEqual(["fire", "hit_head"]);
    expect(picker.update(still, frame).start).toEqual([]);
  });

  it("starts the reload clip when a reload starts", () => {
    const picker = new AnimationPicker();
    expect(picker.update({ ...still, reloadTicks: 30 }, frame).start).toEqual(["reload"]);
    expect(picker.update({ ...still, reloadTicks: 29 }, frame).start).toEqual([]);
    picker.update(still, frame);
    expect(picker.update({ ...still, reloadTicks: 30 }, frame).start).toEqual(["reload"]);
  });

  it("plays death and no overlays when the character is down", () => {
    const picker = new AnimationPicker();
    picker.hit("body");
    expect(picker.update({ ...still, alive: false, vx: 6 }, frame)).toEqual({ base: "death", rate: 1, legYaw: 0, start: [] });
    expect(picker.update(still, frame).base).toBe("idle");
  });
});
