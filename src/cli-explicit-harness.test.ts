/**
 * Explicit harness selection through the CLI (#1025): a repository whose files
 * do not say which harness it targets is REFUSED with the fix, never graded or
 * written under a guess. Each case is a repro from the plan's reviews, run
 * through the built CLI in a scratch repo. Harness names and paths are derived
 * from the registry, never spelled (`local/no-harness-names`).
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

import {
  ADAPTERS,
  adapterForInstructionFile,
  harnessOfUnnamedHookLine,
} from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { runCliInProcess } from "./host/cli-in-process.io.js";
import {
  committedSettings,
  projectFolder,
} from "./testing/layout-files.test-support.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const SPEC_JS = resolve(REPO_ROOT, "dist", "core", "spec.js");

function reader(file: "CLAUDE.md" | "AGENTS.md"): HarnessAdapter {
  const a = adapterForInstructionFile(file);
  if (a === undefined) throw new Error(`no adapter reads ${file}`);
  return a;
}
const md = reader("CLAUDE.md");
const agents = reader("AGENTS.md");

/** An instruction-file spec that compiles anywhere: it imports the built API by path. */
const SPEC = `import { instructionFile, guidance } from ${JSON.stringify(SPEC_JS)};
export default instructionFile({ rules: { a: guidance("Be brief.") } });
`;

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

/** A scratch repo holding these files. */
function repo(files: Readonly<Record<string, string>> = {}): string {
  const dir = makeTmpDir("explicit-harness");
  dirs.push(dir);
  Object.entries(files).forEach(([rel, text]) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  });
  return dir;
}

const agentsOnly = (): string => repo({ "AGENTS.md": "# Agents\n" });

const cli = (dir: string, ...args: string[]) =>
  runCliInProcess(args, { cwd: dir });

/** Every path under `root` and its bytes: "nothing was written" made checkable. */
function tree(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf-8" })
    .sort((a, b) => a.localeCompare(b))
    .map((rel) =>
      lstatSync(join(root, rel)).isDirectory()
        ? `${rel}/`
        : `${rel} ${readFileSync(join(root, rel), "utf-8")}`,
    );
}

const AuditMeta = z.object({
  meta: z.object({
    harnesses: z.array(z.object({ name: z.string(), basis: z.string() })),
  }),
});

describe("audit and lint refuse a repo that names no harness", () => {
  it("AGENTS.md alone: exit 2, the fix names its readers, and no report is printed", async () => {
    const dir = agentsOnly();
    for (const args of [["audit", "--json"], ["lint"]]) {
      const r = await cli(dir, ...args);
      // Guards: v1 R#1 — an AGENTS.md-only repo graded as one harness, then written into its config.
      expect(r.exitCode, args.join(" ")).toBe(2);
      expect(r.stderr).toContain("AGENTS.md");
      expect(r.stderr).toContain(`--harness=${agents.name}`);
      expect(r.stdout.trim()).toBe("");
    }
  });

  it("an empty repo: exit 2, and the fix lists every registered harness", async () => {
    const dir = repo();
    for (const args of [["audit", "--json"], ["lint"]]) {
      const r = await cli(dir, ...args);
      expect(r.exitCode, args.join(" ")).toBe(2);
      for (const a of ADAPTERS)
        expect(r.stderr).toContain(`--harness=${a.name}`);
    }
  });

  it("a config WITHOUT a harnesses key decides nothing (v1 R#7)", async () => {
    const dir = repo({
      "AGENTS.md": "# Agents\n",
      ".testbudrc.json": JSON.stringify({ rules: {} }),
    });
    expect((await cli(dir, "lint")).exitCode).toBe(2);
  });

  it("`lint --summary` prints the fix on stdout and exits 0 (a summary never fails a run)", async () => {
    const r = await cli(agentsOnly(), "lint", "--summary");
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain(`--harness=${agents.name}`);
  });

  it("auditing ANOTHER directory names that directory, and writes nothing anywhere (v1 R#1)", async () => {
    const here = repo();
    const there = agentsOnly();
    const before = [tree(here), tree(there)];
    const r = await cli(here, "audit", there, "--json");
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain(`cd ${there} `);
    expect([tree(here), tree(there)]).toEqual(before);
  });
});

describe("a named harness runs, and says what named it", () => {
  it.each(ADAPTERS.map((a) => [a.name, a] as const))(
    "%s: --harness= and a harnesses config each run the audit, with the basis in --json",
    async (_name, adapter) => {
      const flagged = await cli(
        agentsOnly(),
        "audit",
        "--json",
        `--harness=${adapter.name}`,
      );
      const byFlag = AuditMeta.parse(JSON.parse(flagged.stdout));
      expect(byFlag.meta).toEqual({
        harnesses: [{ name: adapter.name, basis: "--harness=" }],
      });

      const declared = repo({
        "AGENTS.md": "# Agents\n",
        [adapter.layout.instructionFile]: "# Instructions\n",
        ".testbudrc.json": JSON.stringify({
          harnesses: { [adapter.name]: {} },
        }),
      });
      const byConfig = await cli(declared, "audit", "--json");
      expect(byConfig.exitCode, byConfig.stderr).toBe(0);
      expect(AuditMeta.parse(JSON.parse(byConfig.stdout)).meta).toEqual({
        harnesses: [{ name: adapter.name, basis: ".testbudrc.json" }],
      });
    },
  );

  it("own files decide: the terminal line names the file that chose the harness", async () => {
    const dir = repo({
      [committedSettings(md.layout).path]: "{}\n",
      "AGENTS.md": "# A\n",
    });
    const r = await cli(dir, "audit");
    expect(r.stdout).toContain(
      `Harness: ${md.name} (from ${committedSettings(md.layout).path})`,
    );
  });
});

