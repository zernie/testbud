/**
 * One eval to its end, on the harness it was started on or on each of its
 * `targets`: the ONE step `testbud eval` and `paid_runEval` share above
 * {@link runDefinition}, which runs one eval on one harness.
 *
 * With targets, every target is PLANNED before the first run of any: each is
 * started, stops where its runs would begin, and says it is ready. A target
 * that was refused, or that failed before its runs, keeps every other from
 * starting, so a refusal on one spends nothing on another. Then they run one
 * after another, each to its own verdict and lock. A replay starts no run, so
 * under `--check` each target answers for itself.
 */
import { defOn, targetsWhy } from "./core/eval-kit/targets.js";
import type { EvalTarget, EvalTargets } from "./core/eval-kit/targets.js";
import { seal } from "./core/future.js";
import { harnessParts } from "./core/harness-value.js";
import type { Printer } from "./core/notice.js";
import { isEvalDefinition, type KitEvalDefinition } from "./eval-define.js";
import { KEY_MARK, targetLockId } from "./eval-lock-files.js";
import { logLine } from "./eval-notices.js";
import type { EvalOutcome } from "./eval-outcome.js";
import { runDefinition, type RunDefinitionOptions } from "./eval-run.js";

/** What a run of one eval needs, with or without targets. */
export interface EvalRunOptions extends RunDefinitionOptions {
  /** The targets to run, by name; every one when absent. The caller checked that the eval has them. */
  readonly only?: readonly string[];
  /** How the caller chose `adapter`, when somebody did: beside `targets` that choice is refused, not dropped. */
  readonly chosen?: string;
}

/** How one target of an eval ended. */
export interface TargetEnd {
  readonly name: string;
  readonly outcome: EvalOutcome;
}

/** How an eval ended: once, or once per target. */
export type EvalEnded =
  | { readonly kind: "one"; readonly outcome: EvalOutcome }
  | { readonly kind: "targets"; readonly ends: readonly TargetEnd[] };

/**
 * How a run of an eval with `targets` ended: one {@link EvalOutcome} per
 * target, under the name the eval gives it. Only a run makes one.
 *
 * @public
 */
export interface EvalTargetsOutcome<R = unknown, T extends string = string> {
  readonly "~unconstructible": never;
  readonly targets: { readonly [Name in T]: EvalOutcome<R> };
}

/** The ends of an eval's targets as its caller reads them. Pure. */
export const targetsOutcome = (
  ends: readonly TargetEnd[],
): EvalTargetsOutcome =>
  seal<EvalTargetsOutcome>({
    targets: Object.fromEntries(ends.map((e) => [e.name, e.outcome])),
  });

/** The definition of `exported` when it runs on targets, or undefined. */
const targeted = (
  exported: unknown,
): (KitEvalDefinition & { readonly targets: EvalTargets }) | undefined => {
  if (!isEvalDefinition(exported)) return undefined;
  const { targets } = exported;
  return targets === undefined || targetsWhy(exported) !== undefined
    ? undefined
    : { ...exported, targets };
};

/** The names of the targets `def` runs on; none for an eval without targets. */
export const targetNames = (
  def: Pick<KitEvalDefinition, "targets"> | undefined,
): readonly string[] => Object.keys(def?.targets ?? {});

/** Run the eval `exported`, on each of its targets when it has any. */
export async function runEval(
  exported: unknown,
  o: EvalRunOptions,
): Promise<EvalEnded> {
  const def = targeted(exported);
  if (def === undefined)
    return { kind: "one", outcome: await runDefinition(exported, o) };
  const runs = Object.entries(def.targets)
    .filter(([name]) => o.only?.includes(name) ?? true)
    .map(([name, target]) => targetRun(def, { name, target }, o));
  return { kind: "targets", ends: await eachTarget(runs, o) };
}

/** One target's run: started once, held where its runs would begin. */
interface TargetRun {
  readonly name: string;
  readonly label: string;
  readonly start: (gate: Gate, print: Printer) => Promise<EvalOutcome>;
}

type Gate = () => Promise<string | undefined>;

/** The run of `def` on one target, under its own label, harness and lock. */
function targetRun(
  def: KitEvalDefinition,
  { name, target }: { readonly name: string; readonly target: EvalTarget },
  o: EvalRunOptions,
): TargetRun {
  const label = `${o.label}${KEY_MARK}${name}`;
  const { name: ownName, ...on } = defOn(def, target);
  const { harness } = target;
  return {
    name,
    label,
    start: (gate, print) =>
      runDefinition(on, {
        ...o,
        ...lockOf(ownName ?? o.lockName, o.lockFile, name),
        adapter: harnessParts(harness).adapter,
        target: { name, harness },
        label,
        gate,
        print,
      }),
  };
}

