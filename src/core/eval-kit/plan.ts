/**
 * PLAN: the cases, and one decoded request per case, before any run starts.
 *
 * Everything that can be refused without spending is refused here: a task
 * result that is not a `RunRequest` (unknown keys included), a case the engine
 * cannot copy (it holds a function), requests some of which name their harness
 * and some of which do not, or name one the eval does not run on, a
 * `check.skill` name in the scorer's key that no planned run loads (a check
 * that can never match reads every run as "did not fire"), and a request that cannot run as resolved on the harness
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
import { definedOnly } from "../agent-setup.js";
import { isHarness } from "../harness-value.js";
import { homeRefusal } from "../run-home.js";
import { noDiskIO, refusalAt } from "../spec-field.js";
import type { EvalDef } from "./def.js";
import {
  misplaced,
  missingCapability,
  resolvedOn,
  uncountedCap,
  type PlanTarget,
} from "./plan-target.js";
import type { PlannedRequest } from "./planned-request.js";
import { asyncRefusal } from "./sync-only.js";
import { skillNamed, type LoadedSkill } from "./loaded-skills.js";
import { movedFieldWhy } from "./moved-fields.js";
import { RunRequestSchema, type RunRequest } from "./run.js";
import type { InputReader } from "./samples.js";
import { schemaWhy } from "./told.js";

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

const isObject = (x: unknown): x is object =>
  typeof x === "object" && x !== null;

type Decoded = { readonly request: RunRequest } | { readonly why: string };

/** What `task` returned, read as a request: a field written as `undefined` is one that is absent. */
function requestOf(returned: unknown, i: number): Decoded {
  const lead = `case ${String(i)}: the task's result is not a RunRequest:`;
  const raw = isObject(returned) ? definedOnly(returned) : returned;
  const moved = isObject(raw) ? movedFieldWhy(raw) : undefined;
  if (moved !== undefined) return { why: `${lead} ${moved}` };
  const r = decodeRequest(raw);
  return r._tag === "Success"
    ? { request: r.value }
    : { why: `${lead} ${schemaWhy(r.cause)}` };
}

/** The scorer key's `check.skill` ids (`{ kind: "skill", id }`), at any depth. */
export function skillRefs(key: unknown): readonly string[] {
  if (typeof key !== "object" || key === null) return [];
  const own: readonly unknown[] =
    Reflect.get(key, "kind") === "skill" ? [Reflect.get(key, "id")] : [];
  const ids = own.filter((id): id is string => typeof id === "string");
  return [...ids, ...Object.values(key).flatMap(skillRefs)];
}

/** Why `word` names no one skill of the planned runs, each run's own listed in `runs`, or undefined. */
function wordWhy(
  word: string,
  runs: readonly (readonly LoadedSkill[])[],
): string | undefined {
  const named = runs.map((loaded) => skillNamed(word, loaded));
  const several = named.find((n) => n.kind === "several");
  if (several !== undefined) return several.why;
  if (named.some((n) => n.kind === "one")) return undefined;
  const ids = [...new Set(runs.flatMap((loaded) => loaded.map((s) => s.id)))];
  return `it names no skill the planned runs load (${ids.join(", ") || "none"}): a check that can never match reads every run as "did not fire"`;
}

/** Why a skill the scorer checks is no one skill the planned runs load, or undefined. */
export function skillNotLoaded(
  key: unknown,
  runs: readonly (readonly LoadedSkill[])[],
): string | undefined {
  return skillRefs(key)
    .map((word) => ({ word, why: wordWhy(word, runs) }))
    .flatMap(({ word, why }) =>
      why === undefined
        ? []
        : [`the score checks check.skill(${JSON.stringify(word)}): ${why}`],
    )
    .at(0);
}

/** The skills each planned run loads, or why a setup's cannot be read or told apart. */
function loadedBy(
  requests: readonly RunRequest[],
  io: InputReader,
):
  | { readonly runs: readonly (readonly LoadedSkill[])[] }
  | { readonly why: string } {
  try {
    return { runs: requests.map((r) => io.skills(r)) };
  } catch (e) {
    return { why: e instanceof Error ? e.message : String(e) };
  }
}

/** Cases are plain data: no directory is ever read while encoding one. */
const NO_DIRS: SpecIO = noDiskIO("a case");

const CASES = vocab.list(vocab.data());

/** Where `x` holds a harness value, or undefined. */
function harnessAt(x: unknown, path: string): string | undefined {
  if (isHarness(x)) return path;
  if (typeof x !== "object" || x === null) return undefined;
  return Object.entries(x)
    .map(([k, v]) => harnessAt(v, `${path}.${k}`))
    .find((at) => at !== undefined);
}

/** Why a case is not plain data, `why` being the encoder's words. */
function caseWhy(cases: readonly unknown[], why: string): string {
  const at = harnessAt(cases, "cases");
  return at === undefined
    ? `a case is not plain data: ${why} (a case holds strings, finite numbers, booleans, null, regular expressions, and lists and records of them)`
    : `${at} is a harness, and a case is plain data: keep a name in the case, and look the harness up in task`;
}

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
            why: caseWhy(cases, specRefusalText(r)),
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
  const bad = decoded.find((r) => "why" in r);
  if (bad !== undefined && "why" in bad) return bad;
  return { requests: decoded.flatMap((r) => ("why" in r ? [] : r.request)) };
}

/** Why the planned requests cannot be scored as `def` scores them on `target`, or undefined. */
const unscorable = <C, V, R>(
  def: EvalDef<C, V, R>,
  runs: readonly (readonly LoadedSkill[])[],
  target: PlanTarget,
): string | undefined =>
  skillNotLoaded(def.score.meta?.key, runs) ??
  missingCapability(def, target) ??
  uncountedCap(def, target) ??
  homeRefusal(def.env, target);

/** The first reason `requests` cannot run or be scored as `def` says on `target`, or undefined. */
function refusedPlan<C, V, R>(
  def: EvalDef<C, V, R>,
  at: { readonly requests: readonly RunRequest[]; readonly io: InputReader },
  target: PlanTarget,
): string | undefined {
  const why = misplaced(def, at.requests, target);
  if (why !== undefined) return why;
  const loaded = loadedBy(at.requests, at.io);
  return "why" in loaded ? loaded.why : unscorable(def, loaded.runs, target);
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
  const why = refusedPlan(def, { requests: r.requests, io }, target);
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
