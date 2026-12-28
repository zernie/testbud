/**
 * The hooks a repository declares and its own settings switch off, one entry
 * per hook file and setting. `audit`'s alert and the lint rule both read this,
 * so they count the same hooks and name the same setting.
 */
import * as R from "remeda";

import type { HookSwitchedOff, HookSwitchState } from "./hook-status.js";

/** A declared hook, as far as this reads it. */
export interface DeclaredHookState {
  readonly harness: { readonly name: string };
  /** Repo-relative path of the file it is declared in. */
  readonly file: string;
  readonly switched: HookSwitchState;
}

/** What one hook file loses to one setting. */
export interface SwitchedOffHooks {
  readonly harness: string;
  /** The file that declares the hooks. */
  readonly file: string;
  readonly by: HookSwitchedOff;
  /** How many of its hooks never run. */
  readonly off: number;
  /** How many it declares. */
  readonly declared: number;
}

const byOf = ({ switched }: DeclaredHookState): readonly HookSwitchedOff[] =>
  switched.kind === "off" ? [switched.by] : [];

/** What the hooks of one file lose, per setting. */
function inFile(
  hooks: readonly [DeclaredHookState, ...DeclaredHookState[]],
): readonly SwitchedOffHooks[] {
  const [{ file, harness }] = hooks;
  const lost = hooks.flatMap(byOf);
  const same = (a: HookSwitchedOff) => (b: HookSwitchedOff) =>
    a.file === b.file && a.key === b.key;
  return lost
    .filter((by, i) => lost.findIndex(same(by)) === i)
    .map((by) => ({
      harness: harness.name,
      file,
      by,
      off: lost.filter(same(by)).length,
      declared: hooks.length,
    }));
}

/** Every hook file that loses hooks to a setting of the repository. */
export const switchedOffHooks = (
  hooks: readonly DeclaredHookState[],
): readonly SwitchedOffHooks[] =>
  Object.values(R.groupBy(hooks, ({ file }) => file)).flatMap(inFile);

/** How many of the file's hooks never run: `2 hooks`, or `1 of 2 hooks`. */
export const switchedOffCount = ({ off, declared }: SwitchedOffHooks): string =>
  [
    ...(off < declared ? [String(off), "of"] : []),
    String(declared),
    declared === 1 ? "hook" : "hooks",
  ].join(" ");

/** Why they never run, and what to do about it. */
export const switchedOffReason = ({ by }: SwitchedOffHooks): string =>
  `never run: \`${by.key}\` in ${by.file} switches them off. Remove that setting, or the hooks.`;
