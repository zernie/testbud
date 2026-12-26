/**
 * A repository is a list of setups: the project itself, the plugins it lists
 * or switches on, and the folders with agent files of their own. Through the
 * built CLI on a real disk: whatever the mix, `audit` reports on the project
 * and names the rest. Harness names and paths come from the registry, never
 * spelled (`local/no-harness-names`).
 */
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Schema from "effect/Schema";
import { mergeAll } from "remeda";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import {
  enabling,
  MARKET,
  market,
  OWN,
  owning,
  plugin,
  rules,
  SETTINGS,
  SHARED,
  sharing,
  skills,
  type Files,
} from "./testing/setup-files.test-support.js";

const as = ({ name }: HarnessAdapter): string => `--harness=${name}`;

let dir = "";
beforeEach(() => {
  dir = realpathSync(makeTmpDir("setups"));
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const write = (files: Files): void => {
  Object.entries(files).forEach(([rel, text]) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  });
};
const Origin = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("listed"), by: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("enabled"),
    by: Schema.String,
    id: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("nested") }),
]);
const Setups = Schema.Struct({
  project: Schema.Struct({
    dir: Schema.String,
    origins: Schema.Array(Origin),
  }),
  others: Schema.Array(
    Schema.Struct({
      dir: Schema.String,
      origins: Schema.Array(Origin),
      harnesses: Schema.Array(Schema.String),
    }),
  ),
  unresolved: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      by: Schema.String,
      why: Schema.String,
    }),
  ),
});
const Audit = Schema.Struct({
  meta: Schema.Struct({
    kind: Schema.Literal("audit"),
    dir: Schema.String,
  }),
  score: Schema.Struct({
    overall: Schema.NullOr(Schema.Number),
    grade: Schema.NullOr(Schema.String),
    empty: Schema.Boolean,
  }),
  inventory: Schema.Struct({ skills: Schema.Number }),
  setups: Setups,
});
const Ranking = Schema.Struct({
  meta: Schema.Struct({ kind: Schema.Literal("leaderboard") }),
  plugins: Schema.Array(Schema.Struct({ name: Schema.String })),
  projectSetup: Schema.optionalKey(
    Schema.Struct({ dir: Schema.String, command: Schema.String }),
  ),
  setups: Setups,
});

const run = (args: readonly string[]) =>
  runCliInProcess(["audit", ".", ...args], { cwd: dir });
const audited = async (...args: readonly string[]) =>
  Schema.decodeUnknownSync(Audit)(
    JSON.parse((await run([...args, "--json"])).stdout),
  );
const ranked = async (...args: readonly string[]) =>
  Schema.decodeUnknownSync(Ranking)(
    JSON.parse((await run([...args, "--json"])).stdout),
  );
/** The first screen: what a person reads. */
const screen = (...args: readonly string[]) =>
  run([...args, "--no-html", "--no-json", "--no-interactive"]);

const listed = { kind: "listed", by: MARKET } as const;
const nested = { kind: "nested" } as const;

describe("what audit reports on", () => {
  it("the project, when no plugin is listed", async () => {
    write({
      ...rules(owning.layout.instructionFile),
      ...skills(OWN, ["cut", "tag"]),
    });
    const report = await audited();
    // Guards: a repository with one setup described as having more.
    expect(report.meta.dir).toBe(".");
    expect(report.inventory.skills).toBe(2);
    expect(report.setups).toEqual({
      project: { dir: ".", origins: [] },
      others: [],
      unresolved: [],
    });
  });

  it("the project, when it lists one plugin (next.js)", async () => {
    write({
      ...rules("CLAUDE.md"),
      ...rules("AGENTS.md"),
      ...skills(OWN, ["triage", "bench"]),
      ...market(MARKET, { helper: "./skills" }),
      ...skills("skills/skills", ["ship"]),
    });
    const report = await audited();
    // Guards: the project's own setup dropped for the one plugin it lists.
    expect(report.meta.dir).toBe(".");
    expect(report.inventory.skills).toBe(2);
    // Guards: the plugin dropped in its turn.
    expect(report.setups.others).toEqual([
      { dir: "skills", origins: [listed], harnesses: [owning.name] },
    ]);
    // Guards: a setup only the JSON names.
    expect((await screen()).stdout).toContain("skills (listed in");
  });
});

describe("a plugin the project itself loads files from", () => {
  it("is graded with the project when the config declares its folder", async () => {
    write({
      ".testbudrc.json": JSON.stringify({
        harnesses: { [owning.name]: { roots: [".ai"] } },
      }),
      ...rules("CLAUDE.md"),
      ...skills(".ai/skills", ["check"]),
    });
    const before = await audited();
    write(market(MARKET, { helper: "./.ai" }));
    const after = await audited();
    expect(before.inventory.skills).toBe(1);
    // Guards: listing a plugin takes the project's skills and grade away.
    expect(after.inventory.skills).toBe(1);
    expect(after.score.grade).toBe(before.score.grade);
  });
});

