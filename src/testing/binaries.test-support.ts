/**
 * The one gate for a test that needs a program on PATH (testbud#984):
 * {@link testOnAgent} for a real agent (`claude`, `codex`), {@link testWithBinary}
 * for any other program.
 *
 * A hand-rolled `available() ? test : test.skip` turns a missing or broken
 * binary into a skip, so a CI job whose install step half-worked stays green
 * while the only tests that prove a real-binary claim never ran. This gate
 * reads one setting, {@link REQUIRE_BINARIES_ENV}: a binary it names that is
 * missing or broken FAILS the test with the cause. A binary it does not name
 * keeps a LOUD skip, the reason in the test's name, so a laptop without
 * `codex` still runs the rest.
 *
 * A `.test-support.ts` file, not an app module: it imports vitest, spawns a
 * process and reads `process.env`, which only tests may do (eslint.config.mjs
 * treats `*.test-support.ts` as a test file). The CI jobs that install the
 * binaries set the variable; `binaries.test-support.test.ts` holds the list
 * against the adapter registry.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { filter, map, pipe, unique } from "remeda";
import { expect, test } from "vitest";
import type { TestFunction, TestOptions } from "vitest";

import type { AgentProgram } from "./agent-programs.test-support.js";
import {
  agentAccess,
  GRANDFATHERED,
  olderFiles,
  REAL_AGENT_SUFFIX,
  STUBS_ENV,
} from "./real-agent-files.test-support.js";

/** The comma list of binaries a run requires, e.g. `claude,codex`. */
export const REQUIRE_BINARIES_ENV = "TESTBUD_REQUIRE_BINARIES";

/**
 * The vitest tag of every {@link testOnAgent} test. The nightly run finds the
 * ones of the grandfathered files by it; a `*.real-agent.test.ts` file runs there
 * whole, by its name.
 */
export const REAL_AGENT_TAG = "real-agent";

/** The binaries {@link REQUIRE_BINARIES_ENV} names, trimmed, empties dropped. */
export function requiredBinaries(
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] {
  return pipe(
    (env[REQUIRE_BINARIES_ENV] ?? "").split(","),
    map((name) => name.trim()),
    filter((name) => name !== ""),
    unique(),
  );
}

/** What `<bin> --version` showed: it answered, it is not on PATH, or it failed. */
export type BinaryProbe =
  | { readonly kind: "answers"; readonly version: string }
  | { readonly kind: "missing"; readonly detail: string }
  | { readonly kind: "broken"; readonly detail: string };

type VersionRun = SpawnSyncReturns<string>;

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

/** A spawn that never started: ENOENT means the binary is not on PATH. */
function notStarted(bin: string, error: Error): BinaryProbe {
  return "code" in error && error.code === "ENOENT"
    ? { kind: "missing", detail: `${bin} is not on PATH` }
    : { kind: "broken", detail: `${bin} --version: ${error.message}` };
}

/** A run that exited non-zero or was killed, with the first line it printed. */
function failedRun(bin: string, r: VersionRun): BinaryProbe {
  const how =
    r.status === null ? `killed by ${String(r.signal)}` : `exit ${r.status}`;
  const said = firstLine(r.stderr) || firstLine(r.stdout);
  const tail = said === "" ? "" : `: ${said}`;
  return { kind: "broken", detail: `${bin} --version failed (${how})${tail}` };
}

/**
 * Run `<bin> --version` once. `--version` asks the binary to print and exit;
 * it never reaches a model backend, so it spends nothing.
 */
export function probeBinary(bin: string): BinaryProbe {
  const r = spawnSync(bin, ["--version"], {
    encoding: "utf-8",
    timeout: 30_000,
  });
  if (r.error !== undefined) return notStarted(bin, r.error);
  if (r.status !== 0) return failedRun(bin, r);
  return { kind: "answers", version: r.stdout.trim() };
}

