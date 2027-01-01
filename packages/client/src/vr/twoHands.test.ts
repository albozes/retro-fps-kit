import { Quaternion, Vector3 } from "three";
import { expect, test } from "vitest";
import data from "../data/vr.json" with { type: "json" };
import { TwoHands } from "./twoHands.ts";

const FRONT = new Vector3(-0.03, 0.02, -0.4);
const right = { position: new Vector3(0.2, 1.3, -0.3), turn: new Quaternion().setFromAxisAngle(new Vector3(0.2, 1, 0.1).normalize(), 0.3) };
const at = (x = 0, y = 0, z = 0) => ({ position: FRONT.clone().applyQuaternion(right.turn).add(right.position).add(new Vector3(x, y, z)), turn: new Quaternion() });

test("the weapon points along both hands, without a jump, until the left hand lets go", () => {
  const hands = new TwoHands(data.twoHands);
  hands.update(false, right, at(), FRONT, 0);
  hands.update(true, right, at(0, 0.08), FRONT, 1);
  expect(hands.turn!.angleTo(right.turn)).toBeCloseTo(0, 5);
  hands.update(true, right, at(0, 0.08), FRONT, 2);
  const way = at(0, 0.08).position.sub(right.position).normalize();
  expect(FRONT.clone().applyQuaternion(hands.turn!).normalize().distanceTo(way)).toBeCloseTo(0, 5);
  expect(hands.update(false, right, at(), FRONT, 3)).toBe(false);
  expect(hands.turn).toBeUndefined();
});

test("the button keeps its own action: away from the weapon, and with a short press at it", () => {
  const hands = new TwoHands(data.twoHands);
  hands.update(true, right, at(0, -0.5), FRONT, 0);
  expect(hands.owns).toBe(false);
  // A hand that comes to the front with the button down does not take it.
  hands.update(true, right, at(), FRONT, 0.1);
  expect(hands.turn).toBeUndefined();
  hands.update(false, right, at(), FRONT, 0.2);
  hands.update(true, right, at(), FRONT, 1);
  expect(hands.owns).toBe(true);
  expect(hands.update(false, right, at(), FRONT, 1 + data.twoHands.tapSeconds / 2)).toBe(true);
});
