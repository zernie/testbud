/**
 * audit read-vs-run decision tests — the pure `decideExecute` that makes a plain
 * `audit` a deterministic READ and gates ALL execution (live MCP
 * + trigger-rate) behind one consent: ask at a TTY on every run (only a no is
 * remembered), headless stays a read + a loud nudge. Plus the prompts
 * scaffold. The model-access helpers moved out with the Claude Code env vars
 * they read — `src/adapters/claude-code/model-access.test.ts`.
 */
import { describe, it, expect } from "vitest";
import {
  decideExecute,
  formatExecuteSkip,
  formatExecuteSkipHint,
  HARNESS_TESTING_DOCS_URL,
  scaffoldTriggerPrompts,
  staleMeasureWarning,
  type ExecuteEnv,
} from "./scan-trigger-suggest.js";
import { sidesOf } from "./testing/decision.test-support.js";

describe("decideExecute", () => {
  const base: ExecuteEnv = {
    hasExecutable: true,
    declined: false,
    disclosure: "Run them? [y/N] ",
  };

  it("asks a person with the disclosure, and only a yes runs anything", async () => {
    const decision = decideExecute(base);
    expect(await sidesOf(decision, "y")).toEqual({
      unattended: "headless",
      attended: "run",
      asked: [base.disclosure],
    });
    // Guards: a bare Enter is a no, and it is the person's own no (remembered).
    expect((await sidesOf(decision)).attended).toBe("declined");
  });

  it("a remembered no is honoured without asking, and headless stays headless", async () => {
    // Guards: "headless" wins over the remembered choice, so an unattended run
    // is told about the testing API rather than about a setting.
    expect(
      await sidesOf(decideExecute({ ...base, declined: true }), "y"),
    ).toEqual({ unattended: "headless", attended: "remembered-no", asked: [] });
  });

  it.each([false, true])(
    "nothing executable → 'nothing', a clean read (declined: %s)",
    async (declined) => {
      const decision = decideExecute({
        ...base,
        declined,
        hasExecutable: false,
      });
      expect(await sidesOf(decision, "y")).toEqual({
        unattended: "nothing",
        attended: "nothing",
        asked: [],
      });
    },
  );
});

describe("staleMeasureWarning", () => {
  it("warns in one line when the config still says yes", () => {
    const w = staleMeasureWarning(true);
    // Guards: a stale `audit.measure: true` is named, and the warning is one line.
    expect(w).toContain("audit.measure");
    expect(w?.trim().split("\n")).toHaveLength(1);
  });

  it("is silent for a no or no setting", () => {
    // Guards: only the ignored value draws the warning.
    expect(staleMeasureWarning(false)).toBeNull();
    expect(staleMeasureWarning(undefined)).toBeNull();
  });
});

describe("formatExecuteSkip", () => {
  it("'nothing' → no nudge (a clean read)", () => {
    expect(formatExecuteSkip("nothing")).toBeNull();
  });

  it("headless points at interactive + the testing API (no execution flag exists)", () => {
    const note = formatExecuteSkip("headless");
    expect(note).toContain("skipped");
    expect(note).toContain("interactively");
    expect(note).toContain("`testbud` testing API");
    // Guards: the nudge names where the testing API is explained, not only that it exists.
    expect(note).toContain(HARNESS_TESTING_DOCS_URL);
    expect(note).not.toContain("--measure");
    // Guards (#972): the nudge telling a person that audit runs their hooks.
    expect(note).not.toMatch(/hook|safety battery/i);
  });

  it("remembered-no points at the config, not a flag", () => {
    const note = formatExecuteSkip("remembered-no");
    expect(note).toContain("audit.measure");
    expect(note).not.toContain("--measure`");
  });
});

describe("formatExecuteSkipHint (the first screen's one line)", () => {
  it.each(["headless", "remembered-no"] as const)("%s is one line", (r) => {
    const hint = formatExecuteSkipHint(r) ?? "";
    // Guards: the first screen's hint growing back into a paragraph.
    expect(hint.trim().split("\n")).toHaveLength(1);
  });

  it("headless keeps the testing-API docs reachable without --verbose", () => {
    // Guards: the harness-testing URL gone from the default output.
    expect(formatExecuteSkipHint("headless")).toContain(
      HARNESS_TESTING_DOCS_URL,
    );
    expect(formatExecuteSkipHint("nothing")).toBeNull();
  });
});

describe("scaffoldTriggerPrompts", () => {
  it("emits the real TriggerPromptSet shape (name → {prompts, irrelevant})", () => {
    const json = scaffoldTriggerPrompts(["alpha", "beta"]);
    const parsed = JSON.parse(json) as Record<
      string,
      { prompts: string[]; irrelevant: string[] }
    >;
    expect(Object.keys(parsed)).toEqual(["alpha", "beta"]);
    expect(Array.isArray(parsed.alpha.prompts)).toBe(true);
    expect(parsed.alpha.prompts.length).toBeGreaterThan(0);
    expect(Array.isArray(parsed.alpha.irrelevant)).toBe(true);
    expect(parsed.beta.prompts[0]).toContain("beta");
  });
});