/** Whether a binary-gated test runs, skips loudly, or fails with the cause. */
export type BinaryGate =
  | { readonly kind: "run" }
  | { readonly kind: "skip"; readonly why: string }
  | { readonly kind: "fail"; readonly why: string };

/** The gate for `bin`, given its probe and the binaries this run requires. */
export function decideBinaryGate(
  bin: string,
  probe: BinaryProbe,
  required: readonly string[],
): BinaryGate {
  switch (probe.kind) {
    case "answers":
      return { kind: "run" };
    case "missing":
    case "broken":
      return required.includes(bin)
        ? {
            kind: "fail",
            why: `${probe.detail}, and ${REQUIRE_BINARIES_ENV} requires ${bin}: install it, or fix the install step`,
          }
        : { kind: "skip", why: probe.detail };
    default: {
      const never: never = probe;
      return never;
    }
  }
}

/** The two vitest call shapes a gated test is written in. */
export interface BinaryTest {
  (name: string, fn: TestFunction, timeout?: number): void;
  (name: string, options: TestOptions, fn: TestFunction): void;
}

/**
 * vitest's `test`, gated on `bin`: it runs when the binary answers
 * `--version`; otherwise it fails when {@link REQUIRE_BINARIES_ENV} names the
 * binary, and skips with `[skipped: <why>]` in its name when it does not.
 */
export const testWithBinary = (
  bin: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): BinaryTest => {
  const stubs = process.env[STUBS_ENV];
  if (stubs !== undefined && existsSync(join(stubs, bin)))
    throw new Error(`${bin} is an agent: gate the test with testOnAgent`);
  return gated(bin, env, []);
};

/** Refuses, while the file is read, a file whose name does not say it starts an agent. */
export function assertMayStartAgent(file: string, agent: string): void {
  if (agentAccess(file, olderFiles()) !== "none") return;
  throw new Error(
    `${file}: a test that starts the real ${agent} goes in a file called <name>${REAL_AGENT_SUFFIX}, so its name says it and the nightly run finds it. ${GRANDFATHERED} lists older files and takes no new one.`,
  );
}

/**
 * vitest's `test` for a test that starts an agent's real program: gated as
 * {@link testWithBinary} gates, and refused in a file whose name does not say so.
 */
export function testOnAgent({ agentBinary }: AgentProgram): BinaryTest {
  assertMayStartAgent(expect.getState().testPath ?? "", agentBinary);
  return gated(agentBinary, process.env, [REAL_AGENT_TAG]);
}

function gated(
  bin: string,
  env: Readonly<Record<string, string | undefined>>,
  tags: readonly string[],
): BinaryTest {
  const gate = decideBinaryGate(bin, probeBinary(bin), requiredBinaries(env));
  return (
    name: string,
    second: TestFunction | TestOptions,
    third?: TestFunction | number,
  ): void => {
    const { options, fn } = callShape(second, third);
    register(gate, name, { options: { ...options, tags: [...tags] }, fn });
  };
}

/** A test's options and body, whichever call shape wrote them. */
interface TestShape {
  readonly options: TestOptions;
  readonly fn: TestFunction;
}

/** Both vitest call shapes, as one {@link TestShape}. */
function callShape(
  second: TestFunction | TestOptions,
  third: TestFunction | number | undefined,
): TestShape {
  if (typeof second !== "function") {
    if (typeof third !== "function")
      throw new TypeError("testWithBinary: a test with options needs a body");
    return { options: second, fn: third };
  }
  return {
    options: typeof third === "number" ? { timeout: third } : {},
    fn: second,
  };
}

/** Register one test the way the gate decided. */
function register(
  gate: BinaryGate,
  name: string,
  { options, fn }: TestShape,
): void {
  switch (gate.kind) {
    case "run":
      test(name, options, fn);
      return;
    case "skip":
      test(`${name} [skipped: ${gate.why}]`, { ...options, skip: true }, fn);
      return;
    case "fail":
      test(name, options, () => {
        throw new Error(gate.why);
      });
      return;
    default: {
      const never: never = gate;
      return never;
    }
  }
}
