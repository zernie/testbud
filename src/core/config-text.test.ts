import { expect, test } from "vitest";
import { rawConfigOf } from "./config-text.js";

test("a config that cannot be read is a reason, not a throw", () => {
  // Guards: an unreadable `.testbudrc.json` crashing a hook, whose policy for a
  // bad config is to warn and go on.
  const refused = rawConfigOf(() => {
    throw new Error("EACCES: permission denied");
  });
  expect(refused).toEqual({
    kind: "broken",
    why: "cannot be read (EACCES: permission denied)",
  });
});

test("text is a value, nothing, or not JSON", () => {
  expect(rawConfigOf(() => '{"a":1}')).toEqual({
    kind: "read",
    value: { a: 1 },
  });
  expect(rawConfigOf(() => " \n")).toEqual({ kind: "none" });
  const typo = rawConfigOf(() => "{");
  expect(typo.kind === "broken" && typo.why).toMatch(/^not valid JSON \(/);
});
