/**
 * `classifyRun` on a run whose harness says what it started with
 * (`./started-with.ts`): another start than the one asked for is a setup
 * failure, which stops the eval on its first run.
 */
import { describe, expect, it } from "vitest";

import type { ParsedModelRun } from "./eval-driver.js";
import { TAKES_ALL } from "./eval-kit/fake-run.test-support.js";
import { reported } from "./reported.js";
import {
  classifyRun,
  emptyWorld,
  lossScope,
  type LossReader,
} from "./run-loss.js";
import { noWatch } from "./served-model.js";
import { askedStart } from "./started-with.js";

const NONE = {
  state: "unreported",
  harness: "h",
  why: "a unit test's run",
} as const;

/** A driver whose parser reads a clean run that `patch` adds to. */
const reading = (patch: Partial<ParsedModelRun>): LossReader => ({
  parse: () => ({
    turns: reported(1),
    output: "ok",
    toolCalls: [],
    hooks: { observable: true, declared: [], fired: [] },
    subagents: [],
    replies: { observable: true, items: [] },
    usage: { costUsd: NONE, tokens: NONE, cacheTokens: NONE },
    ...patch,
  }),
});

describe("classifyRun: what the harness says it started with", () => {
  const asked = askedStart({ tools: ["Read", "Bash"] }, TAKES_ALL);
  const world = emptyWorld(noWatch("a unit test's one run"), asked);
  const startedOn = (tools: readonly string[]) =>
    reading({ experimental_startedWith: reported({ tools }) });

  it("loses a run that started with other tools, and stops the eval", () => {
    const c = classifyRun({ code: 0, stdout: "" }, startedOn(["Read"]), world);
    const cause = c.kind === "lost" ? c.loss.cause : undefined;
    // Guards (P1, #1401): every run of the eval would start the same way, so the first one stops it.
    expect(cause).toEqual({ kind: "setup-failed" });
    expect(cause && lossScope(cause)).toBe("eval");
  });

  it("keeps a run that started as asked, or whose harness does not say", () => {
    const out = { code: 0, stdout: "" };
    // Guards: silent on correct, and "cannot tell" is not a difference.
    expect(classifyRun(out, startedOn(["Bash", "Read"]), world).kind).toBe(
      "finished",
    );
    expect(classifyRun(out, reading({}), world).kind).toBe("finished");
  });
});
