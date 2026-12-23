/**
 * PLAN: the cases, and one decoded request per case, before any run starts.
 *
 * Everything that can be refused without spending is refused here: a task
 * result that is not a `RunRequest` (unknown keys included), a case the engine
 * cannot copy (it holds a function), a `check.skill` id in the scorer's key
 * that no planned plugin loads (a check that can never match reads every run as
 * "did not fire"), and a request that cannot run as resolved on the harness
 * (`./resolve.ts`: a field the harness does not take), a
 * piece whose `requires` names a capability the harness does not offer,
 * a `maxCostUsd` on a harness that reports no cost for a run, and an
 * `env.home` on a harness whose agent reads another home.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  encodeSpecValue,
  specRefusalText,
  vocab,
  type SpecIO,
} from "../spec-encode.js";
import { homeRefusal } from "../run-home.js";
import { noDiskIO, refusalAt } from "../spec-field.js";
import type { EvalCapability, HarnessLiveDriver } from "../live-driver.js";
import { schemaWhy, type EvalDef } from "./def.js";
import type { ResolveTarget } from "./field-support.js";
import type { PlannedRequest } from "./request-mode.js";
import { resolveRequest } from "./resolve.js";
import { asyncRefusal } from "./sync-only.js";
import { pluginsOf, RunRequestSchema, type RunRequest } from "./run.js";
import type { InputReader } from "./samples.js";

/** The runs an eval plans: its cases and one request each. */
export interface Plan<C> {
  readonly cases: readonly C[];
  readonly requests: readonly PlannedRequest[];
  readonly trials: number;
}

/** A plan, or why there is none. */
export type Planned<C> = { readonly plan: Plan<C> } | { readonly why: string };

const decodeRequest = Schema.decodeUnknownExit(RunRequestSchema, {
  onExcessProperty: "error",
});

function requestOf(returned: unknown, i: number): RunRequest | string {
  const r = decodeRequest(returned);
  return r._tag === "Success"
    ? r.value
    : `case ${String(i)}: the task's result is not a RunRequest: ${schemaWhy(r.cause)}`;
}

/** The scorer key's `check.skill` ids (`{ kind: "skill", id }`), at any depth. */
export function skillRefs(key: unknown): readonly string[] {
  if (typeof key !== "object" || key === null) return [];
  const own: readonly unknown[] =
    Reflect.get(key, "kind") === "skill" ? [Reflect.get(key, "id")] : [];
  const ids = own.filter((id): id is string => typeof id === "string");
  return [...ids, ...Object.values(key).flatMap(skillRefs)];
}

/** Why a skill id the scorer checks names no skill the planned runs load, or undefined. */
export function skillNotLoaded(
  key: unknown,
  requests: readonly RunRequest[],
  io: InputReader,
): string | undefined {
  const ids = skillRefs(key);
  if (ids.length === 0) return undefined;
  const plugins = [...new Set(requests.flatMap(pluginsOf))];
  const loaded = plugins.flatMap((p) => io.skillIds(p));
  const bad = ids.find((id) => !loaded.includes(id));
  return bad === undefined
    ? undefined
    : `the score checks check.skill("${bad}"), which names no skill the planned runs load (${loaded.join(", ") || "none"}): a check that can never match reads every run as "did not fire"`;
}

/** Cases are plain data: no directory is ever read while encoding one. */
const NO_DIRS: SpecIO = noDiskIO("a case");

const CASES = vocab.list(vocab.data());

/**
 * The cases, copied, or why one is not plain data. Read by the lock's one
 * encoder, so a case the lock could not hash faithfully never reaches a run.
 */
const copied = <C>(
  cases: readonly C[],
): { readonly cases: readonly C[] } | { readonly why: string } =>
  cases instanceof Promise
    ? { why: asyncRefusal("cases") }
    : Result.match(
        Result.mapError(encodeSpecValue(CASES, cases, NO_DIRS), (r) =>
          refusalAt(r, "cases"),
        ),
        {
          onSuccess: () => ({ cases: structuredClone(cases) }),
          onFailure: (r) => ({
            why: `a case is not plain data: ${specRefusalText(r)} (a case holds strings, finite numbers, booleans, null, regular expressions, and lists and records of them)`,
          }),
        },
      );

function requestsOf<C>(
  cases: readonly C[],
  task: (c: C) => unknown,
): { readonly requests: readonly RunRequest[] } | { readonly why: string } {
  const returned = cases.map(task);
  const pending = returned.findIndex((r) => r instanceof Promise);
  if (pending >= 0)
    return { why: `case ${String(pending)}: ${asyncRefusal("task")}` };
  const decoded = returned.map(requestOf);
  const bad = decoded.find((r): r is string => typeof r === "string");
  if (bad !== undefined) return { why: bad };
  return {
    requests: decoded.filter((r): r is RunRequest => typeof r !== "string"),
  };
}

/** The harness a plan is resolved for: its name, what it fills a request with, what it can observe. */
export interface PlanTarget extends ResolveTarget {
  readonly capabilities?: readonly EvalCapability[];
  /** Whether a run reports its USD cost; absent: not known before a run. */
  readonly costUsd?: NonNullable<HarnessLiveDriver["costUsd"]>;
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

/** Why the planned requests cannot be scored as `def` scores them on `target`, or undefined. */
const unscorable = <C, V, R>(
  def: EvalDef<C, V, R>,
  runs: { readonly requests: readonly RunRequest[]; readonly io: InputReader },
  target: PlanTarget,
): string | undefined =>
  skillNotLoaded(def.score.meta?.key, runs.requests, runs.io) ??
  missingCapability(def, target) ??
  uncountedCap(def, target) ??
  homeRefusal(def.env, target);

/** The requests as they will run on `target`, or why one cannot. */
function resolvedOn<C, V, R>(
  requests: readonly RunRequest[],
  def: EvalDef<C, V, R>,
  target: PlanTarget,
): { readonly requests: readonly PlannedRequest[] } | { readonly why: string } {
  const resolved = requests.map((r) => resolveRequest(r, def, target));
  const bad = resolved.find((r) => "why" in r);
  if (bad !== undefined && "why" in bad) return bad;
  return { requests: resolved.flatMap((r) => ("why" in r ? [] : [r])) };
}

/** Plan `def`: its cases (copied), their requests (decoded and resolved), every refusal before a run. */
export function plan<C, V, R>(
  def: EvalDef<C, V, R>,
  io: InputReader,
  target: PlanTarget,
): Planned<C> {
  const copy = copied(def.cases(io));
  if ("why" in copy) return copy;
  const r = requestsOf(copy.cases, (c: C) => def.task(c, io));
  if ("why" in r) return r;
  const why = unscorable(def, { requests: r.requests, io }, target);
  if (why !== undefined) return { why };
  const resolved = resolvedOn(r.requests, def, target);
  if ("why" in resolved) return resolved;
  return {
    plan: {
      cases: copy.cases,
      requests: resolved.requests,
      trials: def.trials,
    },
  };
}
