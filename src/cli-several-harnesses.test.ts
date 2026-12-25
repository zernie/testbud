/**
 * The commands that write, run a model or answer an edit, in a repository that
 * several harnesses read (#1438), through the built CLI: a command that can
 * serve one harness refuses instead of taking the first, and one that only
 * reads takes them all and never fails. Harness names and paths come from the
 * registry, never spelled (`local/no-harness-names`).
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { readerOf } from "./third-harness.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";
import { projectHome } from "./core/layout-lists.js";

const DIST = resolve(import.meta.dirname, "..", "dist");
const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");
const BOTH = [md, agents];

type Files = Readonly<Record<string, string>>;

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

function repo(files: Files): string {
  const dir = makeTmpDir("several-harnesses");
  dirs.push(dir);
  Object.entries(files).forEach(([rel, text]) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  });
  return dir;
}

/** Files of both harnesses, and no declaration. */
const FOUND: Files = {
  "CLAUDE.md": "# Rules\n",
  [committedSettings(agents.layout).path]: 'model = "m"\n',
};
const declared = (...order: readonly HarnessAdapter[]): Files => ({
  ".testbudrc.json": JSON.stringify({
    harnesses: Object.fromEntries(order.map((a) => [a.name, {}])),
  }),
});
const SPEC = `import { instructionFile, guidance } from ${JSON.stringify(join(DIST, "core", "spec.js"))};
export default instructionFile({ rules: { a: guidance("Be brief.") } });
`;
const skillPath = (a: HarnessAdapter): string =>
  `${projectHome(a.layout, "skill") ?? ""}/demo/SKILL.md`;
const SKILL = "---\nname: demo\ndescription: demo skill\n---\n\nBody.\n";

async function cli(dir: string, ...args: readonly string[]) {
  const r = await runCliInProcess(args, { cwd: dir });
  return { code: r.exitCode, out: r.stdout + r.stderr };
}

describe("compile", () => {
  it.each([
    { file: "CLAUDE.md", order: [agents, md] },
    { file: "AGENTS.md", order: [md, agents] },
  ])(
    "$file's own harness compiles it, whichever is declared first",
    async ({ file, order }) => {
      const dir = repo({ ...declared(...order), [`${file}.spec.ts`]: SPEC });
      const { code, out } = await cli(dir, "compile");
      // Guards: a false spec-name-mismatch from the harness declared first.
      expect(code, out).toBe(0);
      expect(existsSync(join(dir, file))).toBe(true);
    },
  );

  it("files of both and none declared: refused, both named, nothing written", async () => {
    const dir = repo({ ...FOUND, "AGENTS.md.spec.ts": SPEC });
    const { code, out } = await cli(dir, "compile");
    expect(code).not.toBe(0);
    for (const a of BOTH) expect(out).toContain(`--harness=${a.name}`);
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);
  });
});

/** An eval that skips; `rest` may say which harnesses it runs on. */
const evalFile = (rest = ""): string =>
  `import { defineEval } from ${JSON.stringify(join(DIST, "entries", "eval.js"))};
import { ${agents.name} as harness } from ${JSON.stringify(join(DIST, "entries", "harness", `${agents.name}.js`))};
export default defineEval({
  cases: () => [1], trials: 1, task: () => ({ prompt: "t" }),
  score: () => 1, report: () => ({}), skipIf: () => "no model here", ${rest}
});
`;

describe("eval", () => {
  it.each([
    { from: "declared", files: declared(agents, md) },
    { from: "found", files: FOUND },
  ])("two harnesses $from: refused, both named", async ({ files }) => {
    const dir = repo({ ...files, "x.eval.mjs": evalFile() });
    const { code, out } = await cli(dir, "eval", "x.eval.mjs");
    expect(code).not.toBe(0);
    // Guards: a model run paid for on a harness nobody chose.
    for (const a of BOTH) expect(out).toContain(`--harness=${a.name}`);
  });

  it.each(BOTH.map((a) => ({ name: a.name })))(
    "--harness=$name runs it",
    async ({ name }) => {
      const dir = repo({ ...FOUND, "x.eval.mjs": evalFile() });
      const { out } = await cli(dir, "eval", "x.eval.mjs", `--harness=${name}`);
      expect(out).toContain("no model here");
    },
  );

  it("an eval that names its targets runs with no flag", async () => {
    const targets = "targets: { it: { harness: harness() } }";
    const dir = repo({ ...FOUND, "x.eval.mjs": evalFile(targets) });
    const { out } = await cli(dir, "eval", "x.eval.mjs");
    expect(out).toContain("no model here");
  });
});

