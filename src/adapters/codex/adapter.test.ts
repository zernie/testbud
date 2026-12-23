/**
 * codexAdapter's declared type: `CodexAdapter` keeps the literal capability
 * flags its record states, so a program that reads them still sees what Codex
 * can do after the object was given a named type.
 */
import { expectTypeOf, test } from "vitest";

import type { TestableAdapter } from "../../core/harness-test-spec.js";
import { codexAdapter, type CodexAdapter } from "./adapter.js";

test("CodexAdapter is a testable adapter with literal capability flags", () => {
  // Guards: the annotation did not widen the flags to `boolean`, which would say nothing.
  expectTypeOf<
    CodexAdapter["harnessTest"]["scriptedToolCalls"]
  >().toEqualTypeOf<true>();
  expectTypeOf<
    CodexAdapter["harnessTest"]["toolSelection"]
  >().toEqualTypeOf<false>();
  expectTypeOf<
    CodexAdapter["harnessTest"]["extensionKinds"][number]
  >().toEqualTypeOf<"plugin" | "skills">();
  // Guards: the named type still reaches the runner's `TestableAdapter` bound.
  expectTypeOf(codexAdapter).toExtend<TestableAdapter>();
});
