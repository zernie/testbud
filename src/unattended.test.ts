/**
 * `--no-interactive` at a real terminal: the built CLI, run on a pty that presses
 * Enter at every question. Each command is first run WITHOUT the flag and must
 * ask, so a fixture with nothing to ask about cannot pass for a fix (#1712).
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it, type TestContext } from "vitest";
import { adapterForInstructionFile } from "./adapter-registry.js";
import type { PluginLayout } from "./core/layout.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { onPath } from "./host/install-e2e.io.js";
import {
  atTerminal,
  LEAVE,
  runAsync,
  type Ran,
} from "./host/quickstart-e2e.io.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { projectFolder } from "./testing/layout-files.test-support.js";

const CLI = resolve("dist/cli.js");
const TIMEOUT = 60000;
const python = onPath("python3");
const dirs: string[] = [];
afterAll(() => {
  dirs.forEach(cleanupTmpDir);
});

const SKILL =
  "---\nname: demo\ndescription: Formats a changelog. Use when asked to format a changelog.\n---\n\nRead the changelog.\n";

/** A question, whatever it says: it ends in the answers it takes. */
const QUESTION = /\[y\/N\]|\[Y\/n\]|\(y\)|\(full\)/;

type Files = Readonly<Record<string, string>>;

/** What a command did, and what it left in the repo. */
interface RanIn extends Ran {
  /** `.testbudrc.json`, when there is one. */
  readonly config: string | undefined;
  /** What `git status` would call new: files at the root the fixture did not have. */
  readonly added: readonly string[];
}

/** One command at a terminal, in a fresh repo of `files`. */
async function atKeyboard(
  ctx: Readonly<TestContext>,
  files: Files,
  typed: {
    readonly args: readonly string[];
    readonly answers?: readonly string[];
  },
): Promise<RanIn> {
  if (python === null) ctx.skip("NOT MEASURED: no python3 to make a terminal");
  const cwd = makeTmpDir("unattended");
  dirs.push(cwd);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, rel)), { recursive: true });
    writeFileSync(join(cwd, rel), text, { mode: 0o755 });
  }
  const before = new Set(readdirSync(cwd));
  const ran = await runAsync(
    atTerminal([process.execPath, CLI, ...typed.args], typed.answers),
    {
      cwd,
      env: {
        ...process.env,
        PATH: [join(cwd, "bin"), process.env.PATH].join(delimiter),
        TERM: "xterm",
        NO_COLOR: "1",
      },
      timeoutMs: TIMEOUT,
    },
  );
  const added = readdirSync(cwd).filter((name) => !before.has(name));
  const config = added.includes(".testbudrc.json")
    ? readFileSync(join(cwd, ".testbudrc.json"), "utf-8")
    : undefined;
  return { ...ran, added, config };
}

/** Two evals that would leave a mark if they ever ran; neither starts a model. */
const EVALS: Files = Object.fromEntries(
  ["a", "b"].map((n) => [`${n}.eval.mjs`, 'console.log("EVAL RAN");\n']),
);

/** A project with an instruction file and one skill, where this harness reads them. */
const projectOf = (layout: Readonly<PluginLayout>): Files => ({
  [layout.instructionFile]: "# Demo\n",
  [join(projectFolder(layout, "skill"), "demo", "SKILL.md")]: SKILL,
});

/** The two commands that ask, and the project they run in. */
const commandsOf = (name: string, layout: Readonly<PluginLayout>) => ({
  files: projectOf(layout),
  audit: ["audit", `--harness=${name}`, "--no-open", "--no-html"],
  init: ["init", `--harness=${name}`, "--no-install"],
});

sharedSuite("at a terminal", ({ name, layout }) => {
  const { files, audit, init } = commandsOf(name, layout);

  it("audit offers the live report", { timeout: TIMEOUT }, async (ctx) => {
    const ran = await atKeyboard(ctx, files, { args: audit });
    expect(ran.out).toContain("Open the live report");
    expect(ran.status).toBe(0);
    // Guards: a person's no to the paid checks, asked again at the next audit.
    expect(JSON.parse(ran.config ?? "{}")).toMatchObject({
      audit: { measure: false },
    });
  });

  it(
    "init asks before it writes anything",
    { timeout: TIMEOUT },
    async (ctx) => {
      const ran = await atKeyboard(ctx, files, { args: init });
      const questions = ran.out.match(new RegExp(QUESTION, "g")) ?? [];
      expect(questions).not.toEqual([]);
      expect(ran.status).toBe(0);
      const answers = [...questions.slice(1).map(() => ""), LEAVE];
      const left = await atKeyboard(ctx, files, { args: init, answers });
      expect(left.out).toContain("stopped at a question");
      // Guards: leaving at the last question with half a setup written.
      expect(left.added).toEqual([]);
    },
  );

  it.for([
    { command: "audit", args: audit },
    { command: "init", args: init },
  ])(
    "$command: leaving at a question is a failure that says so",
    { timeout: TIMEOUT },
    async ({ args }, ctx) => {
      const ran = await atKeyboard(ctx, files, { args, answers: [LEAVE] });
      // Guards: Ctrl-D ending the command with exit 0 and nothing done.
      expect(ran.out).toContain("stopped at a question");
      expect(ran.status).toBe(2);
    },
  );
});

