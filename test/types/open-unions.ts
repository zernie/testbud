/**
 * Type-level constraint: every union the public API may grow in a minor
 * release (`api-surface/open.json`) carries a `~future` arm that no value can
 * hold. So a reader's `switch` that lists today's kinds and has no `default`
 * fails to compile NOW, and the release that adds a kind breaks no reader
 * that compiles. Building the `~future` arm does not compile either.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import type {
  AbVerdict,
  DropReason,
  EvalEnv,
  EvalOutcome,
  RunFile,
  RunLoss,
  ShResult,
  CoverageCounts,
} from "../../dist/entries/eval.js";
import type { PassVerdict } from "../../dist/entries/eval/score.js";
import type {
  CheckResult,
  Confinement,
  HookVerdict,
  Reported,
} from "../../dist/entries/index.js";
import type {
  RunAllowedToolsDefault,
  RunPermissionModeDefault,
  RunEffortDefault,
  RunModelDefault,
  RunPluginDefault,
  RunSettingsDefault,
  RunToolsDefault,
  SkillFiringSignal,
} from "../../dist/entries/harness/kit.js";

// Guards: a switch that lists today's kinds and has no `default` fails to
// compile, since the ~future arm leaves a path with no return (TS2366, on the
// signature). The directive sits on the signature: a `default` that calls an
// assert-never helper would prove nothing, since tsc reports nothing inside a
// branch it has narrowed to `never`, an unused directive included.
// @ts-expect-error -- the ~future arm leaves a path with no return.
function envClosed(e: EvalEnv): string {
  switch (e.kind) {
    case "local":
      return e.inherit;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
export function abVerdictClosed(v: AbVerdict): number {
  switch (v) {
    case "better":
      return 1;
    case "worse":
      return -1;
  }
}

// Guards: a user's branch on a hook's verdict handles a later word today.
// @ts-expect-error -- the ~future arm leaves a path with no return.
export function hookVerdictClosed(v: HookVerdict): string {
  switch (v) {
    case "blocked":
    case "allowed":
    case "timed-out":
    case "inconclusive":
      return v;
  }
}

// Guards: a backend that confines in another way adds a kind, and a reader's
// branch on how a run was confined handles it today.
// @ts-expect-error -- the ~future arm leaves a path with no return.
export function confinementClosed(c: Confinement): string {
  switch (c.kind) {
    case "confined":
      return c.profile;
    case "unconfined":
      return c.why.kind;
  }
}

// Guards: the same switch with a `default` that handles the unknown compiles.
function envOpen(e: EvalEnv): string {
  switch (e.kind) {
    case "local":
      return e.inherit;
    default:
      return "a kind from a later release";
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function outcomeClosed(o: EvalOutcome<unknown>): number {
  switch (o.kind) {
    case "passed":
    case "measured":
    case "failed":
    case "incomplete":
    case "inconclusive":
    case "skipped":
    case "refused":
      return 0;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function lossClosed(l: RunLoss): string {
  switch (l.kind) {
    case "timed-out":
    case "exited":
    case "signal":
    case "harness-error":
    case "over-budget":
    case "run-failed":
    case "not-evidence":
    case "hook-not-launched":
    case "hook-launch-unknown":
    case "parse-failed":
    case "not-started":
    case "setup-failed":
    case "rate-limited":
    case "model-substituted":
    case "stub-unanswered":
    case "instructions-missing":
    case "subagents-cut":
    case "intercept-not-enforced":
      return l.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function dropClosed(r: DropReason): string {
  switch (r) {
    case "cannot-tell":
    case "errored":
    case "excluded":
      return r;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function shClosed(s: ShResult): string {
  switch (s.state) {
    case "exited":
    case "timed-out":
    case "killed":
    case "not-started":
      return s.state;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function fileClosed(f: RunFile): string {
  switch (f.state) {
    case "present":
    case "absent":
    case "unreadable":
      return f.state;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function reportedClosed(r: Reported<number>): number {
  switch (r.state) {
    case "reported":
      return r.value;
    case "unreported":
      return 0;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function firingClosed(f: SkillFiringSignal): string {
  switch (f.kind) {
    case "event":
    case "inferred":
      return f.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function modelClosed(m: RunModelDefault): string {
  switch (m.kind) {
    case "passed":
    case "named-only":
    case "harness-picks":
      return m.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function toolsClosed(t: RunToolsDefault): string {
  switch (t.kind) {
    case "passed":
    case "harness-picks":
      return t.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function allowedToolsClosed(t: RunAllowedToolsDefault): string {
  switch (t.kind) {
    case "passed":
    case "harness-picks":
      return t.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function permissionModeClosed(t: RunPermissionModeDefault): string {
  switch (t.kind) {
    case "passed":
    case "harness-picks":
      return t.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function settingsClosed(t: RunSettingsDefault): string {
  switch (t.kind) {
    case "passed":
    case "harness-picks":
      return t.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function effortClosed(t: RunEffortDefault): string {
  switch (t.kind) {
    case "passed":
    case "harness-picks":
      return t.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function pluginClosed(t: RunPluginDefault): string {
  switch (t.kind) {
    case "passed":
    case "harness-picks":
      return t.kind;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function checkClosed(r: CheckResult): number {
  switch (r.verdict) {
    case "pass":
    case "fail":
      return r.score;
    case "unknown":
      return 0;
  }
}

// @ts-expect-error -- the ~future arm leaves a path with no return.
function passClosed(r: PassVerdict): string {
  switch (r.verdict) {
    case "pass":
    case "fail":
      return r.verdict;
    case "unknown":
      return r.why;
  }
}

// Guards: "not unknown" is no longer "it has a score": a later verdict may
// have none. Asking for the pass or the fail reads the score as before.
export const scoreOf = (r: CheckResult): number =>
  // @ts-expect-error -- the ~future arm has no score.
  r.verdict === "unknown" ? 0 : r.score;
export const passedScore = (r: CheckResult): number =>
  r.verdict === "pass" || r.verdict === "fail" ? r.score : 0;

// Guards: no value of the ~future arm can be built, object or string.
// @ts-expect-error -- "~unconstructible" is missing, and it can hold no value.
const builtEnv: EvalEnv = { kind: "~future" };
// @ts-expect-error -- a plain "~future" string is not the arm.
const builtReason: DropReason = "~future";

// Guards: every reason a run is dropped for has a count in coverage, so a
// new reason cannot ship without its count.
type Camel<S extends string> = S extends `${infer H}-${infer T}`
  ? `${H}${Capitalize<Camel<T>>}`
  : S;
type Uncounted = Exclude<
  Camel<Exclude<DropReason, { readonly "~unconstructible": never }>>,
  keyof CoverageCounts
>;
const allCounted: [Uncounted] extends [never] ? true : false = true;

export {
  envClosed,
  envOpen,
  outcomeClosed,
  lossClosed,
  dropClosed,
  shClosed,
  fileClosed,
  reportedClosed,
  firingClosed,
  modelClosed,
  toolsClosed,
  allowedToolsClosed,
  permissionModeClosed,
  settingsClosed,
  effortClosed,
  pluginClosed,
  checkClosed,
  passClosed,
  builtEnv,
  builtReason,
  allCounted,
};
