/**
 * `codex(...)`: the two options Codex takes, and what it refuses in one line.
 */
import { describe, expect, it } from "vitest";

import { harnessParts, type Harness } from "../../core/harness-value.js";
import { assertHarness } from "../../entries/harness/kit.js";
import { codexAdapter } from "./adapter.js";
import { codex, type CodexOptions } from "./harness.js";

/** `codex` as a JavaScript caller sees it. */
const loose = (options: unknown): Harness =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a JavaScript caller has no types
  codex(options as CodexOptions);

describe("codex", () => {
  it("passes the check a third party's own function goes through", () => {
    expect(() => {
      assertHarness(codexAdapter, codex);
    }).not.toThrow();
  });

  it("runs on the Codex adapter, with both its options", () => {
    const options: Required<CodexOptions> = {
      settings: { model_reasoning_summary: "none" },
      userSettings: { tools: { web_search: false } },
    };
    const parts = harnessParts(codex(options));
    expect(parts.adapter).toBe(codexAdapter);
    expect(parts.options).toEqual(options);
    expect(harnessParts(codex()).options).toEqual({});
  });

  it.each([
    ["tools", ["shell"]],
    ["allowedTools", ["Read"]],
    ["permissionMode", "plan"],
    ["outputStyle", "terse.md"],
  ])("refuses %s, which it does not have", (option, value) => {
    // Guards (#1401): the list was ignored, so a run read as limited by one that did nothing.
    expect(() => loose({ [option]: value })).toThrow(
      `codex has no option "${option}"; it takes settings, userSettings`,
    );
  });

  it("refuses settings written as TOML text", () => {
    expect(() => loose({ settings: 'model = "x"' })).toThrow(
      "codex: settings must be a record",
    );
  });

  it("takes userSettings in a scripted test, and says why an eval cannot", () => {
    const { refusal } = harnessParts(codex({ userSettings: { a: 1 } }));
    expect(refusal({ level: "test" })).toBeUndefined();
    expect(refusal({ level: "eval" })).toMatch(
      /^codex: userSettings would not/,
    );
    // Guards: silent on correct, a value without them runs at both levels.
    const { refusal: other } = harnessParts(codex({ settings: { a: 1 } }));
    expect(other({ level: "eval" })).toBeUndefined();
  });
});