describe("linked surfaces (supported by the loader) as evidence", () => {
  it("a linked skill folder is own evidence: the loader reads it, so selection counts it", async () => {
    const own = projectFolder(md.layout, "skill");
    const dir = repo({
      "shared-skill/SKILL.md":
        "---\nname: s\ndescription: A skill.\n---\nBody.\n",
    });
    mkdirSync(join(dir, own), { recursive: true });
    symlinkSync(join(dir, "shared-skill"), join(dir, own, "s"), "dir");
    const r = await cli(dir, "audit");
    // Guards: a symlinked surface is a supported layout, never a refusal.
    expect(r.stderr).not.toContain("✗");
    expect(r.stdout).toContain(`Harness: ${md.name} (from ${own}/s)`);
  });

  it("a dangling link is not evidence", async () => {
    const own = projectFolder(md.layout, "skill");
    const dir = repo();
    mkdirSync(join(dir, own), { recursive: true });
    symlinkSync(join(dir, "missing"), join(dir, own, "s"), "dir");
    const r = await cli(dir, "audit");
    // Guards: a link to nothing must not pick a harness.
    expect(r.exitCode).toBe(2);
  });
});

describe("verbs that never refuse", () => {
  it("compile twice on AGENTS.md.spec.ts passes both times (the output must not make the next run refuse)", async () => {
    const dir = repo({ "AGENTS.md.spec.ts": SPEC });
    const first = await cli(dir, "compile");
    expect(first.exitCode, first.stdout + first.stderr).toBe(0);
    const second = await cli(dir, "compile");
    // Guards: v2 R#6 — the AGENTS.md the first compile wrote is shared, so the second must not need a choice.
    expect(second.exitCode, second.stdout + second.stderr).toBe(0);
  });

  it("generate types on an AGENTS.md-only repo exits 0", async () => {
    expect((await cli(agentsOnly(), "generate", "types")).exitCode).toBe(0);
  });

  it("a hook line that names no harness is answered, not refused", () => {
    const dir = agentsOnly();
    // Guards: a hook that refused would lock a session; so a line that names no harness still gets one.
    expect(harnessOfUnnamedHookLine(dir)).toBe(agents);
  });
});

describe("writers refuse rather than guess", () => {
  it("compile with an opted-in harness.gen.ts and no harness refuses, leaving the file as it was (v2 R#6)", async () => {
    // A spec, so compile reaches the refresh: with none it stops before it.
    const dir = repo({
      "AGENTS.md.spec.ts": SPEC,
      "harness.gen.ts": "// stale\n",
    });
    const r = await cli(dir, "compile");
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain("--harness=");
    expect(readFileSync(join(dir, "harness.gen.ts"), "utf-8")).toBe(
      "// stale\n",
    );
  });

  it("compiling a hook in an AGENTS.md-only repo refuses and writes no harness config", async () => {
    const dir = repo({
      "AGENTS.md": "# A\n",
      "package.json": '{ "name": "t", "private": true }\n',
      ".testbud/hooks/allow.hook.mjs":
        'import { experimental_defineHook, allow } from "testbud/hook";\n' +
        'export default experimental_defineHook({ on: "PreToolUse", decide: () => allow() });\n',
    });
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(REPO_ROOT, join(dir, "node_modules", "testbud"), "dir");
    const r = await cli(dir, "compile");
    // compile's error exit: the hook step failed, the run reports it.
    expect(r.exitCode, r.stdout + r.stderr).toBe(1);
    expect(r.stderr).toContain(`--harness=${agents.name}`);
    for (const a of ADAPTERS) {
      // Guards: v1 P0 — hook rows written into a harness's settings the repo never chose.
      expect(
        existsSync(join(dir, committedSettings(a.layout).path)),
        a.name,
      ).toBe(false);
    }
  });
});

describe("init picks from own files, and refuses without them", () => {
  const harnessesOf = (dir: string): string[] =>
    Object.keys(
      z
        .object({ harnesses: z.record(z.string(), z.unknown()) })
        .parse(JSON.parse(readFileSync(join(dir, ".testbudrc.json"), "utf-8")))
        .harnesses,
    );

  it("a marketplace beside AGENTS.md is the marketplace's harness alone (v1 P0)", async () => {
    const market = md.layout.marketplaces?.[0];
    if (market === undefined) throw new Error("no marketplace path");
    const dir = repo({
      "AGENTS.md": "# A\n",
      [market]: JSON.stringify({ name: "m", plugins: [] }),
    });
    const r = await cli(dir, "init", "--no-plugin", "--no-gha", "--yes");
    expect(r.exitCode, r.stdout + r.stderr).toBe(0);
    expect(harnessesOf(dir)).toEqual([md.name]);
    expect(existsSync(join(dir, committedSettings(agents.layout).path))).toBe(
      false,
    );
  });

  it("a skill under a harness's own directory is that harness", async () => {
    const dir = repo({
      [`${projectFolder(md.layout, "skill")}/s/SKILL.md`]:
        "---\nname: s\ndescription: A skill.\n---\nBody.\n",
    });
    const r = await cli(dir, "init", "--no-plugin", "--no-gha");
    expect(r.exitCode, r.stdout + r.stderr).toBe(0);
    expect(harnessesOf(dir)).toEqual([md.name]);
  });

  it("AGENTS.md alone with --yes refuses and writes nothing: --yes never picks a harness", async () => {
    const dir = agentsOnly();
    const before = tree(dir);
    const r = await cli(dir, "init", "--no-plugin", "--no-gha", "--yes");
    expect(r.exitCode).toBe(2);
    expect(r.stderr + r.stdout).toContain(`--harness=${agents.name}`);
    expect(tree(dir)).toEqual(before);
  });
});
