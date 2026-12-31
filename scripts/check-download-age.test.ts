import { expect, test } from "vitest";
import { ageProblem } from "./check-download-age.ts";

const time = {
  "1.0.0": "2026-01-01T00:00:00Z",
  "1.1.0": "2026-03-01T00:00:00Z",
  "1.2.0": "2026-06-01T00:00:00Z",
};
const tool = (version: "1.0.0" | "1.1.0" | "1.2.0" | "9.9.9") => ({
  name: "tool",
  version,
});

test("silent on the newest version and on a recent one", () => {
  expect(ageProblem(tool("1.2.0"), { newest: "1.2.0", time })).toBeNull();
  expect(ageProblem(tool("1.0.0"), { newest: "1.1.0", time })).toBeNull();
});

test("names the version to move to once the pinned one is old", () => {
  expect(ageProblem(tool("1.0.0"), { newest: "1.2.0", time })).toBe(
    "tool@1.0.0 is 151 days older than 1.2.0. Raise it where it is declared",
  );
});

test("a version npm does not list is a problem, not a pass", () => {
  // Guards: comparing with NaN, which is false both ways.
  expect(ageProblem(tool("9.9.9"), { newest: "1.2.0", time })).toContain(
    "npm does not list",
  );
});
