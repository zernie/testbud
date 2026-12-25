/**
 * Who says which harnesses a repository uses, through the built CLI: `lint`
 * needs the list written down, `audit` goes by the files a harness owns, and
 * neither takes a file several tools read for an answer. Harness names and
 * paths come from the registry, never spelled (`local/no-harness-names`).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { readerOf } from "./third-harness.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";
import { projectHome } from "./core/layout-lists.js";

const CONFIG = ".testbudrc.json";
const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");

/** A file only `a` has: enough to say the repository uses it. */
const ownFile = ({ layout }: HarnessAdapter): string =>
  committedSettings(layout).path;
const listOf = (...harnesses: readonly HarnessAdapter[]): string =>
  JSON.stringify({
    harnesses: Object.fromEntries(harnesses.map((a) => [a.name, {}])),
  });

let dir = "";
beforeEach(() => {
  dir = makeTmpDir("harness-list");
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
/** A skill where `a` looks for skills. */
const writeSkill = (a: HarnessAdapter, at = "."): string => {
  const rel = join(
    at,
    projectHome(a.layout, "skill") ?? "",
    "invoice",
    "SKILL.md",
  );
  write(
    rel,
    "---\nname: invoice\ndescription: Use when the user wants an invoice written.\n---\n\nDo it.\n",
  );
  return rel;
};
const cli = (...args: readonly string[]) =>
  runCliInProcess([...args], { cwd: dir });

describe("lint with no list", () => {
  it.each([{ found: [md] }, { found: [agents] }, { found: [md, agents] }])(
    "stops and prints the line that fixes it, for $found.length",
    async ({ found }) => {
      found.forEach((a) => {
        write(ownFile(a), "");
      });
      const before = await cli("lint");
      // Guards: a green CI on a repository lint only guessed about.
      expect(before.exitCode).toBe(2);
      for (const a of found)
        expect(before.stderr).toContain(`${a.name} (${ownFile(a)})`);
      const paste = before.stderr.slice(
        before.stderr.indexOf("{"),
        before.stderr.lastIndexOf("}") + 1,
      );
      expect(paste).toBe(listOf(...found));
      write(CONFIG, paste);
      // Guards: a printed fix that does not clear the refusal.
      expect((await cli("lint")).exitCode).toBe(0);
    },
  );

  it("runs for one named by the flag", async () => {
    write(ownFile(md), "");
    expect((await cli("lint", `--harness=${md.name}`)).exitCode).toBe(0);
  });

  it("--summary asks for the list and still reports", async () => {
    write("CLAUDE.md", "# Rules\n");
    writeSkill(md);
    const undeclared = await cli("lint", "--summary");
    expect(undeclared.exitCode).toBe(0);
    expect(undeclared.stdout).toContain(listOf(md));
    write(CONFIG, listOf(md));
    const declared = await cli("lint", "--summary");
    // Guards: the session-start line going quiet about findings.
    expect(declared.stdout.trim()).not.toBe("");
    expect(undeclared.stdout).toContain(declared.stdout.trim());
  });
});

describe("a repository of a tool testbud does not know", () => {
  // It reads the cross-tool files, and has a folder of its own.
  beforeEach(() => {
    write("AGENTS.md", "# Rules\n");
    write(".acme/rules.md", "# Rules\n");
    writeSkill(agents);
  });

  it.each(["lint", "audit"])("%s names no harness for it", async (verb) => {
    const r = await cli(verb);
    // Guards: graded, or told to declare, a harness it does not use.
    expect(r.exitCode).toBe(2);
    expect(r.stderr).not.toContain('"harnesses"');
    expect(r.stdout).not.toContain("Harness:");
  });

  it("init writes nothing", async () => {
    expect((await cli("init", "--yes")).exitCode).not.toBe(0);
    expect(existsSync(join(dir, CONFIG))).toBe(false);
  });
});

describe("a list that leaves out a harness with files of its own", () => {
  beforeEach(() => {
    write("CLAUDE.md", "# Rules\n");
    write(ownFile(agents), "");
    write(CONFIG, listOf(md));
  });

  it.each(["lint", "audit"])("%s says so and still passes", async (verb) => {
    const r = await cli(verb);
    // Guards: a harness added after the list was written, never checked and never mentioned.
    expect(r.stdout).toContain(`${agents.name} files (${ownFile(agents)})`);
    expect(r.exitCode).toBe(0);
  });

  it("is silent when the harness was named for this run, and when all are listed", async () => {
    const named = await cli("lint", `--harness=${md.name}`);
    expect(named.stdout).not.toContain("also has");
    write(CONFIG, listOf(md, agents));
    expect((await cli("lint")).stdout).not.toContain("also has");
  });
});

describe("a folder named on the command line", () => {
  const harnessLineOf = (out: string): string =>
    out.split("\n").find((l) => /^Harness(es)?:/.test(l)) ?? "";

  beforeEach(() => {
    write(CONFIG, listOf(md));
    write("CLAUDE.md", "# Rules\n");
  });

  it.each(["lint", "audit"])(
    "%s reads that folder's own list",
    async (verb) => {
      write(join("app", CONFIG), listOf(agents));
      writeSkill(agents, "app");
      // Guards: the folder graded as the harness of the project around it (#1034).
      expect(harnessLineOf((await cli(verb, "app")).stdout)).toContain(
        agents.name,
      );
    },
  );

  it.each(["lint", "audit"])(
    "%s uses the project's when it has none",
    async (verb) => {
      writeSkill(md, "app");
      expect(harnessLineOf((await cli(verb, "app")).stdout)).toContain(md.name);
    },
  );

  it("another repository is never read under this one's list", async () => {
    const here = dir;
    dir = join(here, "a");
    write(CONFIG, listOf(md));
    write(join("..", "b", ownFile(agents)), "");
    writeSkill(agents, join("..", "b"));
    const r = await cli("audit", join("..", "b"));
    dir = here;
    expect(harnessLineOf(r.stdout)).toContain(agents.name);
  });
});

it("init writes the list lint asks for", async () => {
  write("CLAUDE.md", "# Rules\n");
  expect((await cli("init", "--yes")).exitCode).toBe(0);
  expect(readFileSync(join(dir, CONFIG), "utf-8")).toContain(md.name);
  expect((await cli("lint")).exitCode).not.toBe(2);
});
