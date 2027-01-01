/** `missingTests`: one finding per surface of the kind asked for, the notes after them. */
import { expect, it } from "vitest";

import { missingTests } from "./missing-tests.js";

const surface = (kind: "skill" | "hook", path: string) =>
  ({
    surface: kind,
    path,
    suggestedTest: `${path}.harness.mjs`,
    harnesses: ["reads-it"],
  }) as const;

it("names each surface of its kind, where its test goes, and the notes", () => {
  const notes = [{ kind: "plain", message: "two gaps" }] as const;
  const untested = [surface("skill", "a"), surface("hook", "b")];
  expect(missingTests("hook", { untested, notes })).toEqual([
    {
      kind: "finding",
      path: "b",
      subject: "b",
      message: "hook ships without a test or eval; add e.g. b.harness.mjs",
      harnesses: ["reads-it"],
    },
    ...notes,
  ]);
});
