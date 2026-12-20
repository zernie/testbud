/**
 * Which model served a run, read off what its parser reported, and whether
 * that model CHANGED within one eval.
 *
 * A run's parser may report `experimental_servedModel`: the ids that answered
 * the run's main-agent turns. A parser that leaves it out says nothing, which
 * reads here as `unreported` naming the harness, so every reader below sees
 * one shape and never treats "the parser said nothing" as "the model matched".
 *
 * THE RULE COMPARES SERVED IDS WITH SERVED IDS, never with the request. The
 * id a harness was asked for and the id the endpoint answered under are two
 * spellings of different things (an alias, a dated snapshot, a provider's
 * id), so comparing them would stop a clean run. A run is substituted when
 * two ids answered its own turns, or when the id that answered it is not the
 * one that answered this eval's first run under the same requested model.
 * The realistic cause is a usage cap or a fallback model switching models
 * mid-eval. A switch made before the eval's first run is not seen here: the
 * eval lock shows it beside what was requested.
 *
 * Pure but for the watch, which is one eval's memory of its first served ids.
 */
import * as R from "remeda";

import type { ReportedModelRun, ServedModel } from "./eval-driver.js";
import { type Reported, unreported } from "./reported.js";
import {
  tallyServed,
  type ServedRun,
  type ServedTally,
} from "./served-tally.js";

/** Why a run whose parser left the field out has no served model. */
export const NO_SERVED_FIELD = "the parser reports no served model";

/**
 * The served model `run`'s parser reported, or `unreported` for `harness`
 * (the driver's parser, when it names no harness) when it reported none.
 */
export function servedOf(
  run: Pick<ReportedModelRun, "experimental_servedModel">,
  harness: string | undefined,
): Reported<ServedModel> {
  return (
    run.experimental_servedModel ??
    unreported<ServedModel>(
      harness ?? "the eval driver's parser",
      NO_SERVED_FIELD,
    )
  );
}

/** Where a run's output came from: a run made now, or the run cache. */
export type ServedSource = "live" | "cached";

/** The first id that served an eval's runs under one requested model. */
interface FirstServed {
  readonly model: string;
  readonly source: ServedSource;
}

/**
 * One eval's memory of the first id that served its runs, per requested
 * model: a key into this module's own table, made once per eval
 * (`servedWatch`) and handed to every run's loss check, so a cached run and
 * a live run are compared like two live ones.
 */
export interface ServedWatch {
  readonly kind: "served-watch";
}

/** Each watch's first served id per request, replaced whole on each first. */
const FIRSTS = new WeakMap<ServedWatch, ReadonlyMap<string, FirstServed>>();

/** A fresh watch: one per eval. */
export const servedWatch = (): ServedWatch => ({ kind: "served-watch" });

/** The first id `watch` saw under `key`, remembering `seen` when there is none. */
function firstUnder(
  watch: ServedWatch,
  key: string,
  seen: FirstServed,
): FirstServed {
  const firsts = FIRSTS.get(watch) ?? new Map<string, FirstServed>();
  const known = firsts.get(key);
  if (known !== undefined) return known;
  FIRSTS.set(watch, new Map([...firsts, [key, seen]]));
  return seen;
}

/** A run's place in its eval, for the drift check: the watch, its request, its source. */
export interface ServedCheck {
  readonly kind: "watched";
  readonly watch: ServedWatch;
  /** The model the run was asked to use; undefined when the harness picked. */
  readonly requested: string | undefined;
  readonly source: ServedSource;
}

/**
 * A run that belongs to no eval, so nothing watches which model served the
 * runs before it: only the run itself is read. `why` names the reason, so a
 * caller that has no watch says so rather than forgetting to pass one.
 */
export interface NoWatch {
  readonly kind: "no-watch";
  readonly why: string;
}

/** A run with no eval to watch, for the reason `why`. */
export const noWatch = (why: string): NoWatch => ({ kind: "no-watch", why });

/** Where a run sits for the drift check: watched in its eval, or in none. */
export type ServedScope = ServedCheck | NoWatch;

/** The watch's key for a request: the harness's own pick has one of its own. */
const keyOf = (requested: string | undefined): string =>
  requested === undefined ? "" : `model:${requested}`;

/** What a request is called in a sentence. */
const requestName = (requested: string | undefined): string =>
  requested === undefined ? "the harness's default model" : `"${requested}"`;

