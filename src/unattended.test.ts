/**
 * `--no-interactive` at a real terminal: the built CLI, run on a pty that presses
 * Enter at every question. `audit` is first run WITHOUT the flag and must ask, so
 * a fixture with nothing to ask about cannot pass for a fix (#1712).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { afterAll, expect, it, type TestContext } from "vitest";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { onPath } from "./host/install-e2e.io.js";
import { atTerminal, runAsync, type Ran } from "./host/quickstart-e2e.io.js";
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
const QUESTION = /\[y\/N\]|\(y\)|\(full\)/;

type Files = Readonly<Record<string, string>>;

/** One command at a terminal, in a fresh repo of `files`. */
function atKeyboard(
  ctx: Readonly<TestContext>,
  files: Files,
  args: readonly string[],
): Promise<Ran> {
  if (python === null) ctx.skip("NOT MEASURED: no python3 to make a terminal");
  const cwd = makeTmpDir("unattended");
  dirs.push(cwd);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, rel)), { recursive: true });
    writeFileSync(join(cwd, rel), text);
  }
  return runAsync(atTerminal([process.execPath, CLI, ...args]), {
    cwd,
    env: { ...process.env, TERM: "xterm", NO_COLOR: "1" },
    timeoutMs: TIMEOUT,
  });
}

sharedSuite("at a terminal", ({ name, layout }) => {
  const files: Files = {
    [layout.instructionFile]: "# Demo\n",
    [join(projectFolder(layout, "skill"), "demo", "SKILL.md")]: SKILL,
  };
  const harness = `--harness=${name}`;
  const audit = ["audit", harness, "--no-open", "--no-html"];

  it("audit offers the live report", { timeout: TIMEOUT }, async (ctx) => {
    const ran = await atKeyboard(ctx, files, audit);
    expect(ran.out).toContain("Open the live report");
    expect(ran.status).toBe(0);
  });

  it.for([
    { command: "audit --no-interactive", args: [...audit, "--no-interactive"] },
    { command: "audit --yes", args: [...audit, "--yes"] },
    {
      command: "init --no-interactive",
      args: ["init", harness, "--dry-run", "--no-interactive"],
    },
  ])("$command asks nothing", { timeout: TIMEOUT }, async ({ args }, ctx) => {
    const ran = await atKeyboard(ctx, files, args);
    // Guards: an unattended run that waits for an answer nobody will give.
    expect(ran.out).not.toMatch(QUESTION);
    expect(ran.status).toBe(0);
  });
});