describe("what audit reports on when the project has no files of its own", () => {
  it("the plugin, when the repository is nothing else", async () => {
    write({
      "README.md": "# Plugins\n",
      ...market(MARKET, { foo: "./plugins/foo" }),
      ...plugin("plugins/foo", "foo"),
    });
    const report = await audited();
    // Guards: a repository of one plugin graded as an empty project.
    expect(report.meta.dir).toBe(join(dir, "plugins/foo"));
    expect(report.score.grade).toBe("A");
    expect(report.setups.others.map((o) => o.dir)).toEqual(["plugins/foo"]);
  });

  it("the plugin, when the project's settings hold nothing to grade", async () => {
    write({
      [SETTINGS]: "{}\n",
      ...market(MARKET, { foo: "./plugins/foo" }),
      ...plugin("plugins/foo", "foo"),
    });
    // Guards: a settings file alone taken for a setup, so nothing is graded.
    expect((await audited()).meta.dir).toBe(join(dir, "plugins/foo"));
  });
});

describe("what audit reports on when several plugins are listed", () => {
  it("every plugin ranked, and the way to the project's own report", async () => {
    write({
      ...rules("CLAUDE.md"),
      ...skills(OWN, ["cut"]),
      ...market(MARKET, { foo: "./plugins/foo", bar: "./plugins/bar" }),
      ...plugin("plugins/foo", "foo"),
      ...plugin("plugins/bar", "bar"),
    });
    const ranking = await ranked();
    expect(new Set(ranking.plugins.map((p) => p.name))).toEqual(
      new Set(["foo", "bar"]),
    );
    // Guards: the project's own setup left out of a ranking without a word.
    expect(ranking.projectSetup).toEqual({
      dir: ".",
      command: "npx testbud audit . --single",
    });
    expect((await screen()).stdout).toContain("npx testbud audit . --single");
    // Guards: the command the ranking names leading somewhere else.
    expect((await audited("--single")).meta.dir).toBe(".");
  });

  it("every plugin ranked, and nothing about a project that has no files", async () => {
    write({
      ...market(MARKET, { foo: "./plugins/foo", bar: "./plugins/bar" }),
      ...plugin("plugins/foo", "foo"),
      ...plugin("plugins/bar", "bar"),
    });
    // Guards: a reader sent to a report on nothing.
    expect((await ranked()).projectSetup).toBeUndefined();
    expect((await screen()).stdout).not.toContain("--single");
  });
});

describe("what audit reports on when only folders have agent files", () => {
  it.each([owning, sharing])(
    "the project, when only folders have agent files (go, $name)",
    async (harness) => {
      const [own = ""] = harness.layout.folderInstructionFiles ?? [];
      write({ "go.mod": "module x\n", ...rules(`src/simd/${own}`) });
      const { exitCode, stdout, stderr } = await screen(as(harness));
      // Guards: a repository with agent files called one with none.
      expect(exitCode).toBe(0);
      expect(stderr).not.toContain("nothing to audit");
      expect(stdout).toContain("src/simd");
      const report = await audited(as(harness));
      // Guards: nothing graded shown as a grade.
      expect(report.score).toEqual({
        overall: null,
        grade: null,
        empty: false,
      });
      expect(report.setups.others).toEqual([
        { dir: "src/simd", origins: [nested], harnesses: [harness.name] },
      ]);
    },
  );
});

describe("a folder beside the plugins a repository lists", () => {
  it.each([
    { names: ["foo"], report: "one plugin's report" },
    { names: ["foo", "bar"], report: "the ranking" },
  ])("is named under $report", async ({ names }) => {
    write(
      mergeAll([
        market(MARKET, Object.fromEntries(names.map((n) => [n, `./${n}`]))),
        ...names.map((n) => plugin(n, n)),
        rules("src/simd/CLAUDE.md"),
      ]),
    );
    const { stdout } = await screen();
    // Guards: a folder with agent files left out without a word.
    expect(stdout).toContain("src/simd has agent files of its own");
    // Guards: a command that looks for the folder inside the plugin's.
    expect(stdout).toContain("npx testbud audit src/simd");
  });
});

