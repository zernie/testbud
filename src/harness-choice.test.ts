/**
 * `audit`'s one harness question and its one write (#1025), driven through the
 * injected IO: who is asked, where the answer is written, and that declining
 * or auditing another directory writes nothing (v1 R#1).
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { NOBODY, type Audience, type Person } from "./core/audience.js";
import {
  ADAPTERS,
  adapterForInstructionFile,
  resolveHarnessSelection,
  type NeedsChoice,
} from "./adapter-registry.js";
import {
  chooseHarness,
  decideHarnessPrompt,
  withHarnessDeclared,
  type HarnessChoiceIo,
  type HarnessPromptContext,
} from "./harness-choice.js";
import { selectionOf } from "./harness-selection.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";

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

/** IO that answers `answer` and records every question and write. */
function recordingIo(answer: string): HarnessChoiceIo & {
  readonly person: Person;
  readonly asked: string[];
  readonly written: [string, string][];
} {
  const asked: string[] = [];
  const written: [string, string][] = [];
  return {
    asked,
    written,
    person: {
      kind: "person",
      ask: (q) => {
        asked.push(q);
        return Promise.resolve(answer);
      },
    },
    remember: (dir, harness) => {
      written.push([dir, harness]);
    },
  };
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

const here = "/repo";
const atTerminal = (audience: Audience): HarnessPromptContext => ({
  audience,
  target: here,
  cwd: here,
});

const agentsReader = adapterForInstructionFile("AGENTS.md");

test("a person at a terminal auditing the cwd is asked once, and the answer is written to the cwd's config", async () => {
  assert.ok(agentsReader);
  const io = recordingIo(agentsReader.name);
  const choice = await chooseHarness(
    sharedOnlySelection(),
    atTerminal(io.person),
    io,
  );
  assert.equal(choice.kind, "chosen");
  assert.equal(choice.kind === "chosen" && choice.adapter, agentsReader);
  assert.equal(io.asked.length, 1);
  assert.match(io.asked[0] ?? "", /AGENTS\.md/);
  // Guards: the answer lands in the config the next run reads — the cwd's.
  assert.deepEqual(io.written, [[here, agentsReader.name]]);
});

/** The same question with a second candidate, as an empty repo gives. */
function severalCandidates(): NeedsChoice {
  const sel = selectionOf({ kind: "none" }, ADAPTERS);
  if (sel.kind !== "needs-choice") throw new Error("unreachable");
  assert.ok(sel.candidates.length > 1);
  return sel;
}

test("Enter, or a name that is no candidate, writes nothing and refuses with the fix", async () => {
  for (const [answer, sel] of [
    ["", severalCandidates()],
    ["", sharedOnlySelection()],
    ["not-a-harness", severalCandidates()],
    ["not-a-harness", sharedOnlySelection()],
  ] as const) {
    const io = recordingIo(answer);
    const choice = await chooseHarness(sel, atTerminal(io.person), io);
    // Guards: a harness nobody named, picked because it is the first or the only one testbud knows.
    assert.equal(choice.kind, "refused", answer);
    assert.match(choice.kind === "refused" ? choice.message : "", /--harness=/);
    assert.deepEqual(io.written, [], answer);
  }
});

test("auditing ANOTHER directory never asks and never writes — the fix enters it first (v1 R#1)", async () => {
  const io = recordingIo(agentsReader?.name ?? "");
  const choice = await chooseHarness(
    sharedOnlySelection(),
    { ...atTerminal(io.person), target: "/other" },
    io,
  );
  // Guards: an answer about ../other written to the cwd's config would decide this repo's harness for good.
  assert.equal(choice.kind, "refused");
  assert.match(choice.kind === "refused" ? choice.message : "", /cd \/other /);
  assert.deepEqual(io.asked, []);
  assert.deepEqual(io.written, []);
});

test("with nobody to ask, the harness question is refused", () => {
  const { person } = recordingIo("");
  assert.deepEqual(decideHarnessPrompt(atTerminal(NOBODY)), { kind: "refuse" });
  assert.deepEqual(decideHarnessPrompt(atTerminal(person)), {
    kind: "ask",
    person,
  });
});

test("withHarnessDeclared adds the one key and keeps every other", () => {
  const before = { audit: { measure: true }, exclude: ["x"] };
  assert.deepEqual(withHarnessDeclared(before, "h"), {
    ...before,
    harnesses: { h: {} },
  });
});

test("with only an unsupported tool's files, nobody is asked and nothing is written", async () => {
  const sel = unsupportedOnlySelection();
  const io = recordingIo(sel.candidates[0].name);
  const choice = await chooseHarness(sel, atTerminal(io.person), io);
  // Guards: a question whose every answer finds nothing to check.
  assert.deepEqual([io.asked, io.written], [[], []]);
  assert.equal(choice.kind, "refused");
});
