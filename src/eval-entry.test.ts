/**
 * `dist/eval-entry.js` — the program `testbud eval` spawns per eval file.
 *
 * 🔴 NO `*.eval.*` FILE OF THIS REPOSITORY IS IMPORTED OR RUN HERE. The child
 * processes below are pointed at INERT STAND-INS in a temp dir whose only
 * "spend" is a marker file. Every path asserted stops before a model.
 */
import { test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { adapterForInstructionFile } from "./adapter-registry.js";
import {
  notADescriptionMessage,
  refusalText,
  trialsOverride,
} from "./eval-entry.js";
import { UNREAD_KEYS } from "./eval-migration.js";
import { ContainerRefusalError, EvalSpecRefusalError } from "./eval-refusal.js";
import { WorkspaceRefusalError } from "./core/workspace.js";

const DIST = resolve("dist");
const ENTRY = join(DIST, "eval-program.js");

function standin(name: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "testbud-entry-"));
  const f = join(dir, name);
  writeFileSync(f, body);
  return f;
}

/** The pieces of an eval a stand-in never reaches: its `skipIf` stops it first. */
const PIECES = `cases: () => [1], trials: 1, task: () => ({ prompt: "t" }), score: () => 1, report: () => ({})`;

/**
 * The harness `testbud eval` resolved for the repository, as it hands it on.
 * Any one will do: every stand-in stops before a run.
 */
const HARNESS = {
  TESTBUD_EVAL_HARNESS: adapterForInstructionFile("CLAUDE.md")?.name ?? "",
};

const runEntry = (file: string, env: NodeJS.ProcessEnv = {}) =>
  spawnSync("node", [ENTRY, file], {
    encoding: "utf8",
    env: { ...process.env, ...HARNESS, ...env },
  });

// --- pure ---------------------------------------------------------------------

test("trialsOverride: a real number wins, junk is IGNORED rather than read as zero", () => {
  assert.equal(trialsOverride("6"), 6);
  assert.equal(trialsOverride("2.7"), 2);
  assert.equal(trialsOverride(undefined), undefined);
  // The quiet half. A typo'd `--trials=` must not silently turn a measurement
  // into a no-op that then reports "no runs executed".
  assert.equal(trialsOverride(""), undefined);
  assert.equal(trialsOverride("abc"), undefined);
  assert.equal(trialsOverride("0"), undefined);
  assert.equal(trialsOverride("-3"), undefined);
});

test("the not-a-description message teaches the shape, not just the failure", () => {
  const m = notADescriptionMessage("x.eval.mjs", "no default export");
  assert.match(m, /x\.eval\.mjs/);
  assert.match(m, /export default defineEval/);
  assert.match(m, /spends real/);
  // Guards: the message teaches the shape that runs, never a refused key.
  assert.deepEqual(
    UNREAD_KEYS.filter((k) => new RegExp(`\\b${k}\\s*:`).test(m)),
    [],
  );
});

// --- the process ---------------------------------------------------------------

test("the no-spend window is CLOSED while the file is imported, and open after", () => {
  const f = standin(
    "probe.eval.mjs",
    `import { inEvalLoad } from "${DIST}/core/eval-load-phase.js";\n` +
      `import { defineEval } from "${DIST}/entries/eval.js";\n` +
      `const during = inEvalLoad();\n` +
      `export default defineEval({\n` +
      `  ${PIECES},\n` +
      `  skipIf: () => \`window-during-load=\${during} window-in-hook=\${inEvalLoad()}\`,\n` +
      `});\n`,
  );
  const r = runEntry(f);
  assert.equal(r.status, 77, "skipIf must produce the runner's loud SKIP");
  assert.match(r.stdout, /window-during-load=true/);
  assert.match(r.stdout, /window-in-hook=false/);
});

test("a HALF-migrated file — a description plus a leftover top-level runner call — refuses instead of billing", () => {
  // The planted defect. `refuseOutsideRunner` is what the four real spawn
  // doors call as their first statement (asserted in core/eval-load-phase.test.ts),
  // so calling it here is the same door without any chance of a real spawn.
  const f = standin(
    "half.eval.mjs",
    `import { refuseOutsideRunner } from "${DIST}/core/eval-load-phase.js";\n` +
      `import { defineEval } from "${DIST}/entries/eval.js";\n` +
      `import { writeFileSync } from "node:fs";\n` +
      `refuseOutsideRunner("measureTriggerRate");\n` +
      `writeFileSync(new URL("./SPENT", import.meta.url), "spent");\n` +
      // 🔴 `skipIf` is a SAFETY BELT for this test, not decoration. When this
      // test is run under a MUTATION that neuters the guard, the entry proceeds
      // past the import — and without a skip it would run the eval,
      // which spawns the real `claude` on this machine. Measured: the first
      // mutation run of this file did exactly that (44s, a real spawn) before
      // the belt was added. A test that verifies a money guard must not be able
      // to spend money when the guard is broken, because that is precisely the
      // condition it is run under.
      `export default defineEval({ ${PIECES}, skipIf: () => "belt: never reach a runner" });\n`,
  );
  const r = runEntry(f);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /refused to spawn a model/);
  assert.match(r.stderr, /defineEval/); // it teaches the fix
  assert.equal(
    existsSync(join(f, "..", "SPENT")),
    false,
    "the refusal must land BEFORE the spend",
  );
});

