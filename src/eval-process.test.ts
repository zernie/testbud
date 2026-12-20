/** `evalProcessOf` (`./eval-process.ts`): the eval's environment, parsed once at a root. */
import { expect, test } from "vitest";

import { detectBilling } from "./eval-cost.js";
import { evalProcessOf } from "./eval-process.js";

const facts = (env: Record<string, string>) => ({
  env,
  cwd: "/w",
  platform: "linux" as const,
  execPath: "/node",
});

test("an empty environment is lock off, epoch 1, the facts kept", () => {
  const p = evalProcessOf(facts({}));
  // Guards: no variable set means no lock and the first behaviour epoch.
  expect(p.lockMode).toBe("off");
  expect(p.evalApiVersion).toBe(1);
  // Guards: the facts a root read pass through untouched.
  expect(p).toMatchObject({ cwd: "/w", platform: "linux", execPath: "/node" });
});

test("the lock mode, the epoch and the billing come from the environment handed in", () => {
  const env = {
    ...process.env,
    TESTBUD_EVAL_LOCK: "check",
    TESTBUD_EVAL_API_VERSION: "3",
  };
  const p = evalProcessOf({ ...facts({}), env });
  // Guards: the engine reads these off the facts a root handed in, never the process.
  expect(p.lockMode).toBe("check");
  expect(p.evalApiVersion).toBe(3);
  expect(p.billing).toEqual(detectBilling(env));
  // Guards: an environment with no key is not metered.
  expect(evalProcessOf(facts({})).billing).toEqual({
    metered: false,
    keyVar: null,
  });
});