sharedSuite("unattended at a terminal", ({ name, layout }) => {
  const { files, audit, init } = commandsOf(name, layout);

  it.for([
    { command: "audit --no-interactive", args: [...audit, "--no-interactive"] },
    { command: "audit --yes", args: [...audit, "--yes"] },
    {
      command: "init --no-interactive",
      args: [...init, "--no-interactive"],
    },
    // Guards: a setup the flags have settled, asked about all the same.
    { command: "init --ci-only", args: [...init, "--ci-only"] },
  ])("$command asks nothing", { timeout: TIMEOUT }, async ({ args }, ctx) => {
    const ran = await atKeyboard(ctx, files, { args });
    // Guards: an unattended run that waits for an answer nobody will give.
    expect(ran.out).not.toMatch(QUESTION);
    expect(ran.out).toContain(
      args[0] === "init" ? "testbud setup" : "Integrity",
    );
    expect(ran.config ?? "").not.toContain("measure");
    expect(ran.status).toBe(0);
  });
});

describe("an answer about the repo", () => {
  const reader = adapterForInstructionFile("AGENTS.md")?.name ?? "";
  const shared: Files = { "AGENTS.md": "# Demo\n" };
  const args = ["audit", "--no-open", "--no-html"];

  it(
    "the harness a person names is remembered",
    { timeout: TIMEOUT },
    async (ctx) => {
      const typed = { args, answers: [reader] };
      const { config } = await atKeyboard(ctx, shared, typed);
      // Guards: the same question at every audit, its answer never written down.
      expect(JSON.parse(config ?? "{}")).toMatchObject({
        harnesses: { [reader]: {} },
      });
    },
  );

  it("a skipped question is not", { timeout: TIMEOUT }, async (ctx) => {
    const ran = await atKeyboard(ctx, shared, { args });
    expect(ran.out).toContain("Which harness is this repo for?");
    expect(ran.config).toBeUndefined();
  });
});

describe("eval over several files", () => {
  it(
    "asks at a terminal, and Enter runs none",
    { timeout: TIMEOUT },
    async (ctx) => {
      const ran = await atKeyboard(ctx, EVALS, { args: ["eval"] });
      expect(ran.out).toMatch(QUESTION);
      expect(ran.out).not.toContain("EVAL RAN");
    },
  );

  it("is refused with nobody there", { timeout: TIMEOUT }, async () => {
    const cwd = makeTmpDir("unattended-eval");
    dirs.push(cwd);
    for (const [rel, text] of Object.entries(EVALS))
      writeFileSync(join(cwd, rel), text);
    const ran = await runAsync([process.execPath, CLI, "eval"], {
      cwd,
      env: process.env,
      timeoutMs: TIMEOUT,
    });
    // Guards: every paid eval in the tree started by a CI job nobody watches.
    expect(ran.out).not.toContain("EVAL RAN");
    expect(ran.status).toBe(2);
  });
});

sharedSuite("a package manager that asks", ({ name, layout }) => {
  /** A project whose package manager asks a question of its own. */
  const asking: Files = {
    ...projectOf(layout),
    "package.json": '{"name":"demo","devDependencies":{"testbud":"*"}}\n',
    "yarn.lock": "",
    "bin/yarn":
      '#!/bin/sh\nif [ -t 0 ]; then printf "Proceed? [y/N] "; read -r x; fi\n',
  };
  it.for([
    { by: "init", args: ["init", `--harness=${name}`], asked: true },
    {
      by: "init --no-interactive",
      args: ["init", `--harness=${name}`, "--no-interactive"],
      asked: false,
    },
  ])(
    "$by: the package manager may ask: $asked",
    { timeout: TIMEOUT },
    async ({ args, asked }, ctx) => {
      const ran = await atKeyboard(ctx, asking, { args });
      expect(ran.out).toContain("Installing testbud: yarn");
      // Guards: a program `init` starts waiting for an answer nobody will give.
      expect(ran.out.includes("Proceed?")).toBe(asked);
    },
  );
});
