/**
 * `hand-written-hook` as a rule module: one finding per line, at the config
 * file it is written in, and a report lists only the lines the rule fires at.
 */
import { describe, expect, it } from "vitest";

import { findingsOf } from "../core/apply-rules.js";
import type { ScanInput } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { handWrittenHook } from "./hand-written-hook.js";

type Line = ScanInput["handWrittenHooks"][number];
const line = (file: string): Line => ({
  file,
  event: "PreToolUse",
  command: "bash g.sh",
  harnesses: ["reads-it"],
});

describe("hand-written-hook", () => {
  it("names the config file and quotes the line", () => {
    const [found] = findingsOf(
      handWrittenHook,
      ruleInput({ handWrittenHooks: [line("hooks/hooks.json")] }),
    );
    expect(found).toMatchObject({
      kind: "finding",
      path: "hooks/hooks.json",
      harnesses: ["reads-it"],
    });
    expect(found?.message).toContain("PreToolUse hook `bash g.sh`: ");
  });

  it("is silent where testbud wrote every line", () => {
    expect(
      findingsOf(handWrittenHook, ruleInput({ handWrittenHooks: [] })),
    ).toEqual([]);
  });

  it("shows a report only the lines it fires at", () => {
    // Guards: `audit` listing a line the rule is off for.
    const handWrittenHooks = [line("a.json"), line("b.json")];
    expect(
      handWrittenHook.shown(
        ruleInput({ handWrittenHooks }),
        (path) => path === "b.json",
      ),
    ).toEqual({ handWrittenHooks: [line("b.json")] });
  });
});
