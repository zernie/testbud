/** `assertKnownKeys` (`./known-keys.ts`): a field nobody declared is refused by name. */
import { expect, it } from "vitest";

import { assertKnownKeys } from "./known-keys.js";

const KNOWN = { trials: true, timeoutMs: true } as const;
const AT = { caller: "measure", type: "Spec" };
const check = (spec: object) => () => {
  assertKnownKeys(spec, KNOWN, AT);
};

it("accepts a spec of declared fields only", () => {
  expect(check({ trials: 1 })).not.toThrow();
});

it("names every unknown field, and suggests only a declared one that is close", () => {
  // Guards: a typo is refused with its fix, before anything is spent on a
  // setup the author did not ask for.
  expect(check({ trails: 1, zzz: 2 })).toThrow(
    /unknown Spec field "trails" — did you mean `trials`\?\n.*unknown Spec field "zzz"\n/,
  );
});
