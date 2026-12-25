/**
 * What `audit` and `lint` say they did not check, through the built CLI on a
 * real disk: the files of a tool testbud does not support yet are counted and
 * named as skipped, are never a finding, and never move the grade. The tools'
 * names and paths come from the one list (`./unsupported-tools.ts`).
 */
/* eslint-disable local/no-harness-names -- the tool, by the name a user knows it under: no adapter for it is registered. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import { RULES } from "./rules/index.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { UNSUPPORTED_TOOLS } from "./unsupported-tools.js";
import { projectHome, foldersOf } from "./core/layout-lists.js";

const COPILOT = "GitHub Copilot";
const COPILOT_FILE = ".github/copilot-instructions.md";
const UNREAD =
  RULES.find((r) => r.detector === "unclaimedSurfaceFindings")?.id ?? "";

let dir = "";
beforeEach(() => {
  dir = makeTmpDir("skipped");
});
afterEach(() => {
  cleanupTmpDir(dir);
});

const write = (rel: string, text: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
};
const skill = (home: string, name: string, extra = ""): void => {
  write(
    `${home}/${name}/SKILL.md`,
    `---\nname: ${name}\ndescription: Use when the user asks for the ${name} step of a release.\n${extra}---\n\n# ${name}\n\nDo it.\n`,
  );
};
/** Every kind of file the tool reads, five in all. */
const copilot = (): void => {
  write(COPILOT_FILE, "# For the other tool\n\nBe kind.\n");
  write(".github/instructions/ts.instructions.md", "Use strict mode.\n");
  write(".github/agents/triage.md", "---\ndescription: Sort.\n---\n\nSort.\n");
  skill(".github/skills", "cut");
  skill(".github/skills", "tag");
};
const homeOf = ({ name, layout }: HarnessAdapter): string => {
  const home = projectHome(layout, "skill");
  if (home === null) throw new Error(`${name} reads no skills folder`);
  return home;
};
const declare = (
  { name }: HarnessAdapter,
  declaration: Readonly<Record<string, unknown>> = {},
): void => {
  write(
    ".testbudrc.json",
    JSON.stringify({ harnesses: { [name]: declaration } }),
  );
};
const run = (args: readonly string[]) => runCliInProcess(args, { cwd: dir });

const Coverage = Schema.Struct({
  checked: Schema.Number,
  skipped: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      reason: Schema.String,
      tool: Schema.optional(Schema.String),
    }),
  ),
});
const WithCoverage = Schema.Struct({ coverage: Coverage });
const AuditJson = Schema.Struct({
  coverage: Coverage,
  score: Schema.Struct({ overall: Schema.NullOr(Schema.Number) }),
});
const LintJson = Schema.Struct({
  findings: Schema.Array(Schema.Struct({ rule: Schema.String })),
});
const parsed = async (args: readonly string[]): Promise<unknown> =>
  JSON.parse((await run([...args, "--json"])).stdout);
const audited = async () =>
  Schema.decodeUnknownSync(AuditJson)(await parsed(["audit"]));
const coverageIn = async (args: readonly string[]) =>
  Schema.decodeUnknownSync(WithCoverage)(await parsed(args)).coverage;

describe("an unsupported tool's file beside a plain skills folder", () => {
  it("still says how to choose a harness, since one would load the skill", async () => {
    write(COPILOT_FILE, "# Rules\n");
    skill("skills", "ship");
    const { exitCode, stderr } = await run(["audit"]);
    // Guards: a repository with a skill to check told there is nothing here.
    ADAPTERS.forEach(({ name }) => {
      expect(stderr).toContain(`init --harness=${name}`);
    });
    expect(stderr).not.toContain("no other agent files");
    expect(exitCode).toBe(2);
  });
});

describe("a repository whose only agent files are an unsupported tool's", () => {
  it.each(["audit", "lint"])(
    "%s says so in one line and offers no choice that fails",
    async (verb) => {
      write(COPILOT_FILE, "# Rules\n");
      const { exitCode, stderr } = await run([verb]);
      const [line, ...more] = stderr.trim().split("\n");
      // Guards: a question whose every answer finds nothing to audit.
      expect(line).toContain(`${COPILOT} is not supported yet`);
      expect(line).toContain(COPILOT_FILE);
      expect(more).toEqual([]);
      // Guards: an exit code a script reads changing with the wording.
      expect(exitCode).toBe(2);
    },
  );

  it.each(ADAPTERS.map((a) => a.name))(
    "audit --harness=%s says why there is nothing to audit",
    async (name) => {
      write(COPILOT_FILE, "# Rules\n");
      const { exitCode, stderr } = await run(["audit", `--harness=${name}`]);
      // Guards: "nothing to audit" with the one agent file here unexplained.
      expect(stderr).toContain(`${COPILOT} is not supported yet`);
      expect(exitCode).toBe(2);
    },
  );

  it("a shared file beside them still asks which harness", async () => {
    write(COPILOT_FILE, "# Rules\n");
    write("AGENTS.md", "# Rules, too\n");
    const { stderr } = await run(["audit"]);
    // Guards: a repository a supported agent can read turned away.
    expect(stderr).toContain("cannot tell which harness");
    expect(stderr).toContain(`${COPILOT} is not supported yet`);
  });
});

