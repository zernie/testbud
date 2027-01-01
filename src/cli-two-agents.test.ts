/**
 * A repository that two harnesses read (#1438, #328, #919), through the built
 * CLI: every harness's files are checked, and the order they are declared in
 * decides nothing. The failure these hold off is the quiet one — `lint` exits 0
 * on a repository half of which it never read. Harness names and paths come from
 * the registry, never spelled (`local/no-harness-names`).
 */
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import * as Schema from "effect/Schema";

import { adapterForInstructionFile } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { committedSettings } from "./testing/layout-files.test-support.js";
import { projectHome, foldersOf } from "./core/layout-lists.js";

const SPEC_JS = resolve(import.meta.dirname, "..", "dist", "core", "spec.js");

function reader(file: "CLAUDE.md" | "AGENTS.md"): HarnessAdapter {
  const a = adapterForInstructionFile(file);
  if (a === undefined) throw new Error(`no adapter reads ${file}`);
  return a;
}
const md = reader("CLAUDE.md");
const agents = reader("AGENTS.md");
const MD_FIRST = [md, agents] as const;
const AGENTS_FIRST = [agents, md] as const;
const ORDERS = [MD_FIRST, AGENTS_FIRST].map((order) => ({
  first: order[0].name,
  order,
}));

type Files = Readonly<Record<string, string>>;

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

function repo(files: Files): string {
  const dir = makeTmpDir("two-agents");
  dirs.push(dir);
  Object.entries(files).forEach(([rel, text]) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  });
  return dir;
}

/** Where `a` loads the skill `name` from. */
const skillPath = (a: HarnessAdapter, name: string): string =>
  `${projectHome(a.layout, "skill") ?? ""}/${name}/SKILL.md`;

const skill = (a: HarnessAdapter, name: string, about: string): Files => ({
  [skillPath(a, name)]:
    `---\nname: ${name}\ndescription: ${about}\n---\n\n# ${name}\n\nDo it.\n`,
});

const instructions = (a: HarnessAdapter): Files => ({
  [a.layout.instructionFile]: `# Rules for ${a.name}\n\nBe brief.\n`,
});

const config = (
  order: readonly HarnessAdapter[],
  rest: Readonly<Record<string, unknown>> = {},
): Files => ({
  ".testbudrc.json": JSON.stringify({
    harnesses: Object.fromEntries(order.map((a) => [a.name, {}])),
    ...rest,
  }),
});

const ONE = "Use when the user wants a changelog written from merged work.";
const TWO = "Use when a database migration has to be rolled back safely.";

/** Both instruction files, and one skill only each harness loads. */
const BOTH: Files = {
  ...instructions(md),
  ...instructions(agents),
  ...skill(md, "only-md", ONE),
  ...skill(agents, "only-agents", TWO),
};

const cli = (dir: string, ...args: string[]) =>
  runCliInProcess(args, { cwd: dir });

const LintJson = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  findings: Schema.Array(
    Schema.Struct({
      rule: Schema.String,
      message: Schema.String,
      harnesses: Schema.NonEmptyArray(Schema.String),
    }),
  ),
});
const AuditJson = Schema.Struct({
  score: Schema.Struct({ overall: Schema.NullOr(Schema.Number) }),
  inventory: Schema.Struct({ skills: Schema.Number }),
});

const lintJson = async (files: Files) =>
  Schema.decodeUnknownSync(LintJson)(
    JSON.parse((await cli(repo(files), "lint", "--json")).stdout),
  ).findings;
const lintFindings = async (files: Files): Promise<readonly string[]> =>
  (await lintJson(files))
    .map((f) => `${f.rule}: ${f.message}`)
    .sort((a, b) => a.localeCompare(b));
const audit = async (files: Files, ...args: string[]) =>
  Schema.decodeUnknownSync(AuditJson)(
    JSON.parse((await cli(repo(files), "audit", "--json", ...args)).stdout),
  );

describe("lint checks every declared harness", () => {
  it.each(ORDERS)("$first first: both skills are named", async ({ order }) => {
    const r = await cli(repo({ ...BOTH, ...config(order) }), "lint");
    // Guards: a skill the second harness loads is never looked at.
    expect(r.stdout).toContain(skillPath(md, "only-md"));
    expect(r.stdout).toContain(skillPath(agents, "only-agents"));
  });

  it.each(ORDERS)(
    "$first first: an error in either harness's skill fails the run",
    async ({ order }) => {
      for (const a of [md, agents]) {
        const bad = skill(a, "bad", ONE);
        const files = { ...instructions(md), ...instructions(agents), ...bad };
        // What lint says when `a` is the only harness, raised to an error.
        const alone = await lintJson({ ...files, ...config([a]) });
        const mine = alone.filter((f) => f.message.includes("add e.g."));
        expect(mine, a.name).not.toEqual([]);
        const rules = Object.fromEntries(mine.map((f) => [f.rule, "error"]));
        const dir = repo({ ...files, ...config(order, { rules }) });
        const r = await cli(dir, "lint");
        // Guards: CI is green because the broken file belongs to the other harness.
        expect(r.exitCode, a.name).not.toBe(0);
        expect(r.stdout, a.name).toContain(skillPath(a, "bad"));
      }
    },
  );

  it("the declaration order changes no finding", async () => {
    expect(await lintFindings({ ...BOTH, ...config(MD_FIRST) })).toEqual(
      await lintFindings({ ...BOTH, ...config(AGENTS_FIRST) }),
    );
  });
});

