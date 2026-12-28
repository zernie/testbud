/** The three reaches a hook switch has, and who wins when files disagree. */
import { describe, expect, it } from "vitest";

import {
  allHooksOff,
  hookSwitchState,
  type FoundSwitch,
} from "./hook-status.js";
import type { HookSwitch } from "./hook-switches.js";

const at = (file: string, set: HookSwitch): FoundSwitch => ({ file, set });
const all = (off: boolean): HookSwitch => ({ reach: "all", off, key: "k" });
const HOOK = {
  file: "a.json",
  declaredBy: "project",
  names: ["guard", "node guard.js"],
} as const;
const off = (file: string, key = "k") => ({ kind: "off", by: { file, key } });
const ON = { kind: "not-switched-off" };

describe("hookSwitchState", () => {
  it.each<[string, readonly FoundSwitch[], unknown]>([
    ["nothing said", [], ON],
    ["every hook off", [at("s", all(true))], off("s")],
    ["every hook on", [at("s", all(false))], ON],
    [
      "the file that wins switches back on",
      [at("local", all(false)), at("s", all(true))],
      ON,
    ],
    [
      "the file that wins switches off",
      [at("local", all(true)), at("s", all(false))],
      off("local"),
    ],
    [
      "its own file off",
      [at("a.json", { reach: "file", key: "f" })],
      off("a.json", "f"),
    ],
    ["another file off", [at("b.json", { reach: "file", key: "f" })], ON],
    [
      "named by its name",
      [at("s", { reach: "hook", hook: "guard", key: "n" })],
      off("s", "n"),
    ],
    [
      "named by its command",
      [at("s", { reach: "hook", hook: "node guard.js", key: "n" })],
      off("s", "n"),
    ],
    [
      "another hook named",
      [at("s", { reach: "hook", hook: "x", key: "n" })],
      ON,
    ],
    [
      "every hook on, this one off by name",
      [
        at("s", all(false)),
        at("s", { reach: "hook", hook: "guard", key: "n" }),
      ],
      off("s", "n"),
    ],
  ])("%s", (_, found, expected) => {
    expect(hookSwitchState(HOOK, found)).toEqual(expected);
  });
});

describe("hookSwitchState where the repository cannot say", () => {
  const plugin = { ...HOOK, declaredBy: "plugin" } as const;

  it("is unknown on an adapter that names no switches", () => {
    expect(hookSwitchState(HOOK, undefined)).toEqual({
      kind: "unknown",
      why: "not-modelled",
    });
  });

  it("leaves a plugin's hook to whoever installs it, except by its own file", () => {
    // Guards: a plugin developer's own settings would call shipped hooks dead.
    expect(hookSwitchState(plugin, [at("s", all(true))])).toEqual({
      kind: "unknown",
      why: "installer",
    });
    expect(
      hookSwitchState(plugin, [at("a.json", { reach: "file", key: "f" })]),
    ).toEqual(off("a.json", "f"));
  });
});

describe("allHooksOff", () => {
  it("is not said of a switch that stops some hooks", () => {
    expect(
      allHooksOff([at("a.json", { reach: "file", key: "f" })]),
    ).toBeUndefined();
  });
});
