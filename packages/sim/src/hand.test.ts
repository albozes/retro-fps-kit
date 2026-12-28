import { describe, expect, it } from "vitest";
import type { Level } from "./level.ts";
import { aimOrigin, eyePosition } from "./player.ts";
import type { PlayerState } from "./player.ts";
import { parseClientMessage } from "./protocol.ts";
import { flatLevel, makeInput } from "./testHelpers.ts";

const wall: Level = { ...flatLevel, boxes: [...flatLevel.boxes, { kind: "wall", min: [-5, 0, -0.6], max: [5, 4, -0.4] }] };
const player = (hand?: PlayerState["hand"]) => ({ x: 0, y: 0, z: 0, crouch: 0, yaw: 0, pitch: 0, hand }) as PlayerState;

describe("the hand of a headset", () => {
  it("starts the shot at the hand, but never behind a wall", () => {
    const eye = eyePosition(player());
    expect(aimOrigin(player(), wall)).toEqual(eye);
    expect(aimOrigin(player({ x: 0.3, y: -0.2, z: 0, yaw: 0, pitch: 0 }), wall)[0]).toBeCloseTo(0.3);
    expect(aimOrigin(player({ x: 0, y: 0, z: -1, yaw: 0, pitch: 0 }), wall)[2]).toBeCloseTo(-0.38);
  });

  it("comes through the protocol, and the server refuses an arm that is too long", () => {
    const send = (hand: object) => parseClientMessage(JSON.parse(JSON.stringify({ type: "input", input: makeInput({ viewTick: 1, hand: hand as never }) })));
    const good = { x: 0.2, y: -0.2, z: -0.4, yaw: 1, pitch: 0.2 };
    expect(JSON.stringify(send(good))).toContain('"hand":{');
    expect(send({ ...good, x: 3 })).toBeUndefined();
    expect(send({ ...good, yaw: null })).toBeUndefined();
  });
});
