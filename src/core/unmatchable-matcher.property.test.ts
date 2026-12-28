/**
 * No matcher that fires is called dead, over random matchers instead of the ones
 * somebody thought of (testbud#1540). Review found two such false alarms by
 * hand, each in regex syntax the example tests did not hold.
 *
 * The oracle is this Node's RegExp, which is right for the pieces below. A list
 * with an empty item (`Write Bash|`) is left out: it is no regex on Claude Code
 * 2.1.358, where it does not fire (run 2026-12-27).
 */
import * as Option from "effect/Option";
import { range } from "remeda";
import { expect, test } from "vitest";
import type { HookToolNames } from "./matcher-facts.js";
import { compileHere, readMatcher } from "./matcher-language.js";
import { unmatchableFinding } from "./unmatchable-matcher.js";
import { sharedSuite } from "../testing/harnesses.test-support.js";

/** Pieces of real matchers, and of the regex syntax around them. */
const PIECES: readonly string[] = [
  ..."Bash Write Read git ash : ; , / . * + ? | ( ) [ ] [^ a-z ^ $".split(" "),
  ..."(?: (?= (?! (?<= \\b \\w \\s \\S \\1 \\2 {0,2} {1} (.*) (git:*) ()".split(
    " ",
  ),
  " ",
  "(git *)",
  "( .*)?",
];
const TOOLS = ["Bash", "Write", "Read", "Edit"] as const;
const RUNS = 20_000;

/** A repeatable random number below `below`, for draw `n` (a mixed counter). */
function draw(n: number, below: number): number {
  const a = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  const b = Math.imul(a ^ (a >>> 12), 0x297a2d39);
  return ((b ^ (b >>> 15)) >>> 0) % below;
}

const matcherOf = (run: number): string =>
  range(0, 1 + draw(run * 16, 8))
    .map((i) => PIECES[draw(run * 16 + i + 1, PIECES.length)] ?? "")
    .join("");

const fires = (matcher: string): boolean =>
  Option.match(compileHere(matcher), {
    onNone: () => false,
    onSome: (re) => TOOLS.some((tool) => re.test(tool)),
  });

const hasEmptyItem = (matcher: string): boolean =>
  matcher.split("|").some((item) => item.trim() === "");

sharedSuite("random matchers", ({ dialect }) => {
  const calledDead = (matcher: string): boolean =>
    unmatchableFinding(matcher, dialect)?.message.includes("never fires") ??
    false;
  const matchers = range(0, RUNS)
    .map(matcherOf)
    .filter((m) => !hasEmptyItem(m));

  test("the sample holds both kinds, so the next test can fail", () => {
    expect(matchers.some(fires)).toBe(true);
    expect(matchers.some(calledDead)).toBe(true);
  });

  // Guards: `\\s` said to match no tool where a server's tool may hold a space.
  test("a harness whose names hold anything never has an impossible arm", () => {
    const anything: HookToolNames = {
      readMatcher: (source) => ({
        kind: "pattern",
        source,
        syntax: "javascript",
      }),
      nameHolds: () => true,
    };
    const impossible = matchers.filter((m) => {
      const reading = readMatcher(m, anything);
      return (
        reading.kind === "arms" &&
        reading.arms.some((arm) => arm.verdict === "impossible")
      );
    });
    expect(impossible).toEqual([]);
  });

  // Guards: a hook that works reported as one that never runs.
  test("one that selects a tool is never called dead", () => {
    expect(matchers.filter((m) => fires(m) && calledDead(m))).toEqual([]);
  });
});
