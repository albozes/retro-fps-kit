import { describe, expect, it } from "vitest";
import { poseDetail, poseDue } from "./poseDetail.ts";

describe("poseDetail", () => {
  it("always poses a near guard, also behind the camera", () => {
    expect(poseDetail(5, false)).toBe(1);
    expect(poseDetail(5, true)).toBe(1);
  });
  it("hides a guard outside the picture or very far away", () => {
    expect(poseDetail(40, false)).toBe("hidden");
    expect(poseDetail(500, true)).toBe("hidden");
  });
  it("poses a far guard less often", () => {
    expect([20, 30, 100].map((meters) => poseDetail(meters, true))).toEqual([1, 2, 4]);
  });
  it("gives each guard one pose in each group of frames, spread over the frames", () => {
    const due = (id: number) => [0, 1, 2, 3].filter((frame) => poseDue(4, frame, id));
    expect(due(10_000)).toHaveLength(1);
    expect(due(10_000)).not.toEqual(due(10_001));
  });
});
