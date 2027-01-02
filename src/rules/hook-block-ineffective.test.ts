/**
 * `hook-block-ineffective` as a rule module: which of the two files is the one
 * to fix. That such a hook does not block is `../core/hook-block.test.ts`'s.
 */
import { describe, expect, it } from "vitest";

import type { ScanInput } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { findingsOf } from "../core/apply-rules.js";
import { hookBlockIneffective } from "./hook-block-ineffective.js";

type Hook = ScanInput["hookBlockFindings"][number];
const found = (kind: Hook["kind"], scriptPath: string | null) =>
  findingsOf(
    hookBlockIneffective,
    ruleInput({
      hookBlockFindings: [
        {
          kind,
          scriptPath,
          event: "SessionStart",
          configFile: "a.json",
          message: "m",
          harnesses: ["reads-it"],
        },
      ],
      repoPath: (path) => path.replace("/x/", ""),
    }),
  );

describe("hook-block-ineffective", () => {
  it.each([
    ["wrong-event", "a.json", "hooks/gate.mjs"],
    ["wrong-field", "hooks/gate.mjs", "a.json"],
  ] as const)("a %s is fixed in %s and explained by %s", (kind, at, other) => {
    // Guards: only the config file named when the mistake is in the script (testbud#1126).
    expect(found(kind, "/x/hooks/gate.mjs")).toEqual([
      expect.objectContaining({ path: at, related: [{ path: other }] }),
    ]);
  });

  it("names the config file alone when the command is written in it", () => {
    const [f] = found("wrong-field", null);
    expect(f?.path).toBe("a.json");
    expect(f?.related).toBeUndefined();
  });

  // Guards: points for what the author may have meant (testbud#1768).
  it("charges a dropped answer, and not a block where nothing can be blocked", () => {
    const weight = (kind: Hook["kind"]) => found(kind, null)[0];
    expect(weight("wrong-field")?.price).toBe("hook-block");
    expect(weight("wrong-event")).toMatchObject({
      advisory: true,
      ceiling: "warn",
    });
    expect(weight("wrong-event")?.price).toBeUndefined();
  });
});
