import { describe, expect, it } from "vitest";
import { mayAsk, OPT_OUT_FLAGS } from "./ask-policy.js";
import { VERBS } from "./cli-commands.js";

const TERMINAL = { stdin: true, stdout: true };

describe("mayAsk", () => {
  it("is for the verbs that have something to ask, at a terminal", () => {
    // Guards: a verb that starts asking without anybody deciding that it may.
    expect(VERBS.filter((v) => mayAsk(v, [v], TERMINAL))).toEqual([
      "init",
      "migrate",
      "eval",
      "audit",
    ]);
  });

  it.each(VERBS)("%s: no with an opt-out flag, or with no keyboard", (verb) => {
    // Guards: any one reason is enough, whatever the others say.
    for (const flag of OPT_OUT_FLAGS)
      expect(mayAsk(verb, [verb, flag], TERMINAL)).toBe(false);
    expect(mayAsk(verb, [verb], { stdin: false, stdout: true })).toBe(false);
  });

  it("`--no-open` is about the browser, not about questions", () => {
    expect(mayAsk("audit", ["audit", "--no-open"], TERMINAL)).toBe(true);
  });

  it.each([
    "--json",
    "--md",
    "--format=json",
    "--format=md",
    // Refused with exit 2 later; nothing is asked on the way there.
    "--format=nonsense",
  ])("audit %s: stdout is for a program, so no question goes there", (flag) => {
    expect(mayAsk("audit", ["audit", flag], TERMINAL)).toBe(false);
  });

  it("with stdout piped, `init | tee setup.log` still asks and audit does not", () => {
    const piped = { stdin: true, stdout: false };
    expect(mayAsk("init", ["init"], piped)).toBe(true);
    expect(mayAsk("audit", ["audit"], piped)).toBe(false);
    expect(mayAsk("eval", ["eval"], piped)).toBe(false);
  });
});
