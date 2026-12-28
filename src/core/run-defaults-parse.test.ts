/**
 * An adapter's run defaults are read in the tagged shape or refused by the
 * adapter's name, with the shape to write instead; never a crash later.
 */
import { describe, expect, it } from "vitest";

import { FAKE_MODES, TAKES_TOOLS } from "./eval-kit/fake-run.test-support.js";
import { UNDECLARED_RUN_DEFAULTS, type RunDefaults } from "./live-driver.js";
import { runDefaultsVerdict } from "./run-defaults-parse.js";

const PASSED: RunDefaults = {
  model: { kind: "passed", model: "m" },
  tools: TAKES_TOOLS,
  allowedTools: { kind: "passed", tools: ["T"] },
  permissionMode: FAKE_MODES,
  settings: { kind: "passed" },
  timeoutMs: 1000,
};

const why = (raw: unknown): string => {
  const v = runDefaultsVerdict("acme", raw);
  return v.kind === "refused" ? v.why : "";
};

describe("runDefaultsVerdict", () => {
  it.each([
    ["passed fields", PASSED],
    ["harness-picks fields", UNDECLARED_RUN_DEFAULTS],
  ])("reads %s as declared", (_, raw) => {
    // Guards: silent on correct, before any refusal below.
    expect(runDefaultsVerdict("acme", raw)).toEqual({
      kind: "read",
      defaults: raw,
    });
  });

  it("reads no declaration as the undeclared defaults", () => {
    // Guards: an adapter that declares nothing still runs.
    expect(runDefaultsVerdict("acme", undefined)).toEqual({
      kind: "read",
      defaults: UNDECLARED_RUN_DEFAULTS,
    });
  });

  it("refuses the older shape by the adapter's name, with the shape to write", () => {
    const w = why({ model: "haiku", tools: ["Read"], timeoutMs: 60_000 });
    // Guards: the older shape is named, never left to crash on a missing `kind`.
    expect(w).toContain("acme");
    expect(w).toContain('model: { kind: "passed", model: "haiku" }');
    // Guards (#1401): a list under `tools` was the default approvals, so the hint names their new field.
    expect(w).toContain('allowedTools: { kind: "passed", tools: [...] }');
    expect(w).toContain('settings: { kind: "passed" }');
  });

  it("refuses the list of approvals under its old field, naming the new one", () => {
    const old = { ...PASSED, tools: { kind: "passed", tools: ["Read"] } };
    // Guards (#1401): an adapter from before the split would limit every run to its old approvals.
    expect(why(old)).toMatch(/acme.*allowedTools/s);
  });

  it.each([
    [
      "a stateful name pattern",
      {
        ...PASSED,
        tools: {
          kind: "passed",
          builtIn: { ...TAKES_TOOLS.builtIn, name: /x/g },
        },
      },
    ],
    ["a blank why", { ...PASSED, tools: { kind: "harness-picks", why: " " } }],
    ["a zero timeout", { ...PASSED, timeoutMs: 0 }],
    ["an unknown kind", { ...PASSED, settings: { kind: "maybe" } }],
  ])("refuses %s", (_, raw) => {
    // Guards: a value the kit would misread is refused before any run.
    expect(runDefaultsVerdict("acme", raw).kind).toBe("refused");
  });

  it("keeps a field it does not know out of what it reads", () => {
    const v = runDefaultsVerdict("acme", { ...PASSED, extra: 1 });
    // Guards: what the kit trusts is exactly the declared shape.
    expect(v).toEqual({ kind: "read", defaults: PASSED });
  });
});

describe("runDefaultsVerdict: the modes a harness starts in", () => {
  it.each([
    ["a default the harness does not list", { default: "other" }],
    ["no settings key", { settingsKey: [] }],
  ])("refuses %s", (_, patch) => {
    const permissionMode = { ...FAKE_MODES, ...patch };
    // Guards (#1402): every run would be held to a mode no harness reports.
    expect(why({ ...PASSED, permissionMode })).toContain("acme");
  });
});

const INTERCEPT = (how: unknown): unknown => ({
  ...PASSED,
  experimental_interceptTools: how,
});

describe("runDefaultsVerdict: how the harness denies a tool call", () => {
  it.each([
    [
      "a settings-hook",
      { kind: "settings-hook", event: "B", hooksOn: { x: false } },
    ],
    ["a refusal", { kind: "refused", why: "no hooks" }],
  ])("reads %s as declared", (_, how) => {
    const raw = INTERCEPT(how);
    // Guards: silent on correct, before any refusal below.
    expect(runDefaultsVerdict("acme", raw)).toEqual({
      kind: "read",
      defaults: raw,
    });
  });

  it.each([
    ["a blank event", { kind: "settings-hook", event: " ", hooksOn: {} }],
    ["a refusal with a blank why", { kind: "refused", why: "" }],
    ["an unknown kind", { kind: "maybe" }],
    ["the older hooksOff", { kind: "settings-hook", event: "B", hooksOff: [] }],
  ])("refuses %s", (_, how) => {
    // Guards: a declaration the kit would misread is refused before any run.
    expect(runDefaultsVerdict("acme", INTERCEPT(how)).kind).toBe("refused");
  });
});

const STUBS = (how: unknown): unknown => ({
  ...PASSED,
  experimental_stubs: how,
});

describe("runDefaultsVerdict: whether the harness answers a stubbed command", () => {
  it.each([
    ["path stubs", { kind: "path-stubs" }],
    ["a refusal", { kind: "refused", why: "its shell ignores PATH" }],
  ])("reads %s as declared", (_, how) => {
    const raw = STUBS(how);
    // Guards: silent on correct, before any refusal below.
    expect(runDefaultsVerdict("acme", raw)).toEqual({
      kind: "read",
      defaults: raw,
    });
  });

  it.each([
    ["a refusal with a blank why", { kind: "refused", why: " " }],
    ["an unknown kind", { kind: "maybe" }],
  ])("refuses %s", (_, how) => {
    // Guards: a declaration the kit would misread is refused before any run.
    expect(runDefaultsVerdict("acme", STUBS(how)).kind).toBe("refused");
  });
});

const WORKSPACE = (how: unknown): unknown => ({
  ...PASSED,
  experimental_workspace: how,
});

describe("runDefaultsVerdict: whether the harness starts its agent in a workspace copy", () => {
  it.each([
    ["in the run's dir", { kind: "in-cwd", laidPaths: [".agents/skills"] }],
    ["a refusal", { kind: "refused", why: "it ignores cwd" }],
  ])("reads %s as declared", (_, how) => {
    const raw = WORKSPACE(how);
    // Guards: silent on correct, before any refusal below.
    expect(runDefaultsVerdict("acme", raw)).toEqual({
      kind: "read",
      defaults: raw,
    });
  });

  it.each([
    ["a blank laid path", { kind: "in-cwd", laidPaths: [" "] }],
    ["no laid paths list", { kind: "in-cwd" }],
    ["an unknown kind", { kind: "maybe" }],
  ])("refuses %s", (_, how) => {
    // Guards: a declaration the kit would misread is refused before any run.
    expect(runDefaultsVerdict("acme", WORKSPACE(how)).kind).toBe("refused");
  });
});

it("reads a named-only model, whose why must say something", () => {
  const raw = (why: string) => ({
    ...PASSED,
    model: { kind: "named-only", why },
  });
  // Guards: a harness that runs a named model, and picks its own without one, can say so.
  expect(runDefaultsVerdict("acme", raw("its config"))).toEqual({
    kind: "read",
    defaults: raw("its config"),
  });
  expect(why(raw(" "))).toContain("acme");
});
