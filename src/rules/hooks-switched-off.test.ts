/**
 * `hooks-switched-off`: one finding per hook file and setting, and silence for
 * a hook no committed file switches off. Which switch reaches which hook is
 * `../core/hook-status.test.ts`'s and `../hook-switches.test.ts`'s.
 */
import { describe, expect, it } from "vitest";

import type { ScanInput } from "../core/rule.js";
import { hooksSwitchedOff } from "./hooks-switched-off.js";

type Hook = ScanInput["declaredHooks"][number];

const off = (file: string, key: string): Hook["switched"] => ({
  kind: "off",
  by: { file, key },
});
const hook = (file: string, switched: Hook["switched"]): Hook => ({
  harness: { name: "one" },
  file,
  switched,
});
const said = (...declaredHooks: readonly Hook[]) =>
  hooksSwitchedOff
    .findings({
      skills: [],
      instructionImportIssues: [],
      deadReferences: () => [],
      documentedCommands: () => ({ commands: [], project: {} }),
      unclaimedSurfaces: [],
      declaredHooks,
    })
    .map((f) => `${f.path}: ${f.subject} ${f.message}`);

describe("hooks-switched-off", () => {
  it("is off until its precision is measured", () => {
    expect(hooksSwitchedOff.defaultSeverity).toBe("off");
  });

  it("says nothing of a hook no file switches off", () => {
    // Guards: a repository whose hooks run, or whose adapter cannot tell.
    expect(
      said(
        hook("a", { kind: "not-switched-off" }),
        hook("a", { kind: "unknown", why: "not-modelled" }),
        hook("b", { kind: "unknown", why: "installer" }),
      ),
    ).toEqual([]);
  });

  it("names the file, the setting and how many hooks it stops", () => {
    const all = said(hook("a", off("s", "k")), hook("a", off("s", "k")));
    // Guards: one line per hook, where one setting is the whole cause.
    expect(all).toHaveLength(1);
    expect(all[0]).toMatch(/^a: 2 hooks never run: `k` in s /);
  });

  it("counts apart what one file still runs, and each setting", () => {
    const some = said(
      hook("a", off("s", "k")),
      hook("a", { kind: "not-switched-off" }),
      hook("b", off("b", "k")),
    );
    expect(some.map((line) => line.split(" never")[0])).toEqual([
      "a: 1 of 2 hooks",
      "b: 1 hook",
    ]);
  });
});