test("a TypeScript eval file is loaded through the same entry", () => {
  // `interpreterArgs` picks the loader from the SCRIPT's extension even though
  // the entry is JavaScript. If it picked from the entry instead, a `.eval.ts`
  // would fail to parse — a path no unit test of `interpreterArgs` can prove,
  // because the proof is whether node can actually import the file.
  const f = standin(
    "typed.eval.ts",
    `import { defineEval } from "${DIST}/entries/eval.js";\n` +
      `const why: string = "typed stand-in: no model";\n` +
      `export default defineEval({ ${PIECES}, skipIf: (): string => why });\n`,
  );
  // The stand-in imports dist by absolute path, outside any node_modules, so
  // without a `"type": "module"` beside it tsx would compile that dist file as
  // CommonJS, where `import.meta.dirname` is undefined. An installed package is
  // resolved through its own package.json and never takes that path.
  writeFileSync(join(dirname(f), "package.json"), '{ "type": "module" }\n');
  const r = spawnSync("node", ["--import", "tsx", ENTRY, f], {
    encoding: "utf8",
    env: { ...process.env, ...HARNESS, NODE_PATH: resolve("node_modules") },
    cwd: resolve("."),
  });
  assert.equal(r.status, 77, r.stdout + r.stderr);
  assert.match(r.stdout, /typed stand-in/);
});

test("a file that declares nothing is REPORTED, not passed green", () => {
  for (const [name, body, why] of [
    ["none.eval.mjs", `export default 42;\n`, /no `export default defineEval/],
    [
      "empty.eval.mjs",
      `import { defineEval } from "${DIST}/entries/eval.js";\nexport default defineEval({});\n`,
      /declares no measurement/,
    ],
    [
      "unread.eval.mjs",
      `import { defineEval } from "${DIST}/entries/eval.js";\n` +
        `export default defineEval({ measure: { task: "t", checks: [] } });\n`,
      /unread\.eval\.mjs: `defineEval\(\{ measure: … \}\)` is not read/,
    ],
  ] as const) {
    const r = runEntry(standin(name, body));
    assert.equal(r.status, 1, `${name} should fail`);
    assert.match(r.stderr, why);
  }
});

test("a malformed declaration is reported even when the file would SKIP", () => {
  // Ordering, and it matters: a file that skips on this machine (no `claude`)
  // would otherwise hide its own misconfiguration until somebody ran it on a
  // machine where the capability exists.
  const f = standin(
    "malformed.eval.mjs",
    `import { defineEval } from "${DIST}/entries/eval.js";\n` +
      `export default defineEval({ ${PIECES}, trials: 0,\n` +
      `  skipIf: () => "would have skipped",\n` +
      `});\n`,
  );
  const r = runEntry(f);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /trials/);
  assert.doesNotMatch(r.stdout, /SKIPPED/);
});

test("no argument is a usage error, not a silent success", () => {
  const r = spawnSync("node", [ENTRY], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /expects one eval file/);
});

test("an eval file that exits 2 for its own reasons is a failed file, not a usage error of the verb", () => {
  const file = standin(
    "exits-2.eval.mjs",
    `import { defineEval } from "${DIST}/entries/eval.js";\n` +
      `export default defineEval({ ${PIECES}, skipIf: () => process.exit(2) });\n`,
  );
  writeFileSync(join(dirname(file), "CLAUDE.md"), "# rules\n");
  const r = spawnSync("node", [join(DIST, "cli.js"), "eval", file], {
    encoding: "utf8",
    cwd: dirname(file),
  });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /exits-2\.eval\.mjs \(exit 2\)/);
});

test("refusalText: a refusal before any trial is its own line; any other throw is not a refusal", () => {
  assert.match(
    refusalText(new EvalSpecRefusalError("x")) ?? "",
    /^spec refused/,
  );
  assert.match(
    refusalText(
      new WorkspaceRefusalError({
        kind: "not-enough-disk",
        neededBytes: 2,
        freeBytes: 1,
      }),
    ) ?? "",
    /^workspace refused/,
  );
  // Guards: `testbud eval` prints a container's cure as a refusal (exit 1), not a stack.
  const container = new ContainerRefusalError("needs Docker. Start it.");
  assert.equal(refusalText(container), container.message);
  assert.equal(refusalText(new Error("boom")), undefined);
});
