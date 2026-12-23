/**
 * One `sandbox` option for every runner. The removed spellings are type
 * errors, never a silent drop:
 *
 * - every runner takes the SAME `sandbox` type, so a spelling that works for
 *   one works for all;
 * - `false` and `{ off }` no longer compile anywhere;
 * - a harness's own settings are options of the harness, not of the spec.
 */
import type { HarnessTestSpec, RunScriptOptions, SandboxOption } from "testbud";

type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
const same = <T extends true>(): T | undefined => undefined;

// One shape everywhere.
same<Same<NonNullable<RunScriptOptions["sandbox"]>, SandboxOption>>();
same<Same<NonNullable<HarnessTestSpec["sandbox"]>, SandboxOption>>();

// The four spellings compile.
const ok: readonly SandboxOption[] = [
  "auto",
  "strict",
  { dangerouslyUnsandboxed: "a VM I throw away" },
  { external: "the CI container" },
];
void ok;

// @ts-expect-error -- `false` was removed: write { dangerouslyUnsandboxed: "<why>" }
const removedFalse: SandboxOption = false;
void removedFalse;

// @ts-expect-error -- `{ off }` was renamed to { dangerouslyUnsandboxed }
const removedOff: SandboxOption = { off: "my VM" };
void removedOff;

// @ts-expect-error -- one statement, not both
const both: SandboxOption = { external: "a", dangerouslyUnsandboxed: "b" };
void both;

const retired: HarnessTestSpec = {
  model: [],
  // @ts-expect-error -- settings are options of the harness: claudeCode({ settings, userSettings })
  userSettings: {},
};
void retired;
