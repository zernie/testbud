/**
 * `testbud compile` on a repository where a person wrote something, through the
 * real CLI: what is left on disk, and what the person is told (#1763, #375).
 */
import { afterEach, beforeEach, describe, test } from "vitest";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { ADAPTERS } from "./adapter-registry.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { declaring } from "./testing/harness-list.test-support.js";
import { readerOf } from "./third-harness.test-support.js";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");
const SPEC = resolve(import.meta.dirname, "..", "dist", "core", "spec.js");
const KEPT = ".testbud/replaced";

/** The two harnesses that read two different files at the root. */
const PAIR = [readerOf("CLAUDE.md"), readerOf("AGENTS.md")];

let root: string;
beforeEach(() => {
  root = makeTmpDir();
  put(".testbudrc.json", declaring(PAIR));
});
afterEach(() => {
  cleanupTmpDir(root);
});

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const read = (path: string) => readFileSync(join(root, path), "utf-8");
const kept = (): readonly string[] =>
  existsSync(join(root, KEPT))
    ? readdirSync(join(root, KEPT)).map((f) => read(`${KEPT}/${f}`))
    : [];

/** A spec for `target` whose one section says `text`. */
const spec = (target: string, text: string) => {
  put(
    `${target}.spec.ts`,
    `import { instructionFile, prose } from ${JSON.stringify(SPEC)};\n` +
      `export default instructionFile({ rules: {}, sections: { intro: prose\`${text}\` } });\n`,
  );
};

/** Runs off GitHub by default, so a warning is on stderr on every machine. */
const compile = (env: Readonly<Record<string, string>> = {}) => {
  const r = spawnSync(process.execPath, [CLI, "compile"], {
    cwd: root,
    encoding: "utf-8",
    env: { ...process.env, GITHUB_ACTIONS: "", ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

describe.each(PAIR.map((a) => [a.name, a] as const))("%s", (_, adapter) => {
  const file = adapter.layout.instructionFile;
  beforeEach(() => {
    put(".testbudrc.json", declaring([adapter]));
  });

  test("text that is not in the spec is saved, and the run says where", () => {
    spec(file, "From the spec.");
    put(file, "# Mine\n");
    const r = compile();
    // Guards: the compile goes on, and the text it replaced still exists.
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(read(file), /From the spec\./);
    assert.deepEqual(kept(), ["# Mine\n"]);
    // Guards: the person is told which file, and where the text went.
    assert.ok(r.err.includes(file) && r.err.includes(KEPT), r.err);
    // Guards: `git add -A` does not publish it.
    assert.match(read(".testbud/.gitignore"), /^\/replaced\/$/m);
  });

  test("an edit to a compiled file is saved, and a plain recompile is quiet", () => {
    spec(file, "From the spec.");
    compile();
    const again = compile();
    // Guards: testbud's own output is never called a person's.
    assert.deepEqual([again.err, kept()], ["", []]);
    const edited = `${read(file)}\nMine.\n`;
    put(file, edited);
    spec(file, "A later spec.");
    compile();
    assert.deepEqual(kept(), [edited]);
  });
});

test("the other harness's file is left alone when a person wrote it", () => {
  spec("CLAUDE.md", "From the spec.");
  put("AGENTS.md", "# Mine\n");
  const r = compile();
  // Guards: no spec names this file, so it stays byte for byte.
  assert.equal(read("AGENTS.md"), "# Mine\n");
  assert.match(r.err, /AGENTS\.md/);
  assert.equal(r.code, 0);
});

test("on GitHub the warning is an annotation", () => {
  spec("CLAUDE.md", "From the spec.");
  put("CLAUDE.md", "# Mine\n");
  // Guards: a run nobody watches still shows that text was replaced.
  assert.match(
    compile({ GITHUB_ACTIONS: "true" }).out,
    /^::warning::.*CLAUDE/m,
  );
});

test("only the root instruction file is mirrored", () => {
  spec("docs/CLAUDE.md", "For docs.");
  spec("CONTRIBUTING.md", "For people.");
  compile();
  // Guards: #375, a nested or unrelated file is not the other harness's root file.
  assert.deepEqual(
    ADAPTERS.map((a) => a.layout.instructionFile).filter((f) =>
      existsSync(join(root, f)),
    ),
    [],
  );
  spec("CLAUDE.md", "For the root.");
  compile();
  // Guards: the mirror itself still works.
  assert.equal(read("AGENTS.md"), read("CLAUDE.md"));
});
