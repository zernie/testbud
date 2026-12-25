/**
 * The tools people keep several agents' files in step with, each RUN for real
 * at its pinned version, then `audit` and `lint` through the built CLI on what
 * it wrote. A layout written by hand proves only our idea of what a tool does;
 * here a version bump shows when a tool changes it (#812).
 *
 * The tools work offline on local files. No name of theirs is in the product:
 * what they write is recognised by its content, so a tool missing from this
 * list is supported the same way.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { adapterForInstructionFile } from "./adapter-registry.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { RULES } from "./rules/index.js";
import { projectHome } from "./core/layout-lists.js";

const readerOf = (file: "CLAUDE.md" | "AGENTS.md") => {
  const a = adapterForInstructionFile(file);
  const home = a === undefined ? null : projectHome(a.layout, "skill");
  if (a === undefined || home === null) throw new Error(`nobody reads ${file}`);
  return { name: a.name, home };
};
const READERS = [readerOf("CLAUDE.md"), readerOf("AGENTS.md")] as const;
const HOMES = [READERS[0].home, READERS[1].home] as const;

const UNREAD_RULE =
  RULES.find((r) => r.detector === "unclaimedSurfaceFindings")?.id ?? "";

const SKILLS = {
  invoice: "Use when the user wants an invoice written for a finished order.",
  rollback: "Use when a database migration has to be rolled back safely.",
} as const;
const NAMES = Object.keys(SKILLS);

const Manifest = Schema.Struct({
  bin: Schema.Record(Schema.String, Schema.String),
});
const require = createRequire(import.meta.url);
/** The executable an installed tool declares in its own `package.json`. */
function binOf(tool: string, bin: string): string {
  const root = require.resolve
    .paths(tool)
    ?.map((p) => join(p, tool, "package.json"))
    .find((p) => {
      try {
        return readFileSync(p, "utf-8") !== "";
      } catch {
        return false;
      }
    });
  if (root === undefined) throw new Error(`${tool} is not installed`);
  const parsed = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    readFileSync(root, "utf-8"),
  );
  return join(dirname(root), parsed.bin[bin] ?? "");
}

let dir = "";
const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const run = (script: string, ...args: readonly string[]): void => {
  execFileSync(process.execPath, [script, ...args], {
    cwd: dir,
    stdio: "pipe",
    env: { ...process.env, DISABLE_TELEMETRY: "1", DO_NOT_TRACK: "1" },
  });
};
const writeSkills = (home: string): void => {
  Object.entries(SKILLS).forEach(([name, about]) => {
    write(
      `${home}/${name}/SKILL.md`,
      `---\nname: ${name}\ndescription: ${about}\n---\n\n# ${name}\n\nDo it.\n`,
    );
  });
};
const RULES_TEXT = "# Rules\n\nBe brief.\n";

/* eslint-disable local/no-harness-names -- each tool's own names for the agents it writes for */
const TOOLS = {
  "npx skills, linked": () => {
    addSkills();
  },
  "npx skills --copy": () => {
    addSkills("--copy");
  },
  rulesync: () => {
    writeSkills(".rulesync/skills");
    write(
      ".rulesync/rules/main.md",
      `---\nroot: true\ntargets: ["*"]\n---\n${RULES_TEXT}`,
    );
    run(
      binOf("rulesync", "rulesync"),
      ...["generate", "-t", "claudecode,codexcli", "-f", "rules,skills"],
    );
  },
  ruler: () => {
    writeSkills(".ruler/skills");
    write(".ruler/AGENTS.md", RULES_TEXT);
    run(
      binOf("@intellectronica/ruler", "ruler"),
      ...["apply", "--agents", "claude,codex", "--local-only"],
    );
  },
} as const;
/** Installed from a folder outside what either agent reads, then removed. */
function addSkills(...how: readonly string[]): void {
  write("CLAUDE.md", RULES_TEXT);
  write("AGENTS.md", RULES_TEXT);
  writeSkills("vendor/skills");
  run(
    binOf("skills", "skills"),
    ...["add", "./vendor", "-a", "claude-code", "codex"],
    ...["-s", "*", "-y", "-p", ...how],
  );
  cleanupTmpDir(join(dir, "vendor"));
}
/** The tools that copy from a folder of their own, and that folder. */
const SOURCES = [
  ["rulesync", ".rulesync/skills"],
  ["ruler", ".ruler/skills"],
] as const;
/* eslint-enable local/no-harness-names */

const AuditJson = Schema.Struct({
  inventory: Schema.Struct({
    skills: Schema.Number,
    untestedHarness: Schema.Number,
  }),
});
const audit = async () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(AuditJson))(
    (await runCliInProcess(["audit", "--json"], { cwd: dir })).stdout,
  ).inventory;
const lint = async (): Promise<string> =>
  (await runCliInProcess(["lint"], { cwd: dir })).stdout;
/** The skills `lint` asks a test for, as it prints them. */
const untested = async (): Promise<readonly string[]> =>
  (await lint())
    .split("\n")
    .filter((l) => l.includes("SKILL.md: add e.g."))
    .map((l) => l.trim().split(" ")[1] ?? l);

beforeEach(() => {
  dir = makeTmpDir("sync-tools");
  write(
    ".testbudrc.json",
    JSON.stringify({
      harnesses: Object.fromEntries(READERS.map((r) => [r.name, {}])),
    }),
  );
});
afterEach(() => {
  cleanupTmpDir(dir);
});

describe.each(Object.entries(TOOLS))("%s", (_tool, sync) => {
  it("both agents have every skill, and each is counted once", async () => {
    sync();
    // Guards: a tool that wrote nothing, which would pass everything below.
    for (const home of HOMES)
      for (const name of NAMES)
        expect(
          readFileSync(join(dir, home, name, "SKILL.md"), "utf-8"),
        ).toContain(`name: ${name}`);
    // Guards: a copy graded as a second skill.
    expect(await audit()).toEqual({
      skills: NAMES.length,
      untestedHarness: NAMES.length,
    });
    expect(await untested()).toHaveLength(NAMES.length);
  });

  it("the tool's own source folder is not called unread", async () => {
    sync();
    // Guards: advice to move the files the tool writes the others from.
    expect(await lint()).not.toContain(UNREAD_RULE);
  });

  it("one test beside the file lint names is a test of the skill", async () => {
    sync();
    const [first = ""] = await untested();
    write(
      join(dirname(first), `${NAMES[0] ?? ""}.harness.mjs`),
      "export default {};\n",
    );
    // Guards: the same skill asked for again, beside its copy.
    expect(await untested()).toHaveLength(NAMES.length - 1);
    expect((await audit()).untestedHarness).toBe(NAMES.length - 1);
  });

  it("a copy edited by hand is a skill of its own", async () => {
    sync();
    const [edited, other] = HOMES;
    const text = readFileSync(join(dir, other, "invoice/SKILL.md"), "utf-8");
    // The folder first: it may be a link to the other one.
    cleanupTmpDir(join(dir, edited, "invoice"));
    write(`${edited}/invoice/SKILL.md`, `${text}\nAnd sign it.\n`);
    // Guards: two texts the agents read differently taken for one.
    expect((await audit()).skills).toBe(NAMES.length + 1);
  });
});

it.each(SOURCES)(
  "%s: a test beside the source is a test of the skill after a sync",
  async (tool, source) => {
    TOOLS[tool]();
    write(`${source}/invoice/invoice.harness.mjs`, "export default {};\n");
    TOOLS[tool]();
    // Guards: the place the note recommends not working with a real tool.
    expect(await untested()).toHaveLength(NAMES.length - 1);
  },
);
