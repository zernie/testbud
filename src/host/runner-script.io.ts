/**
 * The process of a script `testbud test` or `testbud eval` started: what the
 * check report (`../check-count.ts`) is armed with, and how the script ends
 * when the harness it needs is not here.
 *
 * A script of `testbud test` whose test needs a harness this machine does not
 * have ends as a declared skip, not as a failed test: nothing was tested.
 *
 * Armed only in a script the runner started (`../check-count.ts`), never inside
 * vitest or jest, where one test may not end the process: there the refusal is
 * an ordinary error. `uncaughtExceptionMonitor` changes nothing about any other
 * error, and a refusal the script catches is the script's own to report.
 */
import { writeFileSync } from "node:fs";

import { SKIP_EXIT_CODE } from "../core/exit-code.js";
import { notInstalledWhy } from "../core/world-refusal.js";

/** The process the check report is armed with. */
export const reportProcess = {
  env: process.env,
  onExit: (fn: () => void): void => {
    process.on("exit", fn);
  },
  write: (path: string, contents: string): void => {
    writeFileSync(path, contents);
  },
};

/** The process bits the skip needs. */
export interface SkipProcess {
  /** The exit code the script already set, if any. */
  readonly exitCode: () => number | string | null | undefined;
  readonly print: (line: string) => void;
  readonly exit: (code: number) => void;
}

/**
 * End the script as skipped when `e` says the harness is not installed. A
 * script that already set a failing exit code failed, and stays failed.
 */
export function skipWhenNotInstalled(e: unknown, p: SkipProcess): void {
  const why = notInstalledWhy(e);
  if (why === undefined || Number(p.exitCode() ?? 0) !== 0) return;
  p.print(`SKIPPED: ${why}`);
  p.exit(SKIP_EXIT_CODE);
}

/* v8 ignore start -- ends the process: a child script runs it in cli.test.ts */
const thisProcess: SkipProcess = {
  exitCode: () => process.exitCode,
  print: (line) => {
    console.log(line);
  },
  exit: (code) => process.exit(code),
};

/** From here on, this script ends as skipped when its harness is not installed. */
export function skipScriptWithoutHarness(): void {
  process.on("uncaughtExceptionMonitor", (e) => {
    skipWhenNotInstalled(e, thisProcess);
  });
}
/* v8 ignore stop */