/** What the reminder after an edit of `path` prints, and whether it failed. */
function afterEdit(dir: string, path: string) {
  const r = spawnSync(
    "node",
    [join(DIST, "cli.js"), "hook-runtime", "eval-lock-nudge"],
    {
      cwd: dir,
      encoding: "utf-8",
      input: JSON.stringify({ tool_input: { file_path: path } }),
      timeout: 60000,
    },
  );
  return { code: r.status, out: r.stdout };
}

describe("the reminder after an edit", () => {
  it.each(
    BOTH.flatMap((a) =>
      [
        { config: "both declared", files: declared(md, agents) },
        { config: "none declared", files: FOUND },
        {
          config: "an unknown harness declared",
          files: { ".testbudrc.json": '{"harnesses":{"nobody":{}}}' },
        },
      ].map((c) => ({ name: a.name, a, ...c })),
    ),
  )("$name's skill, $config: untested", ({ a, files }) => {
    const dir = repo({ ...files, [skillPath(a)]: SKILL });
    const { code, out } = afterEdit(dir, skillPath(a));
    expect(code).toBe(0);
    // Guards: a skill of the second harness is edited and nothing is said.
    expect(out).toContain("no test or eval covers it");
  });
});

/** The skill files a run of `demo` was recorded for. */
async function recordedSkills(dir: string): Promise<readonly string[]> {
  const probe = `import { recordCheck, recordSurfaceProbe } from ${JSON.stringify(join(DIST, "check-count.js"))};\nrecordSurfaceProbe("fired", "demo");\nrecordCheck();\n`;
  writeFileSync(join(dir, "t.harness.mjs"), probe);
  await cli(dir, "test", "t.harness.mjs");
  const file = join(dir, ".testbud", "coverage.json");
  const text = existsSync(file) ? readFileSync(file, "utf-8") : "";
  return BOTH.map(skillPath).filter((p) => text.includes(p));
}

describe("the record of a test run", () => {
  it("a skill copied or linked for a second harness is recorded for both files", async () => {
    const copied = repo({
      ...declared(md, agents),
      [skillPath(md)]: SKILL,
      [skillPath(agents)]: SKILL,
    });
    // Guards: a mirrored skill is called ambiguous, and its run credits nothing.
    expect(await recordedSkills(copied)).toEqual(BOTH.map(skillPath));

    const linked = repo({ ...declared(md, agents), [skillPath(md)]: SKILL });
    const link = join(linked, projectHome(agents.layout, "skill") ?? "");
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(linked, projectHome(md.layout, "skill") ?? ""), link);
    expect(await recordedSkills(linked)).toEqual(BOTH.map(skillPath));
  });

  it("two copies whose scripts differ stay ambiguous", async () => {
    const dir = repo({
      ...declared(md, agents),
      [skillPath(md)]: SKILL,
      [skillPath(agents)]: SKILL,
      [join(dirname(skillPath(md)), "run.sh")]: "echo one\n",
      [join(dirname(skillPath(agents)), "run.sh")]: "exit 1\n",
    });
    // Guards: a run of one copy recorded as a run of the broken other one.
    expect(await recordedSkills(dir)).toEqual([]);
  });

  it("two skills of one name stay ambiguous", async () => {
    const dir = repo({
      ...declared(md, agents),
      [skillPath(md)]: SKILL,
      [skillPath(agents)]: `${SKILL}\nAnother one.\n`,
    });
    expect(await recordedSkills(dir)).toEqual([]);
  });
});