describe("audit reads every harness, and the order decides nothing", () => {
  it("the declaration order changes neither the grade nor the counts (#328)", async () => {
    const first = await audit({ ...BOTH, ...config(MD_FIRST) });
    expect(first.inventory.skills).toBe(2);
    expect(await audit({ ...BOTH, ...config(AGENTS_FIRST) })).toEqual(first);
  });
});

describe("nothing declared, files of two harnesses (#1438)", () => {
  it.each([
    ["skills only the first loads", skill(md, "only-md", ONE), 1],
    ["skills only the second loads", skill(agents, "only-agents", TWO), 1],
    ["skills of both", BOTH, 2],
  ])("%s", async (_name, files, skills) => {
    const found = {
      ...instructions(md),
      ...instructions(agents),
      [committedSettings(agents.layout).path]: 'model = "m"\n',
      ...files,
    };
    // Guards: the harness that reads nothing is preferred, and 0 skills are graded.
    expect((await audit(found)).inventory.skills).toBe(skills);
  });

  it("lint stops and names both; the printed list reads both (#919)", async () => {
    const files = {
      ...BOTH,
      [committedSettings(agents.layout).path]: 'model = "m"\n',
    };
    const r = await cli(repo(files), "lint");
    // Guards: a run that read only the harness it guessed.
    expect(r.exitCode).toBe(2);
    const paste = r.stderr.slice(
      r.stderr.indexOf("{"),
      r.stderr.lastIndexOf("}") + 1,
    );
    expect(await lintFindings({ ...files, ".testbudrc.json": paste })).toEqual(
      await lintFindings({ ...files, ...config(MD_FIRST) }),
    );
  });
});

describe("compile applies every declared harness's rules", () => {
  it.each(ORDERS)(
    "$first first: a subagent without `purity` is refused",
    async ({ order }) => {
      const dir = repo({
        ...config(order),
        "worker.md.spec.ts": `import { experimental_agent } from ${JSON.stringify(SPEC_JS)};
export default experimental_agent({ name: "worker", description: "d", tools: ["Read"] });
`,
      });
      const r = await cli(dir, "compile", "worker.md.spec.ts");
      expect(r.exitCode).toBe(1);
      expect(r.stdout + r.stderr).toContain("purity");
    },
  );
});

describe("a finding says whose it is", () => {
  it.each(ORDERS)("$first first", async ({ order }) => {
    // One skill, only the second harness's: nobody else is named.
    const [, a] = order;
    const both = { ...instructions(md), ...instructions(agents) };
    const found = await lintJson({
      ...both,
      ...skill(a, "own", ONE),
      ...config(order),
    });
    const untested = found.filter((f) => f.message.includes("add e.g."));
    expect(untested.map((f) => f.harnesses)).toEqual([[a.name]]);
  });

  it("the run says which harnesses it read", async () => {
    const dir = repo({ ...BOTH, ...config(MD_FIRST) });
    for (const verb of ["lint", "audit"]) {
      const { stdout } = await cli(dir, verb);
      const line = stdout.split("\n").find((l) => l.startsWith("Harnesses: "));
      expect(line, verb).toContain(md.name);
      expect(line, verb).toContain(agents.name);
    }
  });
});

describe("a declared root reaches lint as it reaches audit", () => {
  const rooted = (a: HarnessAdapter, root: string): Files => ({
    ".testbudrc.json": JSON.stringify({
      harnesses: { [a.name]: { roots: [root] } },
    }),
  });
  const under: Files = {
    [`.shared/${foldersOf(md.layout, "skill", "plugin")[0].dir}/far/SKILL.md`]: `---\nname: far\ndescription: ${ONE}\n---\n# far\n`,
  };

  it("a skill under the root is checked", async () => {
    const files = { ...instructions(md), ...under, ...rooted(md, ".shared") };
    // Guards: `lint` saying nothing about a skill `audit` grades.
    expect((await cli(repo(files), "lint")).stdout).toContain(".shared/");
  });

  it("a package with its own config is checked the same from its parent", async () => {
    const at = "packages/app";
    const inside = { ...instructions(md), ...under, ...rooted(md, ".shared") };
    const nested: Files = Object.fromEntries(
      Object.entries(inside).map(([p, t]) => [`${at}/${p}`, t]),
    );
    const dir = repo({
      ...instructions(md),
      ...config([md]),
      ...nested,
    });
    const untested = async (cwd: string, ...args: string[]) =>
      (await cli(cwd, "lint", ...args)).stdout
        .split("\n")
        .filter((l) => l.includes("add e.g."));
    expect(await untested(join(dir, at))).toHaveLength(1);
    // Guards: an untested skill the gate asks about in one folder only.
    expect(await untested(dir, at)).toHaveLength(1);
  });

  it.each(["lint", "audit"])("%s refuses a root nobody reads", async (verb) => {
    const files = { ...instructions(md), ...rooted(md, ".nowhere") };
    const { exitCode, stderr } = await cli(repo(files), verb);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(".nowhere");
  });
});

describe("one harness stays one harness", () => {
  it.each([
    { name: md.name, own: "only-md", other: "only-agents" },
    { name: agents.name, own: "only-agents", other: "only-md" },
  ])("--harness=$name reads that one only", async ({ name, own, other }) => {
    const dir = repo({ ...BOTH, ...config(MD_FIRST) });
    const r = await cli(dir, "lint", `--harness=${name}`);
    expect(r.stdout).toContain(own);
    // Guards: an explicit choice is widened to everything the repo holds.
    expect(r.stdout).not.toContain(other);
  });
});
