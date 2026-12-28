/**
 * What the conformance kits say of an adapter's hook switches: each planted
 * defect is named, and a correct layout draws nothing. The registered adapters
 * run through both kits in `adapter-contract.test.ts` and
 * `driver-conformance.test.ts`.
 */
import { describe, expect, it } from "vitest";

import type { HookSwitchesReader } from "./hook-switches.js";
import { hooksOnProblems, hookSwitchProblems } from "./hook-switch-problems.js";
import type { PluginLayout } from "./layout.js";
import { UNDECLARED_RUN_DEFAULTS, type RunDefaults } from "./live-driver.js";
import { geminiPrototype } from "../testing/agent-prototypes.test-support.js";
import { copilotLayout } from "../testing/copilot-prototype.test-support.js";

const reading = (read: HookSwitchesReader): PluginLayout => ({
  ...copilotLayout,
  experimental_hookSwitches: read,
});
const SILENT: PluginLayout = {
  ...copilotLayout,
  experimental_hookSwitches: undefined,
};
const lays = (hooksOn: Readonly<Record<string, unknown>>): RunDefaults => ({
  ...UNDECLARED_RUN_DEFAULTS,
  experimental_interceptTools: { kind: "settings-hook", event: "E", hooksOn },
});

describe("hookSwitchProblems", () => {
  it.each([copilotLayout, geminiPrototype, SILENT])(
    "$name draws nothing",
    (layout) => {
      expect(hookSwitchProblems(layout)).toEqual([]);
    },
  );

  it("names every path whose empty file is read as a switch", () => {
    // Guards: an adapter that calls hooks off in a file that says nothing.
    const always = reading(() => [{ reach: "all", off: true, key: "k" }]);
    expect(hookSwitchProblems(always)).toEqual([
      expect.stringContaining(".github/copilot/settings.json"),
      expect.stringContaining(".github/hooks/x.json"),
    ]);
  });
});

describe("hooksOnProblems", () => {
  it("draws nothing where hooksOn reads as every hook on, or nothing is laid", () => {
    const on = lays({ disableAllHooks: false });
    expect(hooksOnProblems(on, copilotLayout)).toEqual([]);
    expect(hooksOnProblems(undefined, copilotLayout)).toEqual([]);
    expect(hooksOnProblems(UNDECLARED_RUN_DEFAULTS, SILENT)).toEqual([]);
  });

  it.each([
    ["a setting that switches hooks off", { disableAllHooks: true }],
    ["a setting the layout does not know", { hooks: "on" }],
  ])("refuses %s", (_what, hooksOn) => {
    // Guards: an eval whose deny hook the run's own settings leave off.
    expect(hooksOnProblems(lays(hooksOn), copilotLayout)).toHaveLength(1);
  });

  it("refuses a deny hook on a layout that names no switches", () => {
    // Guards: a project that switched its hooks off, unseen by the eval.
    expect(hooksOnProblems(lays({}), SILENT)[0]).toContain(
      "experimental_hookSwitches",
    );
  });
});
