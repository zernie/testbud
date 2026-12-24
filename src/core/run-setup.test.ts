/**
 * The setup words a harness test and an eval share, read at a runner's door:
 * what each accepts, and the kind and place of every refusal.
 */
import * as Result from "effect/Result";
import { describe, expect, test } from "vitest";

import {
  fieldsOf,
  issuesOf,
  readSetup,
  type Loads,
  type Setup,
} from "./run-setup.js";

const LOADS: Loads = {
  harness: "h",
  extensionKinds: ["plugin", "acme:bundle"],
};

const read = (raw: object, loads: Loads = LOADS) =>
  readSetup(fieldsOf(raw) ?? {}, loads);

const refusals = (raw: object, loads?: Loads): readonly string[] => {
  return issuesOf(read(raw, loads)).map((i) => `${i.kind} ${i.path}`);
};

describe("readSetup", () => {
  test("returns every word it was given", () => {
    const setup: Setup = {
      project: { dir: ".", overlay: { "a.txt": "x" } },
      extensions: [
        { kind: "plugin", dir: "p", includeIgnored: ["dist"] },
        { kind: "acme:bundle", dir: "b" },
      ],
      timeoutMs: 5,
      sandbox: { external: "the CI container" },
    };
    expect(read(setup)).toEqual(Result.succeed(setup));
    expect(read({})).toEqual(Result.succeed({}));
  });

  test.each([
    ["a raw path", "."],
    ["a folder and files", { dir: ".", files: {} }],
    ["neither", {}],
    ["a file outside the copy", { files: { "../x": "" } }],
    ["an overlay outside the copy", { dir: ".", overlay: { "/x": "" } }],
  ])("refuses a project that is %s", (_what, project) => {
    const kinds = refusals({ project }).map((r) => r.split(" ")[0]);
    expect(new Set(kinds)).toEqual(new Set(["not-a-project"]));
  });
});

describe("the extensions of a setup", () => {
  test.each([
    ["no list", {}, "invalid extensions"],
    ["an entry that is no record", ["p"], "invalid extensions.0"],
    ["no kind", [{ dir: "p" }], "invalid extensions.0.kind"],
    ["no folder", [{ kind: "plugin" }], "invalid extensions.0.dir"],
    [
      "a misspelt field",
      [{ kind: "plugin", dir: "p", ignored: [] }],
      "invalid extensions.0.ignored",
    ],
    [
      "ignored paths that are no list",
      [{ kind: "plugin", dir: "p", includeIgnored: "dist" }],
      "invalid extensions.0.includeIgnored",
    ],
    [
      "a kind the harness does not load",
      [
        { kind: "plugin", dir: "p" },
        { kind: "skills", dir: "s" },
      ],
      "extension-not-supported extensions.1.kind",
    ],
  ])("refuses extensions with %s", (_what, extensions, want) => {
    expect(refusals({ extensions })).toEqual([want]);
  });

  test("says which kinds the harness does load", () => {
    const say = (extensionKinds: Loads["extensionKinds"]) => {
      const extensions = [{ kind: "skills", dir: "s" }];
      const r = read({ extensions }, { harness: "h", extensionKinds });
      return issuesOf(r)[0]?.message;
    };
    // Guards: the refusal names the harness and its cure, not just "no".
    expect(say(["plugin"])).toMatch(/^h .*plugin/);
    expect(say([])).toMatch(/^h loads no extension/);
  });
});

describe("the timeout and the sandbox of a setup", () => {
  test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5"])(
    "refuses timeoutMs %s",
    (timeoutMs) => {
      expect(refusals({ timeoutMs })).toEqual(["invalid timeoutMs"]);
    },
  );

  test("takes each spelling of sandbox, and refuses a removed or blank one", () => {
    for (const sandbox of [
      "auto",
      "strict",
      { dangerouslyUnsandboxed: "a VM I throw away" },
      { external: "the CI container" },
    ])
      expect(refusals({ sandbox })).toEqual([]);
    // Guards (P0): a removed, blank or missing statement is not an opt-out.
    for (const sandbox of [
      false,
      { off: "a VM" },
      { dangerouslyUnsandboxed: "  " },
      {},
    ])
      expect(refusals({ sandbox })).toEqual(["invalid sandbox"]);
  });
});
