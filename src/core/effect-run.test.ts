/** `runEffect` (`./effect-run.ts`): the edge where an Effect program becomes a promise. */
import { expect, it } from "vitest";

import { runEffect } from "./effect-run.js";

it("resolves with the program's value and rejects with its own error", async () => {
  await expect(runEffect((fx) => fx.Effect.succeed(1))).resolves.toBe(1);
  const own = new Error("mine");
  // Guards: a caller that matches on the error gets it, not Effect's wrapper.
  await expect(runEffect((fx) => fx.Effect.fail(own))).rejects.toBe(own);
});

it("an aborted signal interrupts a program that would never end", async () => {
  // Guards: a cancelled run is stopped, not awaited for ever.
  await expect(
    runEffect((fx) => fx.Effect.never, AbortSignal.abort()),
  ).rejects.toBeDefined();
});
