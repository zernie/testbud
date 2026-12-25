/**
 * `init` and `compile` say it when the harness they wrote a hook for does not
 * run it yet (`HookProtocol.writtenHooksDoNotRun`): one line per command,
 * through the built CLI, on every registered harness. A harness that runs its
 * hooks gets no line.
 */
import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const CLI = join(REPO_ROOT, "dist", "cli.js");
const GATE = `import { experimental_defineHook, deny, allow } from "testbud/hook";
export default experimental_defineHook({
  on: "PreToolUse",
  decide: (e) => (e.command.runs("git push") ? deny("no") : allow()),
});`;

/** A repository with testbud installed, holding `files`. */
function repo(files: Readonly<Record<string, string>>): string {
  const dir = makeTmpDir();
  const all = {
    "package.json": '{"name":"c","devDependencies":{"testbud":"^4"}}',
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  mkdirSync(join(dir, ".git"));
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(REPO_ROOT, join(dir, "node_modules", "testbud"));
  return dir;
}

/** What one command printed, on both streams. */
function printed(dir: string, args: readonly string[]): string {
  const env = { ...process.env, HOME: dir, CI: "1" };
  const run = spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env,
    encoding: "utf-8",
  });
  const out = run.stdout + run.stderr;
  expect(run.status, out).toBe(0);
  return out;
}

const NOTICE = "does not run the hooks testbud writes yet";
const times = (text: string, part: string): number =>
  text.split(part).length - 1;

sharedSuite("a written hook the harness does not run", (adapter) => {
  const why = adapter.hookProtocol?.writtenHooksDoNotRun;
  const expected = why === undefined ? 0 : 1;
  const flag = `--harness=${adapter.name}`;
  const check = (files: Readonly<Record<string, string>>, args: string[]) => {
    const dir = repo(files);
    try {
      const out = printed(dir, [...args, flag]);
      expect(out).toContain(
        committedSettings((adapter satisfies HarnessAdapter).layout).path,
      );
      // Guards: testbud#1040, a hook written with a plain success line though
      // nothing runs it; and the line repeated per hook, or on a harness that
      // does run its hooks.
      expect([times(out, NOTICE), times(out, why ?? NOTICE)]).toEqual([
        expected,
        expected,
      ]);
    } finally {
      cleanupTmpDir(dir);
    }
  };
  it("compile says it once for two hooks", () => {
    check(
      { ".testbud/hooks/a.hook.mjs": GATE, ".testbud/hooks/b.hook.mjs": GATE },
      ["compile"],
    );
  });
  it("init says it once", () => {
    check({}, ["init", "--no-lint", "--no-test", "--no-gha", "--no-install"]);
  });
  it("compile that writes no hook says nothing", () => {
    const dir = repo({});
    expect(printed(dir, ["compile", flag])).not.toContain(NOTICE);
    cleanupTmpDir(dir);
  });
});
