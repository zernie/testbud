/** What the agent reads after it edited an instruction file. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { GradedItem } from "./core/grade-answer.js";
import { editedText, refsNudge } from "./refs-nudge.js";
import { onceRule, placed, repoPath } from "./testing/rule-set.test-support.js";

const nudge = (...said: readonly GradedItem[]) =>
  refsNudge("AGENTS.md", [{ rule: onceRule(), said }]);
const found = placed("AGENTS.md", { line: 3, message: "is unmarked" });

describe("refsNudge", () => {
  it("says nothing where there is nothing to fix", () => {
    expect(nudge()).toEqual({ kind: "none" });
    expect(nudge({ kind: "holds", message: "fine" })).toEqual({ kind: "none" });
  });

  it("names each line, with how to mark a reference", () => {
    const read = nudge(
      { kind: "finding", sev: "warn", found },
      {
        kind: "not-checked",
        path: repoPath("AGENTS.md"),
        line: 4,
        message: "no answer",
      },
    );
    expect(read).toMatchObject({ kind: "context" });
    expect(read).toHaveProperty(
      "text",
      expect.stringMatching(
        /AGENTS\.md[^]*\n {2}- line 3: is unmarked\n {2}- line 4: no answer\n/,
      ),
    );
  });

  it("blocks where a finding fails the run", () => {
    expect(nudge({ kind: "finding", sev: "error", found })).toEqual({
      kind: "block",
      reason:
        "testbud: fix the code references in AGENTS.md:\n  ✗ line 3: is unmarked",
    });
  });
});

describe("editedText", () => {
  const root = mkdtempSync(join(tmpdir(), "testbud-refs-nudge-"));
  beforeAll(() => {
    writeFileSync(join(root, "here.ts"), "export const here = 1;\n");
  });
  afterAll(() => {
    rmSync(root, { recursive: true });
  });

  it("reads the marks and the unmarked references of the text", async () => {
    const text = "`testbud:symbol here.ts#here` and `eslint/no-console`\n";
    const file = editedText("AGENTS.md", text, root);
    expect(file).toMatchObject({ path: "AGENTS.md", text });
    expect(await file.symbols()).toMatchObject([{ kind: "resolves", line: 1 }]);
    expect(file.unmarked()).toMatchObject([{ line: 1 }]);
  });
});
