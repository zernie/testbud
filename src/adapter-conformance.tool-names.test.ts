/**
 * The conformance rows for how a harness reads a tool-name matcher
 * (`HookMatcherSubjects.toolNames`): facts that contradict each other are
 * reported to the adapter's author, before lint accuses a user on their word.
 */
import { expect, test } from "vitest";

import { runAdapterConformance } from "./adapter-conformance.js";
import type { HookToolNames } from "./core/matcher-facts.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

sharedSuite("a dialect's tool-name facts agree with each other", (adapter) => {
  // Guards: testbud#1540, facts that would call a working matcher dead or
  // send a permission rule to a field no hook reads.
  test("tool-name facts that contradict themselves are reported", () => {
    const { toolNames: shipped } =
      adapter.dialect.experimental_hookMatcherSubjects ?? {};
    const facts: HookToolNames = shipped ?? {
      readMatcher: (matcher) => ({ kind: "names", names: [matcher] }),
      nameHolds: () => true,
    };
    const failuresWith = (toolNames: HookToolNames) =>
      runAdapterConformance({
        ...adapter,
        dialect: {
          ...adapter.dialect,
          experimental_hookMatcherSubjects: {
            events: {},
            capturedFrom: "docs",
            toolNames,
          },
        },
      }).failures.filter((f) => f.includes("toolNames"));
    const [tool = ""] = facts.builtin ?? adapter.dialect.builtinAgentTools;
    expect(failuresWith(facts)).toEqual([]);
    expect(
      failuresWith({ ...facts, nameHolds: (c) => !tool.startsWith(c) }).length,
    ).toBeGreaterThan(0);
    expect(
      failuresWith({
        ...facts,
        readMatcher: (m) => ({ kind: "names", names: m.split(tool.charAt(1)) }),
      }).length,
    ).toBeGreaterThan(0);
    expect(failuresWith({ ...facts, ruleField: "nope" })).toHaveLength(1);
  });
});