/** The lock of the target `target`, beside the one its eval would keep without targets. */
function lockOf(
  name: string | undefined,
  file: string | undefined,
  target: string,
): Pick<RunDefinitionOptions, "lockName" | "lockFile"> {
  if (name === undefined) return {};
  const id = targetLockId(
    { name, ...(file === undefined ? {} : { file }) },
    target,
  );
  return { lockName: id.name, lockFile: id.file };
}

/** Why no target runs whatever each one's plan says, or undefined. */
const chosenWhy = ({ chosen }: EvalRunOptions): string | undefined =>
  chosen === undefined
    ? undefined
    : `the eval names its harnesses in targets, so ${chosen} would change nothing: drop it`;

/** Plan every target, then run the ones that wait, one after another. */
async function eachTarget(
  runs: readonly TargetRun[],
  o: EvalRunOptions,
): Promise<readonly TargetEnd[]> {
  const unwanted = chosenWhy(o);
  if (unwanted !== undefined) return refusedAll(runs, unwanted, o);
  const held = await inOrder(runs, (r) => planned(r, o.print));
  const stopped = held.find(blocks);
  const why =
    stopped === undefined
      ? undefined
      : `not started: the target "${stopped.name}" could not run`;
  return inOrder(held, async (h) => ({
    name: h.name,
    outcome: await h.finish(why),
  }));
}

/** Every target refused for one reason, said once. */
function refusedAll(
  runs: readonly TargetRun[],
  why: string,
  { print, label }: EvalRunOptions,
): readonly TargetEnd[] {
  const message = `✗ ${label}: ${why}`;
  print.notify(logLine(message));
  return runs.map(({ name }) => ({
    name,
    outcome: { kind: "refused", message },
  }));
}

/** `f` of each item, one after another. */
const inOrder = <T, U>(
  items: readonly T[],
  f: (item: T) => Promise<U>,
): Promise<readonly U[]> =>
  items.reduce<Promise<readonly U[]>>(
    async (before, item) => [...(await before), await f(item)],
    Promise.resolve([]),
  );

/** A target whose plan is known: how it ended before any run, or that it waits to start. */
interface Held {
  readonly name: string;
  /** How it ended without a run; undefined while it waits. */
  readonly early: EvalOutcome | undefined;
  /** Let it run, or tell it why not, and give its end. */
  readonly finish: (why: string | undefined) => Promise<EvalOutcome>;
}

/** Whether `h` ended before its runs in a way that keeps the others from theirs. */
const blocks = ({ early }: Held): boolean =>
  early?.kind === "refused" || early?.kind === "failed";

/** Start one target and wait until it ends or stands before its first run. */
async function planned(run: TargetRun, print: Printer): Promise<Held> {
  const kept = keptPrinter(print);
  const at = await firstStop(run, kept.printer);
  return {
    name: run.name,
    early: at.kind === "ended" ? at.outcome : undefined,
    finish: (why) => {
      print.say(`\n▶ ${run.label}`);
      kept.release();
      return at.kind === "ended" ? Promise.resolve(at.outcome) : at.finish(why);
    },
  };
}

/** Where a started target first stopped: at its end, or before its first run. */
type FirstStop =
  | { readonly kind: "ended"; readonly outcome: EvalOutcome }
  | {
      readonly kind: "waiting";
      /** Let it run, or say why not, and give its end. */
      readonly finish: (why: string | undefined) => Promise<EvalOutcome>;
    };

/**
 * Start `run` and wait for its first stop. The end comes wrapped in the stop's
 * own promise, so a run that reaches its gate at once is still seen.
 */
const firstStop = (run: TargetRun, print: Printer): Promise<FirstStop> =>
  new Promise((stop, fail) => {
    const ended: Promise<EvalOutcome> = run.start(
      () =>
        new Promise((open) => {
          stop({
            kind: "waiting",
            finish: (why) => {
              open(why);
              return ended;
            },
          });
        }),
      print,
    );
    ended.then((outcome) => {
      stop({ kind: "ended", outcome });
    }, fail);
  });

/** What each kept printer holds back, by its key; gone once it is released. */
const HELD = new WeakMap<object, readonly (() => void)[]>();

/** Do `line` now, or hold it back while `key` is kept. */
function later(key: object, line: () => void): void {
  const held = HELD.get(key);
  if (held === undefined) line();
  else HELD.set(key, [...held, line]);
}

/** Do what `key` held back, in order, and hold nothing more. */
function release(key: object): void {
  const held = HELD.get(key) ?? [];
  HELD.delete(key);
  held.forEach((line) => {
    line();
  });
}

/**
 * `print`, held back until `release`: a target's lines come out under its own
 * heading, not between the plans of the others.
 */
function keptPrinter(print: Printer): {
  readonly printer: Printer;
  readonly release: () => void;
} {
  const key = {};
  HELD.set(key, []);
  return {
    printer: {
      say: (text) => {
        later(key, () => {
          print.say(text);
        });
      },
      notify: (notice) => {
        later(key, () => {
          print.notify(notice);
        });
      },
    },
    release: () => {
      release(key);
    },
  };
}
