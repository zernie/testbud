/**
 * `audit`'s one harness question (#1025): who is asked, and that declining or
 * auditing another directory chooses nothing (v1 R#1). That the answer is
 * remembered is checked at a terminal, in `unattended.test.ts`.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  ADAPTERS,
  adapterForInstructionFile,
  resolveHarnessSelection,
  type NeedsChoice,
} from "./adapter-registry.js";
import { chooseHarness, withHarnessDeclared } from "./harness-choice.js";
import { selectionOf } from "./harness-selection.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { sidesOf } from "./testing/decision.test-support.js";

/** The selection an AGENTS.md-only repo gives: needs a choice. */
function sharedOnlySelection(): NeedsChoice {
  const dir = makeTmpDir();
  try {
    writeFileSync(join(dir, "AGENTS.md"), "# x\n");
    const sel = resolveHarnessSelection({ root: dir });
    assert.equal(sel.kind, "needs-choice");
    if (sel.kind !== "needs-choice") throw new Error("unreachable");
    return sel;
  } finally {
    cleanupTmpDir(dir);
  }
}

/** The selection a repo with only Copilot's file gives. */
function unsupportedOnlySelection(): NeedsChoice {
  const dir = makeTmpDir();
  try {
    mkdirSync(join(dir, ".github"));
    writeFileSync(join(dir, ".github", "copilot-instructions.md"), "# x\n");
    const sel = resolveHarnessSelection({ root: dir });
    if (sel.kind !== "needs-choice") throw new Error(`got ${sel.kind}`);
    return sel;
  } finally {
    cleanupTmpDir(dir);
  }
}

const here = { target: "/repo", cwd: "/repo" };

const agentsReader = adapterForInstructionFile("AGENTS.md");

test("a person auditing the cwd is asked once; with nobody there it is refused with the fix", async () => {
  assert.ok(agentsReader);
  const choice = await sidesOf(
    chooseHarness(sharedOnlySelection(), here),
    agentsReader.name,
  );
  assert.deepEqual(choice.attended, { kind: "chosen", adapter: agentsReader });
  assert.equal(choice.asked.length, 1);
  assert.match(choice.asked[0] ?? "", /AGENTS\.md/);
  assert.equal(choice.unattended.kind, "refused");
});

/** The same question with a second candidate, as an empty repo gives. */
function severalCandidates(): NeedsChoice {
  const sel = selectionOf({ kind: "none" }, ADAPTERS);
  if (sel.kind !== "needs-choice") throw new Error("unreachable");
  assert.ok(sel.candidates.length > 1);
  return sel;
}

test("Enter, or a name that is no candidate, refuses with the fix", async () => {
  for (const [answer, sel] of [
    ["", severalCandidates()],
    ["", sharedOnlySelection()],
    ["not-a-harness", severalCandidates()],
    ["not-a-harness", sharedOnlySelection()],
  ] as const) {
    const { attended } = await sidesOf(chooseHarness(sel, here), answer);
    // Guards: a harness nobody named, picked because it is the first or the only one testbud knows.
    assert.equal(attended.kind, "refused", answer);
    assert.match(
      attended.kind === "refused" ? attended.message : "",
      /--harness=/,
    );
  }
});

test("auditing ANOTHER directory never asks — the fix enters it first (v1 R#1)", async () => {
  const { attended, asked } = await sidesOf(
    chooseHarness(sharedOnlySelection(), { ...here, target: "/other" }),
    agentsReader?.name ?? "",
  );
  // Guards: an answer about ../other written to the cwd's config would decide this repo's harness for good.
  assert.equal(attended.kind, "refused");
  assert.match(
    attended.kind === "refused" ? attended.message : "",
    /cd \/other /,
  );
  assert.deepEqual(asked, []);
});

test("withHarnessDeclared adds the one key and keeps every other", () => {
  const before = { audit: { measure: true }, exclude: ["x"] };
  assert.deepEqual(withHarnessDeclared(before, "h"), {
    ...before,
    harnesses: { h: {} },
  });
});

test("with only an unsupported tool's files, nobody is asked", async () => {
  const sel = unsupportedOnlySelection();
  const { attended, asked } = await sidesOf(
    chooseHarness(sel, here),
    sel.candidates[0].name,
  );
  // Guards: a question whose every answer finds nothing to check.
  assert.deepEqual(asked, []);
  assert.equal(attended.kind, "refused");
});
