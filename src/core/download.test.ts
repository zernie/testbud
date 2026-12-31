import { expect, test } from "vitest";
import { installCommand, type ExactVersion } from "./download.js";

test("a version that can move does not type-check", () => {
  // Guards: an install line in a user's CI that takes whatever is newest.
  // @ts-expect-error -- a tag names no version
  const tag: ExactVersion = "latest";
  // @ts-expect-error -- a range takes the newest version in it
  const range: ExactVersion = "^2.1.0";
  // @ts-expect-error -- a major alone is a range
  const major: ExactVersion = "2";
  expect([tag, range, major]).toHaveLength(3);
});

test("the command names every program at its version", () => {
  expect(
    installCommand([
      { name: "a", version: "1.2.3" },
      { name: "@b/c", version: "0.9.0" },
    ]),
  ).toBe("npm install -g a@1.2.3 @b/c@0.9.0");
});
