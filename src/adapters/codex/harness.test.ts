/**
 * `codex(...)`: the two options Codex takes, and what it refuses in one line.
 */
import { describe, expect, it } from "vitest";

import { harnessParts, type Harness } from "../../core/harness-value.js";
import { assertHarness } from "../../entries/harness/kit.js";
import { codexAdapter } from "./adapter.js";
import { buildCodexArgs } from "./driver.js";
import { codexEvalArgs } from "./eval.js";
import { codex, type CodexOptions } from "./harness.js";
import { prepareWorld } from "./harness-world.js";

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

describe("codex: options that would do nothing", () => {
  it("refuses what Codex would ignore, when the value is made or before the run", () => {
    // Guards (P0): codex ignores it beside the bypass flag, on every version measured.
    expect(() => codex({ settings: { sandbox_mode: "read-only" } })).toThrow(
      /^codex: settings\.sandbox_mode would change nothing/,
    );
    expect(() => codex({ userSettings: { model: "m" } })).toThrow(
      /put model in settings/,
    );
    const { refusal } = harnessParts(codex({ settings: { model: "a" } }));
    expect(refusal({ level: "eval", model: "b" })).toMatch(/keep one/);
    expect(refusal({ level: "eval", effort: 5 })).toMatch(/effort 5/);
    expect(refusal({ level: "eval", effort: "high" })).toBeUndefined();
    // Guards: a provider is an eval's to choose; a scripted test's is the scripted model.
    const own = harnessParts(codex({ settings: { model_provider: "x" } }));
    expect(own.refusal({ level: "eval" })).toBeUndefined();
    expect(own.refusal({ level: "test" })).toMatch(/testbud's own/);
  });
});

it("every option of codex() reaches the run it is given for", () => {
  // A mapped type keeps this exhaustive: a new option does not compile until it is followed here.
  const reaches: { readonly [K in keyof Required<CodexOptions>]: string } = {
    settings: "model_reasoning_summary",
    userSettings: "hide_agent_reasoning",
  };
  const { options } = harnessParts(
    codex({
      settings: { [reaches.settings]: "none" },
      userSettings: { [reaches.userSettings]: true },
    }),
  );
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the parts keep the options untyped; codex() read them
  const { settings, userSettings } = options as CodexOptions;
  // Guards (P0): an option codex() accepts is never dropped on the way to the binary.
  const given = `${reaches.settings}="none"`;
  const turn = { cwd: "/c", settings };
  expect(codexEvalArgs({ ...turn, task: "p" })).toContain(given);
  expect(
    buildCodexArgs({ ...turn, prompt: "p", extensions: [], mockArgs: [] }),
  ).toContain(given);
  const world = { runDir: "/r", projectDir: "/r/p", homeDir: "/r/h" };
  const laid = prepareWorld({
    ...world,
    extensions: [],
    settings: userSettings,
  });
  expect(laid.kind === "ready" && laid.writes[0]?.text).toContain(
    `${reaches.userSettings} = true`,
  );
});
