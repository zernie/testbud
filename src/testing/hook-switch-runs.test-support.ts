/**
 * Holds an adapter's hook switches to what its agent did.
 *
 * Each row was run on the real program first: a project with two hooks, `one`
 * and `two`, that each write a file, then a look at which files are there. A
 * row says which hooks ran, and testbud must call exactly the others off.
 */
import { describe, expect, it } from "vitest";

import type { PluginLayout } from "../core/layout.js";
import { mapView } from "../core/map-view.js";
import { declaredHooksIn } from "../hook-blocks.js";

type Files = Readonly<Record<string, string>>;

export interface HookSwitchRun {
  /** What the project's files say, in a few words. */
  readonly says: string;
  readonly files: Files;
  readonly ran: readonly string[];
}

export const BOTH = ["one", "two"] as const;

/** A hook that is called, and runs, `name`. */
export const hookNamed = (name: string) => ({
  type: "command",
  name,
  command: name,
});

/** Both hooks on `event`, in the shape most agents share. */
export const bothOn = (event: string) => ({
  [event]: [{ hooks: BOTH.map(hookNamed) }],
});

/** What testbud reads of the hooks in `files`. */
export const hooksIn = (files: Files, layout: PluginLayout) =>
  declaredHooksIn(mapView(files, "/repo"), { layout });

/** Every row of `agent` (its name and the version it was run on). */
export function describeHookSwitches(
  agent: string,
  layout: PluginLayout,
  runs: readonly HookSwitchRun[],
): void {
  describe(`${agent}: which hooks a project's files switch off`, () => {
    it.each(runs)("$says: $ran ran", ({ files, ran }) => {
      const hooks = hooksIn(files, layout);
      const notOff = hooks.filter((h) => h.switched.kind !== "off");
      // Guards (#692): a hook the project switched off counted as a guard.
      expect(notOff.map((h) => h.names[0])).toEqual(ran);
      // Guards: a row that passes because no hook was found at all.
      expect(hooks).toHaveLength(BOTH.length);
    });
  });
}
