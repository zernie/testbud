/**
 * The spec of a harness test, checked twice: by tsc (each misuse sits under
 * `@ts-expect-error`, so one that starts compiling fails `tsc --noEmit`) and
 * by the boundary, which refuses the same misuses for a JS caller, and what
 * only the adapter's record can say.
 */
import * as Result from "effect/Result";
import { describe, expect, test } from "vitest";

import type { HarnessTestCaps } from "./adapter.js";
import {
  parseHarnessTestSpec,
  RETIRED_SPEC_KEYS,
  toolsIssues,
  type HarnessTestSpec,
  type SpecIssue,
} from "./harness-test-spec.js";

const FULL: HarnessTestCaps = {
  extensionKinds: ["plugin", "skills"],
  toolSelection: true,
  scriptedToolCalls: true,
};
const TEXT_ONLY: HarnessTestCaps = {
  extensionKinds: [],
  toolSelection: false,
  scriptedToolCalls: false,
};

const model = [{ text: "ok" }] as const;

// ---------------------------------------------------------------- tsc half
export const least: HarnessTestSpec = { model };
export const most: HarnessTestSpec = {
  project: { dir: "." },
  extensions: [
    { kind: "plugin", dir: "./" },
    { kind: "skills", dir: "./skills", includeIgnored: ["dist"] },
  ],
  timeoutMs: 1000,
  sandbox: "strict",
  prompt: "go",
  model: [{ tool: "Bash", input: { command: "ls" } }, { text: "done" }],
};
export const rawPath: HarnessTestSpec = {
  // @ts-expect-error — a raw path is not a project: write { dir: "." }
  project: ".",
  model,
};
export const bareWord: HarnessTestSpec = {
  // @ts-expect-error — a third party's kind carries its vendor: "acme:bundle"
  extensions: [{ kind: "bundle", dir: "./" }],
  model,
};
export const option: HarnessTestSpec = {
  model,
  // @ts-expect-error — an option of the harness, not of the spec
  tools: ["Bash"],
};
export const bothTurns: HarnessTestSpec = {
  // @ts-expect-error — one turn is text or a tool call, not both
  model: [{ text: "ok", tool: "Bash", input: {} }],
};

// --------------------------------------------------------------- the boundary
const issues = (caps: HarnessTestCaps, raw: unknown): readonly SpecIssue[] => {
  const r = parseHarnessTestSpec(caps, "h", raw);
  return Result.isSuccess(r) ? [] : r.failure;
};
const kindsAt = (caps: HarnessTestCaps, raw: unknown): readonly string[] =>
  issues(caps, raw).map((i) => `${i.kind} ${i.path}`);

describe("parseHarnessTestSpec", () => {
  test("accepts what tsc accepts, and returns it", () => {
    for (const spec of [least, most]) {
      const r = parseHarnessTestSpec(FULL, "h", spec);
      // Guards: the boundary is not stricter than the type, and drops nothing.
      expect(Result.isSuccess(r) && r.success).toEqual(spec);
    }
  });

  test("a field written as undefined is one that is not written", () => {
    const spec = {
      project: undefined,
      extensions: undefined,
      timeoutMs: undefined,
      sandbox: undefined,
      prompt: undefined,
      tools: undefined,
      plugin: undefined,
      model,
    };
    const r = parseHarnessTestSpec(FULL, "h", spec);
    expect(Result.isSuccess(r) && Object.keys(r.success)).toEqual(["model"]);
  });

  test("a sandbox a prototype carries is not the spec's choice", () => {
    const base = { sandbox: { dangerouslyUnsandboxed: "someone else's" } };
    const spec: unknown = Object.assign(Object.create(base), { model });
    const r = parseHarnessTestSpec(FULL, "h", spec);
    // Guards (P0): a run is never unsandboxed by a field its author did not write.
    expect(Result.isSuccess(r) && r.success).toEqual({ model });
  });
});

describe("parseHarnessTestSpec refuses", () => {
  test.each([...RETIRED_SPEC_KEYS.keys()])(
    "%s with the place it goes now",
    (key) => {
      const [issue, ...rest] = issues(FULL, { model, [key]: {} });
      // Guards: an old key is named with its new home, never "unknown field".
      expect(issue).toMatchObject({ kind: "retired-key", path: key });
      expect(issue?.message).toBe(RETIRED_SPEC_KEYS.get(key));
      expect(rest).toEqual([]);
    },
  );

  test.each([
    ["no spec", undefined, "invalid "],
    ["a list", [], "invalid "],
    ["no model", {}, "invalid model"],
    ["a turn that is neither", { model: [{ say: "x" }] }, "invalid model.0"],
    [
      "a turn that is both",
      { model: [{ text: "x", tool: "Bash", input: {} }] },
      "invalid model.0",
    ],
    ["a call with no input", { model: [{ tool: "Bash" }] }, "invalid model.0"],
    ["a prompt that is no text", { model, prompt: 1 }, "invalid prompt"],
    ["a misspelt field", { model, promt: "x" }, "invalid promt"],
  ])("%s", (_what, raw, want) => {
    expect(kindsAt(FULL, raw)).toEqual([want]);
  });

  test("with every problem at once", () => {
    const raw = { project: ".", timeoutMs: 0, prompt: 1, model: 1, x: 1 };
    expect(new Set(issues(FULL, raw).map((i) => i.path))).toEqual(
      new Set(["project", "timeoutMs", "prompt", "model", "x"]),
    );
  });

  test("a tool turn a text-only mock would drop", () => {
    const raw = { model: [{ text: "a" }, { tool: "Bash", input: {} }] };
    expect(kindsAt(TEXT_ONLY, raw)).toEqual([
      "tool-turn-not-supported model.1",
    ]);
    expect(issues(FULL, raw)).toEqual([]);
  });
});

test("toolsIssues refuses a tool list on a harness that cannot limit its tools", () => {
  const kinds = (caps: HarnessTestCaps, options: object) =>
    toolsIssues(caps, "h", { ...options }).map((i) => i.kind);
  // Guards: "this tool is withheld" is never tested over a run that withheld nothing.
  expect(kinds(TEXT_ONLY, { tools: ["Bash"] })).toEqual([
    "tools-not-supported",
  ]);
  expect(kinds(TEXT_ONLY, {})).toEqual([]);
  expect(kinds(FULL, { tools: ["Bash"] })).toEqual([]);
});