/** One file in every place every listed tool keeps files. */
const everyTool = (): readonly string[] =>
  UNSUPPORTED_TOOLS.map(({ name, files, dirs }) => {
    const folders = dirs.map((d) => d.dir);
    files
      .filter((file) => !folders.includes(file))
      .forEach((file) => {
        write(file, "x\n");
      });
    dirs.forEach(({ dir: at, suffix }) => {
      if (suffix === "/SKILL.md") skill(at, `${name[0] ?? ""}-one`);
      else write(`${at}/one${suffix}`, "x\n");
    });
    return name;
  });

describe("a repository with something else where an agent has a folder", () => {
  // The top two levels of every folder a supported or listed agent reads.
  const folders = [
    ...new Set(
      [
        ...UNSUPPORTED_TOOLS.flatMap((t) => t.dirs.map((d) => d.dir)),
        ...ADAPTERS.flatMap((a) => a.layout.owns.dirs),
      ].flatMap((d) => [
        d.split("/").slice(0, 1).join("/"),
        d.split("/").slice(0, 2).join("/"),
      ]),
    ),
  ];
  const shapes = {
    "a plain file": (rel: string) => {
      write(rel, "x\n");
    },
    "a dead link": (rel: string) => {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      symlinkSync("gone", join(dir, rel));
    },
  };
  const levels = [1, 2].map((n) =>
    folders.filter((f) => f.split("/").length === n),
  );

  it.each(
    Object.entries(shapes).flatMap(([shape, make]) =>
      ["audit", "lint", "init"].map((verb) => ({ shape, make, verb })),
    ),
  )("$verb answers when it is $shape", async ({ make, verb }) => {
    for (const paths of levels) {
      cleanupTmpDir(dir);
      dir = makeTmpDir("skipped");
      paths.forEach(make);
      const { exitCode, stderr } = await run([verb]);
      // Guards: a crash on a repository testbud only had to say it cannot check.
      expect(stderr).not.toMatch(/\bE[A-Z]{4,}\b/);
      expect(exitCode).toBe(2);
    }
  });

  it("is that tool's file when the tool reads it as one", async () => {
    write(".clinerules", "Be kind.\n");
    expect((await run(["audit"])).stderr).toContain(
      "Cline is not supported yet (.clinerules)",
    );
  });
});

describe("a repository with a shared file and every unsupported tool's files", () => {
  it.each(ADAPTERS.map((a) => a.name))(
    "init --harness=%s names each tool, and no agent for the shared file",
    async (harness) => {
      const names = everyTool();
      write("AGENTS.md", "# Rules\n");
      const { stdout, stderr } = await run([
        "init",
        `--harness=${harness}`,
        "--ci-only",
        "--yes",
      ]);
      const said = stdout + stderr;
      // Guards: a list row that no file on a real disk can match.
      expect(names.filter((n) => !said.includes(n))).toEqual([]);
      // Guards: an agent named from a file many agents read.
      expect(said).not.toContain("Detected:");
    },
  );
});

/** A repository `adapter` is declared in, with its instruction file. */
const supported = (adapter: HarnessAdapter): void => {
  declare(adapter);
  write(adapter.layout.instructionFile, "# Rules\n\nBe brief.\n");
};

