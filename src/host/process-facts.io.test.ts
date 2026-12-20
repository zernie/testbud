/** `processFacts` (`./process-facts.io.ts`): this process, read at the edge. */
import { expect, test } from "vitest";

import { processFacts } from "./process-facts.io.js";

test("the facts are this process's own", () => {
  // Guards: a root hands the engine the real process, not a copy taken earlier.
  expect(processFacts()).toEqual({
    env: process.env,
    cwd: process.cwd(),
    platform: process.platform,
    execPath: process.execPath,
  });
});
