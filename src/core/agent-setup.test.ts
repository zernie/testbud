/**
 * The setup words every run is described with (`./agent-setup.ts`), as a JavaScript
 * caller may write them: each wrong one is refused with the way to write it.
 */
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";

import { fakeHarness } from "./eval-kit/fake-run.test-support.js";
import { AGENT_SETUP_FIELDS, definedOnly } from "./agent-setup.js";

const read = Schema.decodeUnknownSync(Schema.Struct(AGENT_SETUP_FIELDS), {
  onExcessProperty: "error",
});

describe("a setup", () => {
  it("takes every word at once, as written", () => {
    const setup = {
      harness: fakeHarness({ allowedTools: ["Read"] }),
      project: {
        dir: ".",
        includeIgnored: ["dist"],
        overlay: { "a.txt": "1" },
        ref: "HEAD",
      },
      extensions: [
        { kind: "plugin", dir: "./a", includeIgnored: ["dist"] },
        { kind: "skills", dir: "./b" },
        { kind: "acme:pack", dir: "./c" },
      ],
      timeoutMs: 1,
      sandbox: "strict",
      model: "m",
      effort: 3,
    };
    // Guards: no word is dropped or rewritten on the way to the run.
    expect(read(setup)).toEqual(setup);
    expect(read({})).toEqual({});
  });

  it("without a field written as undefined holds no such key", () => {
    expect(Object.keys(definedOnly({ a: 1, b: undefined }))).toEqual(["a"]);
  });
});

describe("a setup written wrong", () => {
  it.each<[string, object, RegExp]>([
    [
      "a harness written by hand",
      { harness: { name: "fake" } },
      /harness must be made by an adapter's own function/,
    ],
    [
      "a project path as text",
      { project: "." },
      /write project: \{ dir: "\." \}/,
    ],
    [
      "a project of both shapes",
      { project: { dir: ".", files: {} } },
      /not both/,
    ],
    [
      "an ignored path out of the project",
      { project: { dir: ".", includeIgnored: ["../x"] } },
      /relative path inside/,
    ],
    [
      "an ignored path out of the extension",
      { extensions: [{ kind: "plugin", dir: ".", includeIgnored: ["../x"] }] },
      /inside the extension/,
    ],
    [
      "a kind that is no word of ours or a vendor's",
      { extensions: [{ kind: "plugins", dir: "." }] },
      /"<vendor>:<name>"/,
    ],
    [
      "a blank dir",
      { extensions: [{ kind: "plugin", dir: " " }] },
      /dir is the directory that holds/,
    ],
    ["a time of 0", { timeoutMs: 0 }, /above 0/],
    ["an unknown sandbox", { sandbox: "off" }, /sandbox/],
  ])("is refused: %s", (_what, raw, why) => {
    // Guards: a JavaScript caller gets the fix, not a schema's dump.
    expect(() => read(raw)).toThrow(why);
  });
});