describe("plugins the settings switch on", () => {
  /** ruff: a marketplace kept in a folder another harness reads from. */
  const ruff = (): void => {
    write({
      ...rules("CLAUDE.md"),
      ...enabling("ty@shelf", ".agents"),
      ...market(`.agents/${MARKET}`, { ty: "./" }),
      ...skills(SHARED, ["check", "types"]),
    });
  };

  it("are listed, and never called unread (ruff)", async () => {
    ruff();
    const report = await audited();
    expect(report.setups.others).toEqual([
      {
        dir: ".agents",
        origins: [{ kind: "enabled", by: SETTINGS, id: "ty@shelf" }],
        harnesses: [owning.name],
      },
    ]);
    const { stdout } = await screen();
    // Guards: a plugin the project loads reported as never loaded.
    expect(stdout).not.toContain("never load");
    expect(stdout).not.toContain("none of your agents");
    // Guards: a plugin graded, or counted, as the project's own.
    expect(report.inventory.skills).toBe(0);
    // Guards: a reader told it loads, on a machine that has not trusted it.
    expect(stdout).toContain("once you trust the folder");
  });

  it("leave the other harness's reading alone (ruff)", async () => {
    ruff();
    write(rules("AGENTS.md"));
    // Guards: one harness's plugin taking away the skills another one reads.
    expect((await audited(as(sharing))).inventory.skills).toBe(2);
    expect((await audited(as(sharing))).setups.others).toEqual([]);
  });

  it("are named with the reason when they are not in the repository", async () => {
    write({
      ...rules("CLAUDE.md"),
      [SETTINGS]: JSON.stringify({
        enabledPlugins: { "a@far": true, "b@unheard": true, "off@far": false },
        extraKnownMarketplaces: {
          far: { source: { source: "github", repo: "some/where" } },
        },
      }),
    });
    // Guards: a plugin that cannot be checked here left out in silence.
    expect((await audited()).setups.unresolved).toEqual([
      { id: "a@far", by: SETTINGS, why: "remote-source" },
      { id: "b@unheard", by: SETTINGS, why: "unknown-marketplace" },
    ]);
  });
});

describe("one folder, one setup", () => {
  it("whatever names it, through a link too", async () => {
    write({
      ...rules("CLAUDE.md"),
      ...enabling("ship@shelf", "."),
      ...market(MARKET, { ship: "./linked" }),
      ...plugin("tools/ship", "ship"),
      ...rules("tools/ship/CLAUDE.md"),
    });
    symlinkSync("tools/ship", join(dir, "linked"));
    const { others } = (await audited()).setups;
    // Guards: a folder counted once per thing that names it.
    expect(others).toEqual([
      {
        dir: "linked",
        origins: [
          listed,
          { kind: "enabled", by: SETTINGS, id: "ship@shelf" },
          nested,
        ],
        harnesses: [owning.name],
      },
    ]);
  });
});

describe("a folder no known agent reads", () => {
  it.each([owning, sharing])(
    "is named as unknown, and never reads as clean ($name)",
    async (harness) => {
      write({
        ...rules(harness.layout.instructionFile),
        ...skills(".ai/skills", ["cut", "tag"]),
      });
      const { score } = await audited(as(harness));
      // Guards: skills nobody read behind a clean grade (testbud#240).
      expect(score.grade).toBeNull();
      const { stdout } = await screen(as(harness));
      // Guards: the folder left off the screen, or said twice on it.
      expect(stdout.split(".ai/skills")).toHaveLength(2);
      // Guards: testbud's own lack of a rule told as a fact about the skills.
      expect(stdout).toContain("testbud does not know");
      expect(stdout).not.toContain("never load");
    },
  );

  it("is named even where there is nothing else", async () => {
    write(skills(".ai/skills", ["cut"]));
    const { exitCode, stderr } = await screen(as(owning));
    expect(exitCode).toBe(2);
    // Guards: "nothing to audit" over a folder of skills, without naming it.
    expect(stderr).toContain(".ai/skills");
  });
});

it("a vendored tree of skills changes no count (testbud#240)", async () => {
  write({ ...rules("CLAUDE.md"), ...skills(OWN, ["cut"]) });
  const before = await audited();
  write({
    ...plugin("vendor/kit", "kit"),
    ...skills("vendor/kit/.ai/skills", ["one", "two"]),
    ...skills("node_modules/kit/skills", ["three"]),
    ...rules("node_modules/kit/CLAUDE.md"),
  });
  const after = await audited();
  // Guards: somebody else's plugin graded, or counted, as this project.
  expect(after.score).toEqual(before.score);
  expect(after.inventory).toEqual(before.inventory);
  // Guards: installed packages listed as setups of the repository.
  expect(after.setups.others.map((o) => o.dir)).toEqual(["vendor/kit"]);
});

it("a tool testbud does not support is still named (angular)", async () => {
  write({
    ...rules(sharing.layout.instructionFile),
    ...skills(".agent/skills", ["cut"]),
  });
  const { exitCode, stdout } = await screen(as(sharing));
  expect(exitCode).toBe(0);
  // Guards: a known tool's folder reworded as one nobody knows.
  expect(stdout).toContain("not supported yet");
  expect(stdout).not.toContain("testbud does not know");
});
