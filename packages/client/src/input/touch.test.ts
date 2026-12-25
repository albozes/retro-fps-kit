import { describe, expect, it } from "vitest";
import tuning from "../data/input.json" with { type: "json" };
import { readTouch } from "./devices.ts";
import { TouchState } from "./touch.ts";

const { radius, deadZone, followRatio, runRatio } = tuning.touch.stick;

describe("touch stick", () => {
  it("moves forward and to the side from the point where the finger lands", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.move(1, 100, 300 - radius);
    expect(touch.read()).toMatchObject({ moveForward: 1, moveRight: 0 });
    touch.move(1, 100 + radius / 2, 300);
    const half = (0.5 - deadZone) / (1 - deadZone);
    expect(touch.read().moveRight).toBeCloseTo(half, 9);
  });

  it("counts a quick tap of a button once, also when the finger lifts before the next frame", () => {
    const touch = new TouchState();
    touch.down(1, "melee", 700, 300);
    touch.up(1);
    expect(touch.read().held).toMatchObject({ melee: true, fire: false });
    expect(touch.read().held.melee).toBe(false);
  });

  it("ignores a small slip of the thumb", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.move(1, 100 + radius * deadZone * 0.9, 300);
    expect(touch.read()).toMatchObject({ moveForward: 0, moveRight: 0 });
  });

  it("runs on a push past the ring to the front, not to the side", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.move(1, 100, 300 - radius * runRatio);
    expect(touch.read().held.run).toBe(true);
    touch.move(1, 100 + radius * runRatio, 300);
    expect(touch.read().held.run).toBe(false);
  });

  it("pulls the stick center behind a finger that goes too far", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.move(1, 100, 300 - radius * 4);
    expect(touch.stick()?.originY).toBeCloseTo(300 - radius * (4 - followRatio), 9);
    // A pull back now walks back at once. The finger does not travel the full way back.
    touch.move(1, 100, 300 - radius * 2);
    expect(touch.read().moveForward).toBeLessThan(0);
  });

  it("stops when the finger lifts", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.move(1, 100, 300 - radius);
    touch.up(1);
    expect(touch.read()).toMatchObject({ moveForward: 0, moveRight: 0 });
    expect(touch.stick()).toBeUndefined();
  });
});

describe("touch look and buttons", () => {
  it("turns the view by the drag of each frame", () => {
    const touch = new TouchState();
    touch.down(2, "look", 600, 200);
    touch.move(2, 640, 190);
    expect(touch.read()).toMatchObject({ lookX: 40, lookY: -10 });
    expect(touch.read()).toMatchObject({ lookX: 0, lookY: 0 });
    const actions = readTouch({ ...touch.read(), lookX: 100, lookY: 0 }, 1);
    expect(actions.look.yaw).toBeCloseTo(-100 * tuning.touch.radiansPerPixel, 9);
  });

  it("aims with the fire button while it fires", () => {
    const touch = new TouchState();
    touch.down(3, "fire", 700, 300);
    touch.move(3, 690, 300);
    expect(touch.read()).toMatchObject({ lookX: -10, held: { fire: true } });
    touch.up(3);
    expect(touch.read().held.fire).toBe(false);
  });

  it("moves and looks with two fingers at the same time", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.down(2, "look", 600, 300);
    touch.move(1, 100, 300 - radius);
    touch.move(2, 620, 300);
    expect(touch.read()).toMatchObject({ moveForward: 1, lookX: 20 });
  });

  it("gives a second finger on the move side the look", () => {
    const touch = new TouchState();
    touch.down(1, "move", 100, 300);
    touch.down(2, "move", 150, 200);
    touch.move(2, 170, 200);
    expect(touch.read()).toMatchObject({ moveForward: 0, moveRight: 0, lookX: 20 });
  });

  it("toggles crouch with a tap, and a jump ends it", () => {
    const touch = new TouchState();
    touch.down(4, "crouch", 700, 100);
    touch.up(4);
    expect(touch.read().held.crouch).toBe(true);
    touch.down(5, "jump", 760, 200);
    expect(touch.read().held).toMatchObject({ jump: true, crouch: false });
  });

  it("forgets the fingers on release but keeps the crouch", () => {
    const touch = new TouchState();
    touch.down(4, "crouch", 700, 100);
    touch.up(4);
    touch.down(3, "fire", 700, 300);
    touch.release();
    expect(touch.read().held).toMatchObject({ fire: false, crouch: true });
  });
});