/** Why a run whose served id moved off the eval's first is lost. */
function driftWhy(first: FirstServed, now: string, check: ServedCheck): string {
  if (first.source !== check.source)
    return `${first.source} runs served ${first.model}, ${check.source} runs ${now}: clear the run cache or run with cache off`;
  return `${now} answered this run, but ${first.model} answered this eval's earlier runs under ${requestName(check.requested)}: the served model changed mid-eval (a usage cap or a fallback model), so the runs would not measure one model`;
}

/**
 * Why `served` makes its run no evidence, or null: two ids answered its own
 * turns, or the id that answered it is not the eval's first under the same
 * request (`scope`; a run with no watch is read alone). An unreported
 * served model is never a substitution: the harness cannot tell.
 */
export function substitution(
  served: Reported<ServedModel>,
  scope: ServedScope,
): string | null {
  if (served.state !== "reported") return null;
  const [model, ...others] = R.map(served.value.answered, (id) => id.model);
  if (others.length > 0)
    return `more than one model answered this run's turns (${[model, ...others].join(", ")}), so it measured none of them`;
  if (scope.kind === "no-watch") return null;
  const first = firstUnder(scope.watch, keyOf(scope.requested), {
    model,
    source: scope.source,
  });
  return first.model === model ? null : driftWhy(first, model, scope);
}

/** A run lost to a model other than its eval's: the run-loss rule's shape. */
export interface ServedLoss {
  readonly cause: { readonly kind: "model-substituted" };
  readonly why: string;
}

/**
 * Why a completed run, read by its parser as `parsed`, was answered by a
 * model other than its eval's, or null (`substitution`). A parser that
 * reports no served model can never say so. A run kept is noted on its
 * eval's watch, for the served tally a run port keeps (`servedLedger`).
 */
export function servedLoss(
  parsed: Pick<ReportedModelRun, "experimental_servedModel">,
  scope: ServedScope,
): ServedLoss | null {
  const served = servedOf(parsed, undefined);
  const why = substitution(served, scope);
  if (why !== null)
    return {
      cause: { kind: "model-substituted" },
      why: `${why}. The eval stops`,
    };
  if (scope.kind === "watched") noteServed(scope, served);
  return null;
}

/** A live run's place in its eval: `watch`, under `requested`. */
export const liveCheck = (
  watch: ServedWatch,
  requested: string | undefined,
): ServedCheck => ({ kind: "watched", watch, requested, source: "live" });

/** Each watch's finished runs, replaced whole on each note. */
const NOTED = new WeakMap<ServedWatch, readonly ServedRun[]>();

/** Remember that a run of `check`'s eval was kept, served by `served`. */
function noteServed(check: ServedCheck, served: Reported<ServedModel>): void {
  const noted = NOTED.get(check.watch) ?? [];
  NOTED.set(check.watch, [...noted, { requested: check.requested, served }]);
}

/** One eval's memory of its served models, as a run port holds it. */
export interface ServedLedger {
  readonly kind: "served-ledger";
  /** A live run's place in the eval, under `requested`. */
  readonly check: (requested: string | undefined) => ServedCheck;
  /** Which model served the runs noted so far (`noteServed`). */
  readonly tally: () => ServedTally;
}

/** A fresh ledger: one per eval. */
export function servedLedger(): ServedLedger {
  const watch = servedWatch();
  return {
    kind: "served-ledger",
    check: (requested) => liveCheck(watch, requested),
    tally: () => tallyServed(NOTED.get(watch) ?? []),
  };
}

/**
 * Where a live run under `requested` sits: in the eval `served` keeps, or in
 * none, for the reason it names.
 */
export const scopeOf = (
  served: ServedLedger | NoWatch,
  requested: string | undefined,
): ServedScope =>
  served.kind === "no-watch" ? served : served.check(requested);

/** The brand only `keptRun` can write: this module never exports it. */
const KEPT: unique symbol = Symbol("kept-run");

/**
 * Proof that the loss rule read a run and did not lose it to another model:
 * what a run cache takes before it records the run. Only `keptRun` makes one,
 * so a run lost as model-substituted can never be handed to the cache.
 */
export interface KeptRun {
  readonly [KEPT]: "kept";
}

/**
 * A run's classification as a `KeptRun`, or null when it was lost as
 * model-substituted, which must never replay into a later eval.
 */
export function keptRun(
  classified:
    | { readonly kind: "finished" }
    | { readonly kind: "lost"; readonly cause: { readonly kind: string } },
): KeptRun | null {
  return classified.kind === "lost" &&
    classified.cause.kind === "model-substituted"
    ? null
    : { [KEPT]: "kept" };
}
