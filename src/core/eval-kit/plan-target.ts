/**
 * WHERE an eval's runs go: the harness each planned request names, and what
 * that harness can observe, cap and take. A request whose harness is not the
 * one the eval was started on is refused here, before any run.
 *
 * Pure.
 */
import * as R from "remeda";
import type { EvalCapability, HarnessLiveDriver } from "../live-driver.js";
import type { EvalDef } from "./def.js";
import type { ResolveTarget } from "./field-support.js";
import type { PlannedRequest } from "./planned-request.js";
import { resolveRequest } from "./resolve.js";
import type { RunRequest } from "./run.js";
import { beside, type NamedTarget } from "./targets.js";

/** The harness a plan is resolved for: its name, what it fills a request with, what it can observe. */
export interface PlanTarget extends ResolveTarget {
  readonly capabilities?: readonly EvalCapability[];
  /** Whether a run reports its USD cost; absent: not known before a run. */
  readonly costUsd?: NonNullable<HarnessLiveDriver["costUsd"]>;
  /** The eval's target the plan is for; absent: the eval names none. */
  readonly named?: NamedTarget;
}

/**
 * Why `def`'s `maxCostUsd` cannot hold on `target`, or undefined: a harness
 * that reports no USD cost for a run gives the cap nothing to count, so every
 * run would start whatever it spent.
 */
export function uncountedCap<C, V, R>(
  def: EvalDef<C, V, R>,
  target: PlanTarget,
): string | undefined {
  const cost = target.costUsd;
  if (def.maxCostUsd === undefined) return undefined;
  if (cost?.kind !== "unreported") return undefined;
  return `maxCostUsd: the ${target.harness} harness reports no USD cost for a run (${cost.why}), so the cap could count nothing: drop maxCostUsd, and bound the spend with fewer cases or trials`;
}

/**
 * Why a piece of `def` requires a capability `target` does not offer, or
 * undefined. A scorer that needs WHICH skill fired, run on a harness that can
 * only infer it, would score every run on a guess, so it never starts.
 */
export function missingCapability<C, V, R>(
  def: EvalDef<C, V, R>,
  target: PlanTarget,
): string | undefined {
  const offered = target.capabilities;
  if (offered === undefined) return undefined;
  const lacking = [def.score.meta, def.report.meta]
    .flatMap((meta) =>
      (meta?.requires ?? [])
        .filter((c) => !offered.includes(c))
        .map((c) => ({ id: meta?.id ?? "a piece", c })),
    )
    .at(0);
  return lacking === undefined
    ? undefined
    : `${lacking.id} requires "${lacking.c}", which the ${target.harness} harness does not offer (it offers ${offered.join(", ") || "none"}): its results there would be guesses`;
}

/** The case numbers and harness names of `requests`, for a refusal. */
const namesOf = (requests: readonly RunRequest[]) =>
  requests.map((r, i) => ({ at: `case ${String(i)}`, name: r.harness?.name }));

/**
 * Why `requests` do not agree on naming their harness, or undefined. A run
 * that names none goes to the harness the eval is started on, so beside one
 * that names its own, what is compared would depend on the command line.
 */
function mixedHarnesses(requests: readonly RunRequest[]): string | undefined {
  const [named, unnamed] = R.partition(
    namesOf(requests),
    (r) => r.name !== undefined,
  );
  const one = named.at(0);
  const none = unnamed.at(0);
  if (one === undefined || none === undefined) return undefined;
  return `${one.at} names its harness (${String(one.name)}) and ${none.at} names none, so that one would run on whichever harness the eval is started on: name the harness in every run, or in none`;
}

/** The harness names `requests` give, each once. */
const harnessNames = (requests: readonly RunRequest[]): readonly string[] => [
  ...new Set(namesOf(requests).flatMap((r) => r.name ?? [])),
];

/**
 * Why the eval's own `model` or `effort` cannot stand for runs on several
 * harnesses, or undefined: each harness has its own names for them.
 */
function sharedChoice(
  def: Pick<EvalDef<never, never, never>, "model" | "effort">,
  requests: readonly RunRequest[],
): string | undefined {
  const names = harnessNames(requests);
  const field = (["model", "effort"] as const).find(
    (f) => def[f] !== undefined && requests.some((r) => r[f] === undefined),
  );
  return names.length < 2 || field === undefined
    ? undefined
    : `${field}: the eval names ${JSON.stringify(def[field])} for runs on ${names.join(" and ")}, and each harness has its own: name the ${field} in each arm`;
}

/**
 * The target `request` runs on, or why there is none: the ONE place a
 * request's harness picks where it goes. A plan has one target, the harness
 * the eval was started on or the one of its `targets` it is planned for; a
 * request may name the first, and with `targets` none ({@link beside}).
 */
const targetOf = (
  request: RunRequest,
  target: PlanTarget,
): PlanTarget | { readonly why: string } => {
  const name = request.harness?.name;
  return name === undefined || name === target.harness
    ? target
    : {
        why: `the run names the ${name} harness, and the eval was started on ${target.harness}: start it on ${name}, or leave harness out of the request`,
      };
};

/** Why the requests cannot go to the harnesses they name, or undefined. */
export const misplaced = (
  def: Pick<EvalDef<never, never, never>, "model" | "effort">,
  requests: readonly RunRequest[],
  target: PlanTarget,
): string | undefined =>
  (target.named === undefined
    ? undefined
    : beside(requests, target.named.name)) ??
  mixedHarnesses(requests) ??
  sharedChoice(def, requests) ??
  requests
    .map((r) => targetOf(r, target))
    .flatMap((t) => ("why" in t ? [t.why] : []))
    .at(0);

/** `request` with the harness value of the target it is planned for, options included. */
const onTarget = (request: RunRequest, { named }: PlanTarget): RunRequest =>
  named === undefined ? request : { ...request, harness: named.harness };

/** The requests as they will run on `target`, or why one cannot. */
export function resolvedOn<C, V, R>(
  requests: readonly RunRequest[],
  def: EvalDef<C, V, R>,
  target: PlanTarget,
): { readonly requests: readonly PlannedRequest[] } | { readonly why: string } {
  const resolved = requests.map((r) => {
    const on = targetOf(r, target);
    return "why" in on ? on : resolveRequest(onTarget(r, target), def, on);
  });
  const bad = resolved.find((r) => "why" in r);
  if (bad !== undefined && "why" in bad) return bad;
  return { requests: resolved.flatMap((r) => ("why" in r ? [] : [r])) };
}
