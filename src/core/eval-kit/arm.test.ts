/**
 * The one join of an arm and a case's request (`./arm.ts`): what replaces what,
 * and what is refused rather than joined.
 */
import { describe, expect, it } from "vitest";

import { harnessParts } from "../harness-value.js";
import { joinArm, type AbArm } from "./arm.js";
import {
  callUntyped,
  fakeHarness,
  harnessNamed,
} from "./fake-run.test-support.js";
import type { RunRequest } from "./run.js";

const other = harnessNamed("other");

/** The options of the harness `request` names. */
const optionsOf = (request: RunRequest): unknown =>
  request.harness === undefined
    ? undefined
    : harnessParts(request.harness).options;

describe("joinArm, field by field", () => {
  it.each<[string, readonly [RunRequest, AbArm], RunRequest]>([
    [
      "takes a field only the arm sets",
      [{ prompt: "p" }, { model: "m" }],
      { prompt: "p", model: "m" },
    ],
    [
      "keeps a field only the request sets",
      [{ prompt: "p", timeoutMs: 5 }, {}],
      { prompt: "p", timeoutMs: 5 },
    ],
    [
      "replaces a project whole",
      [
        { prompt: "p", project: { files: { "a.txt": "1", "b.txt": "2" } } },
        { project: { files: { "a.txt": "3" } } },
      ],
      { prompt: "p", project: { files: { "a.txt": "3" } } },
    ],
    [
      "replaces the extensions whole",
      [
        { prompt: "p", extensions: [{ kind: "plugin", dir: "./a" }] },
        { extensions: [{ kind: "skills", dir: "./b" }] },
      ],
      { prompt: "p", extensions: [{ kind: "skills", dir: "./b" }] },
    ],
    [
      "reads a field written as undefined as one that is not set",
      [
        { prompt: "p", model: "m" },
        { model: undefined, effort: undefined },
      ],
      { prompt: "p", model: "m" },
    ],
  ])("%s", (_what, [request, arm], joined) => {
    // Guards (P0): a project merged by key would run an arm in a tree nobody wrote.
    expect(joinArm(request, arm)).toEqual(joined);
  });
});

describe("joinArm, on the harness", () => {
  it("joins two values of one harness option by option, settings whole", () => {
    const request = {
      prompt: "p",
      harness: fakeHarness({
        allowedTools: ["Read"],
        settings: { a: 1, b: { c: 2 } },
      }),
    };
    const arm = { harness: fakeHarness({ settings: { b: { d: 3 } } }) };
    // Guards (P0): an arm that changes one option keeps the approved tools of
    // the request, and its settings are the ones it wrote, never a merge.
    expect(optionsOf(joinArm(request, arm))).toEqual({
      allowedTools: ["Read"],
      settings: { b: { d: 3 } },
    });
  });

  it("puts another harness's value in place of the request's", () => {
    const request = {
      prompt: "p",
      harness: fakeHarness({ allowedTools: ["Read"] }),
    };
    const joined = joinArm(request, { harness: other() });
    // Guards: one harness's options never reach another.
    expect([joined.harness?.name, optionsOf(joined)]).toEqual(["other", {}]);
  });

  it.each([
    ["model", { model: "m" }],
    ["effort", { effort: "high" }],
  ])(
    "refuses a %s the request chose for a harness the arm replaces",
    (field, chosen) => {
      const request = { prompt: "p", harness: fakeHarness(), ...chosen };
      const swap = () => joinArm(request, { harness: other() }, "swap");
      // Guards (P1): one harness's word is never handed to another's CLI.
      expect(swap).toThrow(new RegExp(`arm "swap" runs on other.*${field}`));
      // Guards: naming it again in the arm is the fix the message gives.
      expect(() =>
        joinArm(request, { harness: other(), ...chosen }),
      ).not.toThrow();
    },
  );
});

describe("joinArm, on an arm written wrong", () => {
  it.each<[string, unknown, RegExp]>([
    ["a prompt", { prompt: "other" }, /prompt/],
    ["a list", [{ model: "m" }], /record of request fields/],
    ["nothing", null, /record of request fields/],
    ["a moved field", { plugin: "./a" }, /extensions: \[/],
    ["an unknown field", { modle: "m" }, /modle/],
  ])("refuses an arm that is %s", (_what, arm, why) => {
    // Guards: a JS caller's mistake is named, never joined or dropped.
    expect(() => callUntyped(joinArm, { prompt: "p" }, arm)).toThrow(why);
  });
});
