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
import type { ReportedModelRun, ServedModel } from "./eval-driver.js";
import { type Reported, unreported } from "./reported.js";

/** Why a run whose parser left the field out has no served model. */
export const NO_SERVED_FIELD = "the parser reports no served model";

/**
 * The served model `run`'s parser reported, or `unreported` for `harness`
 * when it reported none.
 */
export function servedOf(
  run: Pick<ReportedModelRun, "experimental_servedModel">,
  harness: string,
): Reported<ServedModel> {
  return (
    run.experimental_servedModel ??
    unreported<ServedModel>(harness, NO_SERVED_FIELD)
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
  readonly watch: ServedWatch;
  /** The model the run was asked to use; undefined when the harness picked. */
  readonly requested: string | undefined;
  readonly source: ServedSource;
}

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
 * request (`check`; without one, only the run itself is read). An unreported
 * served model is never a substitution: the harness cannot tell.
 */
export function substitution(
  served: Reported<ServedModel>,
  check?: ServedCheck,
): string | null {
  if (served.state !== "reported") return null;
  const [model, ...others] = served.value.answered;
  if (others.length > 0)
    return `more than one model answered this run's turns (${served.value.answered.join(", ")}), so it measured none of them`;
  if (check === undefined) return null;
  const first = firstUnder(check.watch, keyOf(check.requested), {
    model,
    source: check.source,
  });
  return first.model === model ? null : driftWhy(first, model, check);
}

/** A run lost to a model other than its eval's: the run-loss rule's shape. */
export interface ServedLoss {
  readonly cause: { readonly kind: "model-substituted" };
  readonly why: string;
}

/**
 * Why a completed run, read by its parser as `parsed`, was answered by a
 * model other than its eval's, or null (`substitution`). A parser that
 * reports no served model can never say so.
 */
export function servedLoss(
  parsed: Pick<ReportedModelRun, "experimental_servedModel">,
  check: ServedCheck | undefined,
): ServedLoss | null {
  const served = parsed.experimental_servedModel;
  const why = served === undefined ? null : substitution(served, check);
  return why === null
    ? null
    : { cause: { kind: "model-substituted" }, why: `${why}. The eval stops` };
}

/** A live run's place in its eval: `watch`, under `requested`. */
export const liveCheck = (
  watch: ServedWatch,
  requested: string | undefined,
): ServedCheck => ({ watch, requested, source: "live" });
