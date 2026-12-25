import { expect, test } from "vitest";
import { programOf } from "./update.ts";

test("the program file of a built page is the source of its module script", () => {
  const html = '<head><script type="module" crossorigin src="./assets/index-_wxmT2_u.js"></script></head>';
  expect(programOf(html)).toBe("./assets/index-_wxmT2_u.js");
});

test("a page without a module script has no program file", () => {
  expect(programOf('<script src="a.js"></script>')).toBeUndefined();
});
