/**
 * One repository, several ways to share its files between harnesses, through the
 * built CLI on a real disk: links, an import, copies a sync tool wrote. How a
 * file is shared must not change what `audit` and `lint` say about it, and doing
 * what a finding asks must clear it. Each part was right alone and the joined
 * command was not, so these run the command. Harness names and paths come from
 * the registry, never spelled (`local/no-harness-names`).
 */
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { adapterForInstructionFile } from "./adapter-registry.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { projectHome } from "./core/layout-lists.js";

const readerOf = (file: "CLAUDE.md" | "AGENTS.md") => {
  const a = adapterForInstructionFile(file);
  const home = a === undefined ? null : projectHome(a.layout, "skill");
  if (a === undefined || home === null) throw new Error(`nobody reads ${file}`);
  return { name: a.name, home };
};
const linked = readerOf("CLAUDE.md");
const owner = readerOf("AGENTS.md");
/** Where the real skills are, and where the other harness looks for them. */
const REAL = owner.home;
const OTHER = linked.home;
const SKILLS = {
  invoice: "Use when the user wants an invoice written for a finished order.",
  rollback: "Use when a database migration has to be rolled back safely.",
} as const;
const NAMES = Object.keys(SKILLS);

let dir = "";
beforeEach(() => {
  dir = makeTmpDir("shared-files");
  write(
    ".testbudrc.json",
    JSON.stringify({ harnesses: { [linked.name]: {}, [owner.name]: {} } }),
  );
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
/** A relative link, as a repository commits it. */
const link = (from: string, to: string): void => {
  mkdirSync(dirname(join(dir, from)), { recursive: true });
  symlinkSync(relative(dirname(from), to), join(dir, from));
};
const writeSkills = (home: string): void => {
  Object.entries(SKILLS).forEach(([name, about]) => {
    write(
      `${home}/${name}/SKILL.md`,
      `---\nname: ${name}\ndescription: ${about}\n---\n\n# ${name}\n\nDo it.\n`,
    );
  });
};

const RULES = "# Rules\n\nBe brief.\n";
const INSTRUCTIONS = {
  "CLAUDE.md links to AGENTS.md": () => {
    write("AGENTS.md", RULES);
    link("CLAUDE.md", "AGENTS.md");
  },
  "AGENTS.md links to CLAUDE.md": () => {
    write("CLAUDE.md", RULES);
    link("AGENTS.md", "CLAUDE.md");
  },
  "CLAUDE.md imports AGENTS.md": () => {
    write("AGENTS.md", RULES);
    write("CLAUDE.md", "@AGENTS.md\n");
  },
} as const;
const SHARED_SKILLS = {
  "the skills folder is a link": () => {
    link(OTHER, REAL);
  },
  "each skill's folder is a link": () => {
    NAMES.forEach((n) => {
      link(`${OTHER}/${n}`, `${REAL}/${n}`);
    });
  },
  "each SKILL.md is a link": () => {
    NAMES.forEach((n) => {
      link(`${OTHER}/${n}/SKILL.md`, `${REAL}/${n}/SKILL.md`);
    });
  },
} as const;
const LAYOUTS = Object.entries(INSTRUCTIONS).flatMap(([how, instructions]) =>
  Object.entries(SHARED_SKILLS).map(([shared, share]) => ({
    layout: `${how}, ${shared}`,
    build: () => {
      instructions();
      writeSkills(REAL);
      share();
    },
  })),
);

const LintJson = Schema.Struct({
  findings: Schema.Array(
    Schema.Struct({
      message: Schema.String,
      harnesses: Schema.Array(Schema.String),
    }),
  ),
});
const AuditJson = Schema.Struct({
  score: Schema.Struct({ overall: Schema.NullOr(Schema.Number) }),
  inventory: Schema.Struct({
    skills: Schema.Number,
    untestedHarness: Schema.Number,
  }),
});
const json = async (verb: "audit" | "lint"): Promise<unknown> =>
  JSON.parse((await runCliInProcess([verb, "--json"], { cwd: dir })).stdout);
const audit = async () =>
  Schema.decodeUnknownSync(AuditJson)(await json("audit"));
/** The skills `lint` lists as having no test, as it prints them. */
const untested = async (): Promise<readonly string[]> =>
  (await runCliInProcess(["lint"], { cwd: dir })).stdout
    .split("\n")
    .filter((l) => l.includes("SKILL.md: add e.g."))
    .map((l) => l.trim().split(" ")[1] ?? l)
    .sort((a, b) => a.localeCompare(b));

describe.each(LAYOUTS)("$layout", ({ build }) => {
  it("audit grades each skill once", async () => {
    build();
    // Guards: a shared file counted once per harness, or not found at all.
    expect(await audit()).toEqual({
      score: { overall: 90 },
      inventory: { skills: NAMES.length, untestedHarness: NAMES.length },
    });
  });

  it("lint names each skill once, by its real file, for both harnesses", async () => {
    build();
    // Guards: the same skill printed again for the link.
    expect(await untested()).toEqual([
      `${REAL}/invoice/SKILL.md:`,
      `${REAL}/rollback/SKILL.md:`,
    ]);
    const { findings } = Schema.decodeUnknownSync(LintJson)(await json("lint"));
    const [found] = findings.filter((f) => f.message.includes("surface"));
    // Guards: only the harness that owns the real folder is told.
    expect(found?.harnesses).toEqual(
      expect.arrayContaining([linked.name, owner.name]),
    );
  });

  it("the test a finding asks for clears it", async () => {
    build();
    write(`${REAL}/invoice/invoice.harness.mjs`, "export default {};\n");
    // Guards: the suggestion followed, and the finding still there.
    expect(await untested()).toEqual([`${REAL}/rollback/SKILL.md:`]);
    expect((await audit()).inventory.untestedHarness).toBe(NAMES.length - 1);
  });
});

it("a copy edited by hand is read by itself: a test beside one is not a test of the other", async () => {
  write("AGENTS.md", RULES);
  write("CLAUDE.md", RULES);
  writeSkills(REAL);
  writeSkills(OTHER);
  appendFileSync(join(dir, OTHER, "invoice/SKILL.md"), "Sign it.\n");
  write(`${REAL}/invoice/invoice.harness.mjs`, "export default {};\n");
  // Guards: two files that can drift apart treated as one.
  expect(await untested()).toContain(`${OTHER}/invoice/SKILL.md:`);
  expect(await untested()).not.toContain(`${REAL}/invoice/SKILL.md:`);
});
