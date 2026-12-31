/**
 * Does the real `lint` command fail over what `audit` says and does not charge?
 * One fact, one answer: what costs no points is a warning at most, whatever the
 * config sets its rule to, and what does cost keeps the rule's severity.
 */
import { join } from "node:path";

import { filter, map, pipe } from "remeda";
import { expect } from "vitest";

import { pricesOf } from "../core/weight-by-kind.js";
import { runCliInProcess } from "../host/cli-in-process.io.js";
import { RULES } from "../rules/index.js";
import type { ChargeCase } from "./audit-charges.test-support.js";
import { layDown } from "./mcp-repositories.test-support.js";

/** The rules that never cost points, and the ones that can. */
const idsWhere = (priced: boolean): readonly string[] =>
  RULES.filter((r) => pricesOf(r).length > 0 === priced).map(({ id }) => id);
const FREE = idsWhere(false);
const PRICED = idsWhere(true);

interface Config {
  readonly extends?: readonly string[];
  readonly rules?: object;
}

const all = (ids: readonly string[], severity: string) =>
  Object.fromEntries(ids.map((id) => [id, severity]));

/** What `init` writes. */
const PRESET: Config = { extends: ["testbud:recommended"] };

interface LintAnswer {
  readonly exit: number;
  /** The mark of each line that states the row's fact. */
  readonly marks: readonly string[];
}

interface Where {
  readonly at: string;
  readonly harness: string;
}

/** The lines of priced rules that state the row's fact, and the exit code. */
async function lintOf(
  { files, says = "", folder = "" }: ChargeCase,
  config: Config,
  { at, harness }: Where,
) {
  const repo = join(at, folder);
  layDown(at, { ".git/HEAD": "ref: refs/heads/main\n", ...files });
  layDown(repo, {
    ".testbudrc.json": JSON.stringify({
      ...config,
      harnesses: { [harness]: {} },
      // Off, so that only a rule `audit` can charge by decides the exit code.
      rules: { ...all(FREE, "off"), ...config.rules },
    }),
  });
  const { exitCode, stdout } = await runCliInProcess(["lint", repo], {
    cwd: repo,
  });
  const lines = pipe(
    stdout.split("\n"),
    map((line) => line.trim()),
    filter((line) => PRICED.some((id) => line.includes(`[${id}]`))),
    filter((line) => line.includes(says)),
  );
  return { exit: exitCode, lines };
}

const markOf = (line: string): string => line.slice(0, 1);

/** Checks one row of the audit table with every priced rule set to `error`. */
export async function expectSameAnswer(
  row: ChargeCase,
  where: Where,
): Promise<void> {
  const config = { ...PRESET, rules: all(PRICED, "error") };
  const { lines } = await lintOf(row, config, where);
  expect(new Set(lines.map(markOf))).toEqual(
    new Set([row.charged ? "✗" : "⚠"]),
  );
}

/**
 * Checks what `lint` prints and exits with under no preset, under the preset,
 * and with the rule that states the fact raised by name.
 */
export async function expectLint(
  row: ChargeCase,
  { at, harness }: Where,
  expected: Readonly<Record<"nothing" | "preset" | "raised", LintAnswer>>,
): Promise<void> {
  const under = (name: string, config: Config) =>
    lintOf(row, config, { at: join(at, name), harness });
  const answer = ({ exit, lines }: Awaited<ReturnType<typeof lintOf>>) => ({
    exit,
    marks: lines.map(markOf),
  });
  const nothing = await under("nothing", {});
  const stating = PRICED.filter((id) =>
    nothing.lines.some((line) => line.includes(`[${id}]`)),
  );
  const raised = { ...PRESET, rules: all(stating, "error") };
  expect({
    nothing: answer(nothing),
    preset: answer(await under("preset", PRESET)),
    raised: answer(await under("raised", raised)),
  }).toEqual(expected);
}

const WARNS: LintAnswer = { exit: 0, marks: ["⚠"] };
const FAILS: LintAnswer = { exit: 2, marks: ["✗"] };

/** A warning under every config: nobody knows that it is broken, or it works. */
export const ALWAYS_WARNS = { nothing: WARNS, preset: WARNS, raised: WARNS };
/** Broken for certain, of a rule the preset raises. */
export const FAILS_UNDER_PRESET = {
  nothing: WARNS,
  preset: FAILS,
  raised: FAILS,
};
