/**
 * How a script of `testbud test` ends when its harness is not on the machine:
 * the decision on its own, and the built CLI over a real script, on every
 * registered harness, with a PATH that has no agent or a broken one.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";

import type { HarnessAdapter } from "../core/adapter.js";
import { SKIP_EXIT_CODE } from "../core/exit-code.js";
import { makeTmpDir } from "../core/tmp-root.js";
import { WorkspaceRefusalError } from "../core/world-refusal.js";
import { sharedSuite } from "../testing/harnesses.test-support.js";
import { skipWhenNotInstalled } from "./runner-script.io.js";

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach((dir) => {
    rmSync(dir, { recursive: true, force: true });
  });
});

/** What the script did with `e` thrown, `exitCode` set before. */
function ended(e: unknown, exitCode?: number) {
  const said: string[] = [];
  const codes: number[] = [];
  skipWhenNotInstalled(e, {
    exitCode: () => exitCode,
    print: (line) => said.push(line),
    exit: (code) => codes.push(code),
  });
  return { said, codes };
}

const missing = new WorkspaceRefusalError(
  { kind: "harness-not-installed", harness: "h", binary: "h-cli" },
  "runHarnessTest",
);

it("skips on a missing harness only, and never over a failure the script recorded", () => {
  expect(ended(missing)).toEqual({
    said: [`SKIPPED: ${missing.message}`],
    codes: [SKIP_EXIT_CODE],
  });
  // Guards (P1): a script that already failed must not turn into a skip.
  expect(ended(missing, 1).codes).toEqual([]);
  // Guards (P1): a broken install is a failure, never a skip.
  const broken = new WorkspaceRefusalError(
    { kind: "harness-version-unparsable", harness: "h", raw: "" },
    "runHarnessTest",
  );
  expect([broken, new Error("x"), "x", undefined].map((e) => ended(e))).toEqual(
    Array.from({ length: 4 }, () => ({ said: [], codes: [] })),
  );
});

const DIST = resolve(import.meta.dirname, "../../dist");

/** A test script for `adapter`, as a user writes one. */
const scriptFor = ({ name }: HarnessAdapter): string => {
  const maker = name.replace(/-(.)/g, (_, c: string) => c.toUpperCase());
  const entry = (path: string) => JSON.stringify(join(DIST, "entries", path));
  return `import { runHarnessTest } from ${entry("index.js")};
import { ${maker} } from ${entry(`harness/${name}.js`)};
await runHarnessTest(${maker}(), {
  project: { files: {} },
  prompt: "hi",
  model: [{ text: "ok" }],
  sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
});
`;
};

/** `testbud test` over that script; `agent` is the harness's binary, absent when undefined. */
function testRun(adapter: HarnessAdapter, agent?: string) {
  const dir = makeTmpDir("missing-harness");
  dirs.push(dir);
  const bin = join(dir, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  writeFileSync(join(dir, "a.harness.mjs"), scriptFor(adapter));
  if (agent !== undefined && adapter.runtime !== undefined)
    writeFileSync(join(bin, adapter.runtime.agentBinary), agent, {
      mode: 0o755,
    });
  return spawnSync(
    process.execPath,
    [join(DIST, "cli.js"), "test", "a.harness.mjs"],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: [bin, "/usr/bin", "/bin"].join(delimiter) },
    },
  );
}

sharedSuite("testbud test without the harness's binary", (adapter) => {
  it("reports the file as skipped, with the reason, and passes", () => {
    const r = testRun(adapter);
    // Guards (#976): a machine without the agent read as a failed test.
    expect(r.stdout, r.stderr).toMatch(/⊘ a\.harness\.mjs — SKIPPED/);
    expect(r.stdout).toContain("is not on PATH");
    expect(r.status).toBe(0);
  });

  it("fails the file when the binary is there and its version cannot be read", () => {
    const r = testRun(adapter, "#!/bin/sh\necho nightly build\n");
    // Guards (P1): a broken install must never pass as a skip.
    expect(r.stdout).not.toContain("⊘");
    expect(r.status).toBe(1);
  });
});