sharedSuite("an unsupported tool's files", (adapter) => {
  beforeEach(() => {
    supported(adapter);
  });

  it("never move the grade", async () => {
    const without = (await audited()).score.overall;
    copilot();
    // Guards: a repository charged for files another tool loads.
    expect((await audited()).score.overall).toBe(without);
  });

  it.each(["audit", "lint"])(
    "%s counts them as skipped, with the reason",
    async (verb) => {
      copilot();
      const { stdout } = await run([verb]);
      expect(stdout).toContain("skipped 5");
      expect(stdout).toContain(`5 ${COPILOT} files`);
      expect(stdout).toContain("not supported yet");
      // Guards: files the other tool does load said to load nowhere.
      expect(stdout).not.toContain("never load");
      const { checked, skipped } = await coverageIn([verb]);
      // Guards: a machine reader told less than a person.
      expect(checked).toBe(1);
      expect(skipped).toHaveLength(5);
      expect(skipped).toContainEqual({
        path: COPILOT_FILE,
        reason: "unsupported-tool",
        tool: COPILOT,
      });
    },
  );

  it("are no finding of lint, whichever tool it is", async () => {
    const names = everyTool();
    const tools = (await coverageIn(["lint"])).skipped.map((f) => f.tool);
    // Guards: a tool whose files are reported as read by nobody.
    expect(names.filter((n) => !tools.includes(n))).toEqual([]);
    const { findings } = Schema.decodeUnknownSync(LintJson)(
      await parsed(["lint"]),
    );
    // Guards: a warning that tells the user to move another tool's files.
    expect(findings.filter((f) => f.rule === UNREAD)).toEqual([]);
  });
});

sharedSuite(
  "an unsupported tool's files that were read or ruled out",
  (adapter) => {
    beforeEach(() => {
      supported(adapter);
    });

    it("are not skipped when they are the files the harness loads", async () => {
      copilot();
      ["cut", "tag"].forEach((name) => {
        skill(homeOf(adapter), name);
      });
      write(COPILOT_FILE, "# Rules\n\nBe brief.\n");
      const { skipped } = await coverageIn(["audit"]);
      // Guards: a synced copy, which was checked, reported as not checked.
      expect(skipped.map((s) => s.path)).toEqual([
        ".github/instructions/ts.instructions.md",
        ".github/agents/triage.md",
      ]);
    });

    it("are not mentioned when excluded", async () => {
      copilot();
      write(
        ".testbudrc.json",
        JSON.stringify({
          harnesses: { [adapter.name]: {} },
          exclude: [".github"],
        }),
      );
      // Guards: `exclude` not reaching the new line.
      expect((await coverageIn(["lint"])).skipped).toEqual([]);
      expect((await run(["audit"])).stdout).not.toContain(COPILOT);
    });

    it("are read under a declared root", async () => {
      declare(adapter, { roots: [".github"] });
      skill(
        `.github/${foldersOf(adapter.layout, "skill").at(-1)?.dir ?? ""}`,
        "cut",
      );
      // Guards: a folder testbud was told to check called unsupported.
      expect(await coverageIn(["audit"])).toEqual({ checked: 2, skipped: [] });
    });

    it("are not skipped when one links to the loaded instruction file", async () => {
      const { instructionFile } = adapter.layout;
      mkdirSync(join(dir, ".github"));
      symlinkSync(
        relative(".github", instructionFile),
        join(dir, COPILOT_FILE),
      );
      // Guards: one checked file also counted as skipped.
      expect((await coverageIn(["audit"])).skipped).toEqual([]);
    });
  },
);

sharedSuite("a folder's own instruction file", (adapter) => {
  it.each(["audit", "lint"])("is counted as checked by %s", async (verb) => {
    supported(adapter);
    write(`pkg/${adapter.layout.instructionFile}`, "# Rules here\n");
    // Guards: two commands that count one repository differently.
    expect((await coverageIn([verb])).checked).toBe(2);
  });
});

sharedSuite("nothing skipped", (adapter) => {
  it("lint still says how much it checked", async () => {
    supported(adapter);
    // Guards: a clean run that does not say how little it covered.
    expect((await run(["lint"])).stdout).toContain("checked 1 file, skipped 0");
  });
});

describe("frontmatter that is not valid YAML", () => {
  /** A block no reader can recover fields from. */
  const DROPPED = "---\nname: [ship\n\tx: : y\n---\n\n# Ship\n\nShip it.\n";

  it.each(ADAPTERS.map((a) => [a.name, a] as const))(
    "is named, and nothing under it claims a clean audit (%s)",
    async (_name, adapter) => {
      declare(adapter);
      const path = `${homeOf(adapter)}/ship/SKILL.md`;
      write(path, DROPPED);
      const { stdout } = await run(["audit", "--verbose"]);
      // Guards: a count of broken files with no way to find them.
      expect(stdout).toMatch(/1 file's frontmatter isn't valid YAML/);
      expect(stdout).toContain(path);
      // Guards: a tick over the finding printed right above it.
      expect(stdout).not.toContain("✓ no structural issues");
      const first = await run(["audit"]);
      expect(first.stdout).toContain(path);
      expect(first.stdout).not.toContain("✓ Nothing broken");
    },
  );
});
