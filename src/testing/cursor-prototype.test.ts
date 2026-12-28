/** What the conformance kit says about the Cursor prototype, right and wrong. */
import { expect, test } from "vitest";

import { runAdapterConformance } from "../adapter-conformance.js";
import type { HarnessAdapter } from "../core/adapter.js";
import { cursorPrototype } from "./cursor-prototype.test-support.js";

test("a merge that installs another shape than `registration` writes is reported", () => {
  // Guards: the hook an agent never reads, as a Cursor prototype installed it.
  const flat: HarnessAdapter = {
    ...cursorPrototype,
    hookProtocol: {
      ...cursorPrototype.hookProtocol,
      mergeRegistrations: (existing, compiled) => ({
        ...existing,
        hooks: compiled,
      }),
    },
  };
  expect(runAdapterConformance(cursorPrototype).failures).toEqual([]);
  expect(runAdapterConformance(flat).failures).toEqual([
    expect.stringContaining("experimental_mergeAsRegistered"),
  ]);
});
