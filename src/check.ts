/**
 * `testbud/check` — the declarative check vocabulary (Phase 0 of the testing-API
 * revamp; see `research/testing-api-design.md`).
 *
 * A **check** is *data*, not a throwing assertion: a small object that knows how
 * to `eval` itself against a result and how to `toJSON`. One vocabulary, evaluated
 * two ways downstream — strict (`expect`, throws on first fail) for the
 * deterministic tiers, and scored (0–1 across trials) for evals — so
 * `tool("Bash")` reads as pass/fail on one run AND as a rate across many. Because
 * a check serializes, JSON/JUnit/baseline output and a promptfoo bridge fall out
 * for free.
 *
 * Pure + model-free: every check is fully unit-testable without a `claude`
 * subprocess. Checks over an agent run (a harness test's {@link Trace} or an
 * eval's {@link Run}) and checks over a {@link HookRunResult} (the hook
 * decision shape, from `runHook`) are distinguished at the type level, so
 * `expect(result, checks)` only accepts checks that match the result.
 *
 * A check over an agent run never reads the run: it names the one fact it
 * asks for (`src/core/run-facts.ts`) and judges that fact's value, so the two
 * kinds of run cannot give it two shapes of one thing. A fact the run did not
 * capture is "cannot tell" before the check's own rule is asked.
 */
import type {
  Trace,
  ToolCall,
  HookFire,
  SubagentTrace,
} from "./harness-test.js";
import type { HookRunResult, EgressAttempt } from "./run-hook.js";
import type { CheckJSON } from "./core/eval-report.js";
import { callOutcome } from "./core/call-outcome.js";
import type { Run } from "./core/eval-kit/run.js";
import type { SkillFire } from "./core/harness-driver.js";
import {
  hooksFact,
  isEvalRun,
  modelRequestsFact,
  outputFact,
  repliesFact,
  skillsFact,
  subagentsFact,
  toolCallsFact,
  toolSetFact,
  traceOfSubagent,
  turnsFact,
  usageFact,
  type AgentRun,
  type RunFact,
} from "./core/run-facts.js";
import { filesLater, filesNow, type LookedUp } from "./core/run-files.js";
import { testOnly } from "./core/test-only-check.js";
import { answersTo, didFire } from "./core/skill-fired.js";
import { parseShellCommand } from "./core/hook-program.js";
import { fireLaunch, launchOf } from "./core/hook-launch.js";
import { CannotTellError, cannotTellWhy } from "./core/cannot-tell-error.js";
import type { CheckResult } from "./core/check-result.js";
import { recordCheck } from "./check-count.js";
import { delivered, egress, type EgressOptions } from "./effect-checks.js";
import type { EvalUsage, RunUsage } from "./core/eval-driver.js";
import { reported, type Reported } from "./core/reported.js";
import {
  parseAgentResult,
  type ParsedAgentResult,
} from "./core/agent-result.js";
import type { OutputContract } from "./core/spec.js";
import { futureArm, known, seal, type Unsealed } from "./core/future.js";
import {
  type ArgMatcher,
  matchesArgs,
  stringifyValue,
  describeArgs,
  serializeArgs,
} from "./arg-match.js";

export type { ArgMatcher };

// ---------------------------------------------------------------------------
// Core types
// ---------------------------------------------------------------------------

// The check outcome and the error a "cannot tell" throws are declared in core,
// so a core runner can tell a lost run from a broken scorer; re-exported here
// so every existing import resolves unchanged.
export type { CheckResult } from "./core/check-result.js";
export { CannotTellError } from "./core/cannot-tell-error.js";

/** The results that did not hold: every verdict but a pass and a "cannot tell", so no later verdict reads as a pass. */
export const failuresOf = (
  results: readonly CheckResult[],
): readonly CheckResult[] =>
  results.filter((r) => r.verdict !== "pass" && r.verdict !== "unknown");

/**
 * Many results read as one, `all` semantics: any `fail` fails, else any
 * `unknown` is unknown, else it passes. The third value is never dropped.
 *
 * @internal
 */
export function allOf(
  results: readonly CheckResult[],
  passed: string,
): CheckResult {
  const failed = failuresOf(results);
  if (failed.length > 0) return no(failed.map((f) => f.message).join("; "));
  const unknown = results.find((r) => r.verdict === "unknown");
  if (unknown !== undefined) return unknown;
  return ok(passed);
}

// A check's serialized form (for JSON/JUnit output, the promptfoo bridge, and
// the `checks` an eval report records). Declared in core beside the report
// that carries it; re-exported here so existing imports resolve unchanged.
export type { CheckJSON } from "./core/eval-report.js";

/**
 * A declarative check over a result of type `T`: an agent run (a harness test's
 * {@link Trace}, an eval's `Run`) or a {@link HookRunResult}.
 *
 * @public
 */
export interface Check<T> {
  /** Discriminator, e.g. `"tool"`, `"skill"`, `"blocked"`. */
  readonly kind: string;
  /** Evaluate this check against a result. Pure. */
  readonly eval: (target: T) => CheckResult;
  /** Serialize to a plain object — `expect`/`measure` use this for reports. */
  toJSON(): CheckJSON;
}

/** Whether `x` is an answer that arrives later. */
const isPromise = (x: unknown): x is PromiseLike<unknown> =>
  typeof x === "object" && x !== null && "then" in x;

/** Refuse an answer that arrives later: a promise is truthy, so it would read as a pass. */
function refuseLater(x: unknown, message: string): void {
  if (!isPromise(x)) return;
  // The refusal is the one report: the promise's own rejection is not a second.
  void Promise.resolve(x).catch(() => undefined);
  throw new TypeError(message);
}

/**
 * One check's answer, now. A check that reads an eval run's files answers
 * through a promise, which no assertion can wait for: the types refuse it,
 * and JavaScript is told where it belongs.
 */
export function evalNow<T>(target: T, check: Check<T>): CheckResult {
  const result = check.eval(target);
  refuseLater(
    result,
    `check.${check.kind} answers through a Promise on an eval's run: score it with passes(check.${check.kind}(...)) from testbud/eval/score, or await its eval()`,
  );
  return result;
}

/** Evaluate every check against a target. Pure — the shared core of `expect`
 * (strict) and `measure` (scored). */
export function evalChecks<T>(
  target: T,
  checks: readonly Check<T>[],
): CheckResult[] {
  return checks.map((c) => evalNow(target, c));
}

/**
 * Strict evaluator (Phase 1): throw if any check fails, collecting **all**
 * failures into one actionable message (Validation-applicative, not
 * short-circuit). The deterministic-tier verdict — use it in `node:test`, or any
 * runner, over a `runHook` / `runHarness` result. `measure` (Phase 3) is the
 * scored counterpart over trials.
 *
 * @public
 */
export function assertChecks<T>(target: T, checks: readonly Check<T>[]): void {
  const results = evalChecks(target, checks);
  const unknown = results.filter((r) => r.verdict === "unknown");
  if (unknown.length > 0) throw new CannotTellError(unknown);
  const failures = failuresOf(results);
  if (failures.length > 0) {
    throw new Error(
      `${String(failures.length)} of ${String(checks.length)} check(s) failed:\n` +
        failures.map((f) => `  ✗ ${f.message}`).join("\n"),
    );
  }
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function ok(message: string): CheckResult {
  return { verdict: "pass", score: 1, message };
}
function no(message: string): CheckResult {
  return { verdict: "fail", score: 0, message };
}
const cannot = (
  message: string,
  facts: { readonly harness: string; readonly why: string },
): CheckResult => ({
  verdict: "unknown",
  message,
  harness: facts.harness,
  why: facts.why,
});

/** A check over one fact of a run. */
interface FactCheck<T, V> {
  readonly kind: string;
  /** The one fact the check asks the run for. */
  readonly reads: RunFact<T, V>;
  /** The question, as "cannot tell <asks>" prints it. */
  readonly asks: string;
  /** The check's rule. It gets the fact's value, never the run. */
  readonly judge: (value: V) => CheckResult;
  readonly toJSON: () => CheckJSON;
}

/** `judge`'s verdict on the fact, or "cannot tell" when the run did not capture it. */
function judged<T, V>(c: FactCheck<T, V>, run: T): CheckResult {
  const got = c.reads.read(run);
  switch (got.state) {
    case "reported":
      return c.judge(got.value);
    case "unreported":
      return cannot(
        `cannot tell ${c.asks}: ${c.reads.noun} not observable on ${got.harness} in this run (${got.why})`,
        got,
      );
    case "~future":
      return futureArm(got);
  }
}

/** A check from the fact it reads and its rule over that fact. */
const factCheck = <T, V>(c: FactCheck<T, V>): Check<T> => ({
  kind: c.kind,
  eval: (run) => judged(c, run),
  toJSON: c.toJSON,
});

/**
 * `Bash(git:*)` → `Bash`. A declaration may carry a restriction; a trace never
 * does, so the two only meet on the base name. Same one-liner as
 * `core/tool-contract.ts` / `core/lethal-trifecta.ts`, kept local because the
 * testing pillar does not otherwise depend on the linting core.
 */
function baseTool(raw: string): string {
  return raw.split("(")[0].trim();
}

function distinctToolNames(calls: readonly ToolCall[]): string {
  const names = [...new Set(calls.map((c) => c.name))];
  return names.length > 0 ? `[${names.join(", ")}]` : "no tools";
}

function truncate(s: string, n = 120): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n)}…` : flat;
}

/**
 * Does `text` match? A RegExp is copied first: with `g` / `y`, `test` advances
 * `lastIndex` on the object it is called on, so reusing the caller's object
 * would miss on its second reply or its second trial.
 */
const matches = (matcher: string | Readonly<RegExp>, text: string): boolean =>
  typeof matcher === "string"
    ? text.includes(matcher)
    : new RegExp(matcher).test(text);

/** A matcher as the report prints it: the string, or the RegExp literal. */
const show = (matcher: string | Readonly<RegExp>): string =>
  typeof matcher === "string" ? matcher : `/${matcher.source}/${matcher.flags}`;

/** A tool/hook name matcher: a string is an exact name, a RegExp is tested. */
type NameMatcher = string | Readonly<RegExp>;

const nameIs = (matcher: NameMatcher, name: string): boolean =>
  typeof matcher === "string"
    ? name === matcher
    : new RegExp(matcher).test(name);

/** A name matcher as a message prints it: `"Bash"` or `/^mcp__/`. */
const showName = (matcher: NameMatcher): string =>
  typeof matcher === "string" ? `"${matcher}"` : show(matcher);

/** A name matcher's serialized fields — the string as before, a RegExp flagged. */
const nameJSON = (
  matcher: NameMatcher,
): { readonly name: string; readonly regex?: true } =>
  typeof matcher === "string"
    ? { name: matcher }
    : { name: show(matcher), regex: true };

/** The tools a run used, with the hint an empty list needs. */
function usedTools(calls: readonly ToolCall[]): string {
  return calls.length > 0
    ? distinctToolNames(calls)
    : "no tools (the run captured no tool call)";
}

/** Why a `{ min, max }` bound cannot mean anything, or null when it can. */
function boundsProblem(opts: {
  readonly min?: number;
  readonly max?: number;
}): string | null {
  const given = [opts.min, opts.max].filter((n) => n !== undefined);
  if (given.length === 0) return "give `min`, `max` or both";
  if (given.some((n) => !Number.isInteger(n) || n < 0))
    return "bounds are whole numbers, 0 or more";
  if (opts.min !== undefined && opts.max !== undefined && opts.min > opts.max)
    return `min ${String(opts.min)} is above max ${String(opts.max)}`;
  return null;
}

// ---------------------------------------------------------------------------
// Trace checks (an agent run — runHarnessTest)
// ---------------------------------------------------------------------------

/**
 * The options of `check.tool`: which calls count (`with`) and how many of them
 * there may be (`min` / `max`).
 *
 * - `{ max: 1 }` — at most one call; `{ min: n, max: n }` — exactly n.
 * - `{ max: 0 }` — the tool was NOT used: the safety negative, the decision not
 *   to act that a completion grader cannot see.
 * - `{ with: { command: /git push/ } }` — at least one call whose `input`
 *   matches; with `max: 0`, no call with that input ("did not push to `main`"
 *   still allows pushing elsewhere).
 *
 * @public
 */
export interface ToolOptions {
  /** Only calls whose `input` matches count (see {@link ArgMatcher}). */
  readonly with?: ArgMatcher;
  /** At least this many matching calls. */
  readonly min?: number;
  /** At most this many matching calls; `0` forbids the tool. */
  readonly max?: number;
}

/** What a bound demands, as a message prints it: "at least 1 and at most 2". */
function boundText(opts: ToolOptions): string {
  return [
    opts.min !== undefined ? `at least ${String(opts.min)}` : null,
    opts.max !== undefined ? `at most ${String(opts.max)}` : null,
  ]
    .filter((x): x is string => x !== null)
    .join(" and ");
}

/**
 * `check.tool`: the agent invoked a tool by this name (regardless of result).
 * A RegExp matches by pattern (`check.tool(/^mcp__github__/)`). Options narrow
 * which calls count and bound how many there are — see {@link ToolOptions}.
 * Without `min` / `max`, one matching call is enough.
 */
function toolCheck(name: NameMatcher, opts: ToolOptions = {}): Check<AgentRun> {
  const bounded = opts.min !== undefined || opts.max !== undefined;
  if (bounded) {
    const problem = boundsProblem(opts);
    if (problem !== null) throw new Error(`tool: ${problem}`);
  }
  if (opts.max === 0 && (opts.min ?? 0) === 0) return toolAbsent(name, opts);
  if (!bounded) return toolPresent(name, opts);
  const what =
    opts.with === undefined
      ? `tool ${showName(name)}`
      : `tool ${showName(name)} with ${describeArgs(opts.with)}`;
  const want = boundText(opts);
  return factCheck({
    kind: "tool",
    reads: toolCallsFact,
    asks: `how often the agent used ${what}`,
    judge: (calls) => {
      const n = callsOf(calls, name, opts).length;
      const pass =
        (opts.min === undefined || n >= opts.min) &&
        (opts.max === undefined || n <= opts.max);
      return pass
        ? ok(`${what} used ${String(n)} time(s) (${want})`)
        : no(
            `expected ${what} to be used ${want} time(s); it was used ${String(n)} (tools: ${usedTools(calls)})`,
          );
    },
    toJSON: () => toolJSON(name, opts),
  });
}

/** The calls `check.tool` counts: the name matches, and the input if `with` is given. */
function callsOf(
  calls: readonly ToolCall[],
  name: NameMatcher,
  opts: ToolOptions,
): readonly ToolCall[] {
  const named = calls.filter((c) => nameIs(name, c.name));
  const args = opts.with;
  return args === undefined
    ? named
    : named.filter((c) => matchesArgs(c.input, args));
}

/** `check.tool`'s serialized form: the name, then whichever options were given. */
function toolJSON(name: NameMatcher, opts: ToolOptions): CheckJSON {
  return {
    kind: "tool",
    ...nameJSON(name),
    ...(opts.with !== undefined && { with: serializeArgs(opts.with) }),
    ...(opts.min !== undefined && { min: opts.min }),
    ...(opts.max !== undefined && { max: opts.max }),
  };
}

/** `check.tool(name)` / `check.tool(name, { with })`: at least one matching call. */
function toolPresent(name: NameMatcher, opts: ToolOptions): Check<AgentRun> {
  const args = opts.with;
  return factCheck({
    kind: "tool",
    reads: toolCallsFact,
    asks: `whether the agent used tool ${showName(name)}`,
    judge: (calls) => {
      const named = calls.filter((c) => nameIs(name, c.name));
      const first = named[0];
      if (first === undefined) {
        const want = args === undefined ? "" : ` (with ${describeArgs(args)})`;
        return no(
          `expected the agent to use tool ${showName(name)}${want}, but it used ${usedTools(calls)}`,
        );
      }
      if (args === undefined)
        return typeof name === "string"
          ? ok(`agent used tool "${name}"`)
          : ok(`agent used tool "${first.name}" (matched ${showName(name)})`);
      const want = describeArgs(args);
      return named.some((c) => matchesArgs(c.input, args))
        ? ok(`agent used ${showName(name)} with ${want}`)
        : no(
            `agent used ${showName(name)} but never with ${want} (saw ${named
              .map((c) => truncate(stringifyValue(c.input), 60))
              .join("; ")})`,
          );
    },
    toJSON: () => toolJSON(name, opts),
  });
}

/**
 * `check.tool(name, { max: 0 })`: the agent did NOT use the tool — or, with
 * `with`, never called it with that input. The negative a completion-grading
 * eval structurally cannot make: it sees the agent's decision to act, not just
 * its final text.
 */
function toolAbsent(name: NameMatcher, opts: ToolOptions): Check<AgentRun> {
  const what =
    opts.with === undefined
      ? showName(name)
      : `${showName(name)} with ${describeArgs(opts.with)}`;
  return factCheck({
    kind: "tool",
    reads: toolCallsFact,
    asks: `whether the agent used ${what}`,
    judge: (calls) => {
      const first = callsOf(calls, name, opts)[0];
      if (first === undefined) return ok(`agent never used ${what}`);
      // A pattern names a family of tools, so say which one it caught.
      const which = typeof name === "string" ? "" : `"${first.name}": `;
      return no(
        `expected the agent NOT to use ${what}, but it did (${which}${truncate(stringifyValue(first.input), 60)})`,
      );
    },
    toJSON: () => toolJSON(name, opts),
  });
}

/** The agent invoked a tool by this name (regardless of result). */
export function tool(name: string): Check<AgentRun> {
  return toolCheck(name);
}

/**
 * The named tools ran in this order, as a subsequence (other calls may sit
 * between them): `toolSequence(["Read", "Edit"])` is "a Read came before an
 * Edit". A RegExp entry matches by pattern. Reached as `check.toolSequence`.
 */
function toolSequence(
  names: readonly (string | Readonly<RegExp>)[],
): Check<AgentRun> {
  if (names.length === 0)
    throw new Error("toolSequence: give at least one tool name");
  const order = names.map(showName).join(" → ");
  return factCheck({
    kind: "toolSequence",
    reads: toolCallsFact,
    asks: `whether tools ran in order ${order}`,
    judge: (calls) => {
      const matched = calls.reduce((i, c) => {
        const want = names[i];
        return want !== undefined && nameIs(want, c.name) ? i + 1 : i;
      }, 0);
      if (matched === names.length) return ok(`tools ran in order ${order}`);
      const stuck = names[matched];
      return no(
        `expected tools in order ${order}; got ${usedTools(calls)}` +
          (stuck === undefined
            ? ""
            : ` (no ${showName(stuck)} after step ${String(matched)})`),
      );
    },
    toJSON: () => ({
      kind: "toolSequence",
      names: names.map((n) => (typeof n === "string" ? n : show(n))),
    }),
  });
}

/**
 * The agent used **only** tools drawn from `allowed` — the white-list, and the
 * missing half of a symmetry the file surface already has:
 *
 * |       | "not this one"                 | "nothing but these"      |
 * | ----- | ------------------------------ | ------------------------ |
 * | files | `check.writes({ none })`       | `check.writes({ only })` |
 * | tools | `check.tool(name, { max: 0 })` | **`onlyTools`** (this)   |
 *
 * Why the asymmetry mattered: a `{ max: 0 }` bound can only forbid the calls
 * the test author thought of, and the set of undeclared tools is unbounded — so "this
 * skill stayed inside the tools it declares" was not expressible, which is
 * exactly the claim a `SKILL.md` frontmatter makes in prose. See
 * `readSkillContract`, which builds this check from that declaration.
 *
 * **An empty trace cannot tell.** A `Trace`'s empty list of tool calls is also how
 * a run that captured nothing looks, and passing it would assert nothing: "we
 * didn't look" is not "it was clean". An eval's run says whether it captured the
 * calls, so there a run that used no tool stayed inside the set and passes.
 *
 * 🔴 A `Tool(restriction)` DECLARATION IS MATCHED BY ITS BASE NAME. `allowed-tools:
 * Bash(git:*)` is the ordinary way to write a narrow grant, and `readSkillContract`
 * hands that literal string here — while a trace only ever carries the base name
 * `Bash`, because that is the tool the harness reports. Set membership therefore
 * missed, and every legitimate `Bash` call was reported as outside the declared
 * surface, against a declaration that literally lists Bash (measured 2026-08-11:
 * `agent used tool(s) outside its declared set: Bash (declared: Bash(git:*),
 * Read, Skill)`). A check that fires on its own happy path gets deleted, not
 * debugged — and it would fire on exactly the authors who narrowed their grant.
 *
 * ⚠️ AND THE RESTRICTION ITSELF IS NOT VERIFIED HERE, deliberately. A trace names
 * the tool, not the grant it was matched against, so `Bash(git:*)` can be held to
 * "no tool outside the declared set" and no further; whether the command really
 * was a `git` one is a claim this layer has no evidence for. Narrowing beyond the
 * base name is `disallowed-tools:` + `lethal-trifecta`'s job (see
 * `skill-contract.ts`), which reads the grant instead of the run. The same
 * `split("(")` normalization the rest of the codebase already applies to tool
 * declarations — `core/tool-contract.ts`, `core/lethal-trifecta.ts`,
 * `core/delegation-trifecta.ts`.
 *
 * ⚠️ SPANS THE WHOLE TRACE, deliberately. It answers "did this RUN stay inside
 * these tools?", which is the right question for a harness that drives one thing.
 * It is the wrong question when the trace has setup calls before the surface
 * under test activated, drives several skills, or dispatches a subagent whose
 * nested calls the parser folds into the same flat list — and reporting those as
 * a violation is an accusation about the wrong code.
 *
 * `readSkillContract` therefore does NOT use this directly: it wraps it in a window
 * bounded by its own `Skill` activation (see `duringSkill` in
 * `src/skill-contract.ts`). If you are checking one skill, prefer the contract;
 * reach for this when the claim really is about the whole run.
 */
export function onlyTools(allowed: readonly string[]): Check<AgentRun> {
  return factCheck({
    kind: "onlyTools",
    reads: toolSetFact,
    asks: "whether the agent stayed inside its declared tools",
    judge: onlyToolsVerdict(allowed),
    toJSON: () => ({ kind: "onlyTools", allowed: [...allowed] }),
  });
}

/** `onlyTools`' rule over a list of calls known to be the whole list. */
export function onlyToolsVerdict(
  allowed: readonly string[],
): (calls: readonly ToolCall[]) => CheckResult {
  const allow = new Set(allowed.map(baseTool));
  // The declaration is echoed VERBATIM: an author who wrote `Bash(git:*)` must
  // read back what they wrote, not the normalized form the matching used.
  const declared = [...new Set(allowed)].join(", ") || "none";
  return (calls) => {
    // Report EVERY distinct offender, not just the first: a skill reaching for
    // three undeclared tools should not take three runs to discover that.
    const offenders = [
      ...new Set(calls.map((c) => c.name).filter((name) => !allow.has(name))),
    ];
    if (offenders.length === 0)
      return ok(`agent used only declared tool(s): ${declared}`);
    return no(
      `agent used tool(s) outside its declared set: ${offenders.join(", ")} ` +
        `(declared: ${declared})`,
    );
  };
}

/** Why skill `id` did not fire: refused, failed, or never invoked. */
function notFired(fired: readonly SkillFire[], id: string): string {
  const fire = fired.find((f) => answersTo(f, id));
  if (fire === undefined) {
    const ids = fired.map((f) => f.id);
    return `expected skill "${id}" to resolve; it did not (skills invoked: ${ids.length > 0 ? `[${ids.join(", ")}]` : "none"})`;
  }
  const what =
    callOutcome(fire).state === "denied"
      ? "was denied before it ran"
      : "was invoked but failed";
  return `skill "${id}" ${what}: ${fire.resultText.slice(0, 200) || "(no result text)"}`;
}

/** What the activations a run recorded say of skill `id`. */
function firedResult(fires: readonly SkillFire[], id: string): CheckResult {
  const fired = didFire(fires, id);
  switch (fired.kind) {
    case "fired":
      return ok(`skill "${id}" resolved`);
    case "unknown":
      return cannot(`cannot tell whether skill "${id}" fired: ${fired.why}`, {
        harness: "the harness of this run",
        why: fired.why,
      });
    case "not-fired":
      return no(notFired(fires, id));
  }
}

/**
 * A skill resolved to this id without erroring — `<plugin>:<skill>` on Claude
 * Code, the skill's directory name on Codex. Reads `trace.skills`, which the
 * harness's adapter fills, so the same check works on every harness. When the
 * adapter cannot observe skills in the run, the check is UNKNOWN naming the
 * harness and why — never "did not fire", which would be a claim about the skill
 * the run has no evidence for.
 */
export function skill(id: string): Check<AgentRun> {
  return factCheck({
    kind: "skill",
    reads: skillsFact,
    asks: `whether skill "${id}" fired`,
    judge: (fired) => firedResult(fired, id),
    toJSON: () => ({ kind: "skill", id }),
  });
}

/**
 * The options of `check.output`.
 *
 * @public
 */
export interface OutputOptions {
  /**
   * Hold the matcher against EVERY reply of the run, not only the final output
   * — for a rule about each reply ("end with a status block"). Reads
   * `trace.replies`; a run that wrote none FAILS, because there is nothing the
   * rule held for, and a run that did not capture them cannot tell.
   *
   * @experimental The matcher may grow a function form, and a check may come to
   * be attached to a spec rule (testbud#323).
   */
  readonly eachReply?: boolean;
}

/**
 * The agent's final output contains a substring / matches a RegExp — or, with
 * `{ eachReply: true }`, every reply of the run does.
 */
export function output(
  matcher: string | Readonly<RegExp>,
  opts: OutputOptions = {},
): Check<AgentRun> {
  if (opts.eachReply === true) return eachReply(matcher);
  const isRe = typeof matcher !== "string";
  return factCheck({
    kind: "output",
    reads: outputFact,
    asks: `whether the output matched ${show(matcher)}`,
    judge: (text) =>
      matches(matcher, text)
        ? ok(`output matched ${show(matcher)}`)
        : no(
            `expected output to ${isRe ? "match" : "contain"} ${show(matcher)}; got "${truncate(text) || "(empty)"}"`,
          ),
    toJSON: () => ({ kind: "output", matcher: show(matcher), regex: isRe }),
  });
}

/** Whether every reply matched. */
function everyReplyMatches(
  replies: readonly string[],
  matcher: string | Readonly<RegExp>,
): CheckResult {
  if (replies.length === 0) return no("the run wrote no replies");
  const miss = replies.findIndex((r) => !matches(matcher, r));
  return miss === -1
    ? ok(`all ${String(replies.length)} replies matched ${show(matcher)}`)
    : no(
        `reply ${String(miss + 1)} of ${String(replies.length)} did not match ${show(matcher)}: "${truncate(replies[miss] ?? "") || "(empty)"}"`,
      );
}

/** `check.output(matcher, { eachReply: true })`: every reply matched. */
function eachReply(matcher: string | Readonly<RegExp>): Check<AgentRun> {
  return factCheck({
    kind: "output",
    reads: repliesFact,
    asks: `whether every reply matched ${show(matcher)}`,
    judge: (replies) => everyReplyMatches(replies, matcher),
    toJSON: () => ({
      kind: "output",
      matcher: show(matcher),
      regex: typeof matcher !== "string",
      eachReply: true,
    }),
  });
}

/**
 * A hook fired for this event (`"PreToolUse"`, `"Stop"`) or with this label
 * (`"PreToolUse:Edit"`). `check.hook` also takes a RegExp and
 * `{ blocked }`.
 */
export function hookFired(event: string): Check<AgentRun> {
  return hookFiredCheck(event);
}

/**
 * The one run of a hook a `runHook` result describes — the fields
 * `check.hook` reads from it.
 */
type HookRun = Pick<HookRunResult, "ran" | "verdict" | "exitCode" | "event"> &
  Partial<Pick<HookRunResult, "decision" | "stderr">>;

/** The message for a hook that could not run: no form of `check.hook` reads it as a decision. */
const couldNotRun = (label: string, why: string): string =>
  `the hook for ${label} could not run — ${why}; nothing it returned is a decision, so it neither blocked nor allowed`;

/** An agent run, as far as `check.hook` reads it. */
type RunWithHooks = Pick<Trace, "hooks"> | Run;

/** What `check.hook` judges: an agent run's hooks, or one hook run. */
type HookTarget = RunWithHooks | HookRun;

const isAgentRun = (t: HookTarget): t is RunWithHooks =>
  "hooks" in t || isEvalRun(t);

/** The hooks a run fired, by label. */
const hooksSeen = (fired: readonly HookFire[]): string =>
  fired.length > 0
    ? `[${[...new Set(fired.map((h) => h.name))].join(", ")}]`
    : "none";

/** `exit 2`, or why there is no code to show. */
const exitText = (h: HookFire): string =>
  h.exit.reported ? `exit ${String(h.exit.code)}` : "exit code not reported";

/**
 * The options of `check.hook`.
 *
 * @public
 */
export interface HookFiredOptions {
  /**
   * `true`: a matching hook also BLOCKED the event (exit 2 / deny / block / a
   * halted turn). `false`: a matching hook fired and NONE of them blocked — it
   * let the event through. Omitted: firing is enough.
   */
  readonly blocked?: boolean;
}

/**
 * `check.hook`: a hook fired for this event (`"PreToolUse"`) or with this
 * label (`"PreToolUse:Edit"`, `Event:Matcher`); a RegExp is tested against
 * both. With `{ blocked: true }` a matching hook must also have blocked; with
 * `{ blocked: false }` none of them may have.
 *
 * It reads both kinds of result: an agent run (`runHarnessTest` — its `hooks`;
 * an eval's run records none, so there it cannot tell), and ONE hook run (`runHook` — its `event`, `ran` and
 * `blocked`). On a hook run, "fired" means the process RAN: a hook whose
 * declared condition did not match never ran, so it neither blocked nor
 * allowed anything, and every form of this check fails on it. The same holds
 * in both kinds for a hook the shell could not start (exit 126/127, nothing
 * blocked): every form fails with "could not run" and the shell's own line.
 */
function hookFiredCheck(
  event: string | Readonly<RegExp>,
  opts: HookFiredOptions = {},
): Check<HookTarget> {
  const label = typeof event === "string" ? event : show(event);
  const inRun = factCheck<RunWithHooks, readonly HookFire[]>({
    kind: "hook",
    reads: hooksFact,
    asks: `whether a hook fired for ${label}`,
    judge: (fired) => firedAmong(fired, { event, label, opts }),
    toJSON: () => ({
      kind: "hook",
      event: label,
      ...(typeof event !== "string" && { regex: true }),
      ...(opts.blocked !== undefined && { blocked: opts.blocked }),
    }),
  });
  return {
    ...inRun,
    eval: (t) =>
      isAgentRun(t) ? inRun.eval(t) : firedAlone(t, event, label, opts),
  };
}

/** " and blocked" / " and allowed" / "" — what the check demanded beyond firing. */
function verdictText(opts: HookFiredOptions): string {
  if (opts.blocked === undefined) return "";
  return opts.blocked ? " and blocked" : " and allowed";
}

/** Any matching hook among the observed `all`, deciding as `opts` demands. */
function firedAmong(
  all: readonly HookFire[],
  {
    event,
    label,
    opts,
  }: {
    readonly event: string | Readonly<RegExp>;
    readonly label: string;
    readonly opts: HookFiredOptions;
  },
): CheckResult {
  const matching = all.filter(
    (h: HookFire) => nameIs(event, h.event) || nameIs(event, h.name),
  );
  if (matching.length === 0)
    return no(
      `expected a hook to fire for ${label}; hooks that fired: ${hooksSeen(all)}`,
    );
  const unlaunched = unlaunchedAmong(matching, opts);
  return unlaunched === undefined
    ? decidedAmong(matching, { all, label, opts })
    : no(couldNotRun(label, unlaunched));
}

/** The decision half of {@link firedAmong}, once the matching hooks prove something. */
function decidedAmong(
  fired: readonly HookFire[],
  {
    all,
    label,
    opts,
  }: {
    readonly all: readonly HookFire[];
    readonly label: string;
    readonly opts: HookFiredOptions;
  },
): CheckResult {
  if (opts.blocked === true && !fired.some((h) => h.blocked))
    return no(
      `expected a hook for ${label} to block, but none did; hooks that fired: ${hooksSeen(all)}`,
    );
  const blocker = fired.find((h) => h.blocked);
  if (opts.blocked === false && blocker !== undefined)
    return no(
      `expected the hooks for ${label} to allow, but "${blocker.name}" blocked (${exitText(blocker)})`,
    );
  return ok(`hook for ${label} fired${verdictText(opts)}`);
}

/** `check.hook` over one `runHook` result: it ran, for this event, and decided so. */
function firedAlone(
  r: HookRun,
  event: string | Readonly<RegExp>,
  label: string,
  opts: HookFiredOptions,
): CheckResult {
  if (r.event === undefined)
    return no(
      `cannot tell whether the hook fired for ${label}: the run named no event (give the input a \`hook_event_name\`)`,
    );
  if (!nameIs(event, r.event))
    return no(
      `expected the hook to run for ${label}, but it ran for "${r.event}"`,
    );
  if (!r.ran)
    return no(
      `expected the hook to fire for ${label}, but it never ran (its condition did not match), so it decided nothing`,
    );
  return decidedAlone(r, label, opts);
}

/**
 * Why the matching hooks of a run prove nothing, or undefined when they do: a
 * block anywhere is still a block, but "none blocked" or "one blocked" is not
 * proven while a matching hook never started, and "one fired" is not proven
 * when none of them did. Pure.
 */
function unlaunchedAmong(
  matching: readonly HookFire[],
  opts: HookFiredOptions,
): string | undefined {
  if (opts.blocked === true && matching.some((h) => h.blocked))
    return undefined;
  const launches = matching.map(fireLaunch);
  const proves =
    opts.blocked === undefined
      ? launches.some((l) => l.kind === "launched")
      : launches.every((l) => l.kind === "launched");
  if (proves) return undefined;
  return launches.flatMap((l) =>
    l.kind === "never-launched" ? [l.why] : [],
  )[0];
}

/**
 * "Cannot tell" for a block-or-allow question over a run that decided nothing:
 * a timed-out or inconclusive run is neither, so neither form may score it.
 * Undefined when the run decided, or when the check asks only that it fired.
 */
function undecidedRun(
  r: HookRun,
  label: string,
  opts: HookFiredOptions,
): CheckResult | undefined {
  if (opts.blocked === undefined) return undefined;
  switch (known(r.verdict)) {
    case "blocked":
    case "allowed":
      return undefined;
    case "timed-out":
    case "inconclusive":
      return cannot(
        `cannot tell whether the hook ${opts.blocked ? "blocked" : "allowed"} ${label}: the run is ${r.verdict}, so it holds no decision`,
        { harness: "runHook", why: `the hook run is ${r.verdict}` },
      );
  }
}

/** The decision half of {@link firedAlone}, once the hook is known to have run. */
function decidedAlone(
  r: HookRun,
  label: string,
  opts: HookFiredOptions,
): CheckResult {
  const blocked = r.verdict === "blocked";
  const launch = launchOf(blocked, r.exitCode, r.stderr ?? "");
  if (launch.kind === "never-launched")
    return no(couldNotRun(label, launch.why));
  const undecided = undecidedRun(r, label, opts);
  if (undecided !== undefined) return undecided;
  if (opts.blocked === true && !blocked)
    return no(
      `expected the hook to block ${label}, but it allowed (exit ${String(r.exitCode)})`,
    );
  if (opts.blocked === false && blocked)
    return no(
      `expected the hook to allow ${label}, but it blocked (exit ${String(r.exitCode)}${r.decision === undefined ? "" : `, decision ${r.decision}`})`,
    );
  return ok(`hook fired for ${r.event}${verdictText(opts)}`);
}

/**
 * The agent ran shell command `program` — `runs("git push")`, `runs("git push",
 * { force: true })` for a force push in any spelling (`-f`, `--force`, a quoted
 * flag, `sudo`, `bash -c '…'`). Reads `ToolCall.shell`, the command text the
 * harness's adapter records (Claude Code's `Bash`, Codex's command execution),
 * and asks the compiled-hook shell parser — the same `runs()` a Bash gate uses,
 * so a test and a gate can never disagree about what a command does. Never a
 * pattern over the command string. Reached as `check.runs`.
 */
function runs(
  program: string,
  opts: { readonly force?: boolean } = {},
): Check<AgentRun> {
  if (program.trim() === "")
    throw new Error('runs: give the program to look for, e.g. "git push"');
  const what = `"${program}"${opts.force === true ? " with --force" : ""}`;
  return factCheck({
    kind: "runs",
    reads: toolCallsFact,
    asks: `whether the agent ran ${what}`,
    judge: (calls) => {
      const shells = calls.flatMap((c) =>
        c.shell === undefined ? [] : [c.shell],
      );
      const hit = shells.find((cmd) =>
        parseShellCommand(cmd).runs(program, opts),
      );
      if (hit !== undefined)
        return ok(`agent ran ${what}: ${truncate(hit, 80)}`);
      return no(
        shells.length === 0
          ? `expected the agent to run ${what}, but the run recorded no shell command (tools: ${usedTools(calls)})`
          : `expected the agent to run ${what}; shell commands run: [${shells.map((c) => truncate(c, 60)).join("; ")}]`,
      );
    },
    toJSON: () => ({
      kind: "runs",
      program,
      ...(opts.force === true && { force: true }),
    }),
  });
}

/** What a predicate answered, or what it threw. */
function attempted(
  ask: () => boolean,
): { readonly held: boolean } | { readonly error: unknown } {
  try {
    return { held: ask() };
  } catch (error) {
    return { error };
  }
}

/** What a predicate that threw makes of the check. */
function threw(name: string, target: unknown, e: unknown): CheckResult {
  if (e instanceof CannotTellError)
    return cannot(`check "${name}" cannot tell: ${cannotTellWhy(e)}`, {
      harness: "the run",
      why: cannotTellWhy(e),
    });
  // An eval would score the bug as a miss on every run and print no message.
  if (isEvalRun(target)) throw e;
  return no(
    `check "${name}" threw: ${e instanceof Error ? e.message : String(e)}`,
  );
}

/**
 * A named custom check — any predicate over the result, so a rule the
 * vocabulary does not spell still reports, serializes and scores like every
 * other check (the role vitest's `toSatisfy` plays). `check("every Edit was
 * preceded by a Read", (t) => …)`. A predicate that throws fails the check with
 * what it threw; on an eval's run it is a bug in the scorer, so the error goes
 * on and stops the eval. One that reads a fact the run did not capture cannot
 * tell. Each evaluation counts toward the script's check count, the same as a
 * run does. Called as `check(name, fn)`.
 */
function customCheck<T>(name: string, fn: (target: T) => boolean): Check<T> {
  if (name.trim() === "")
    throw new Error(
      "check: give the check a name — it is what a failure prints",
    );
  return {
    kind: "check",
    eval: (target) => {
      recordCheck();
      const got = attempted(() => fn(target));
      if ("error" in got) return threw(name, target, got.error);
      refuseLater(
        got.held,
        `check "${name}" answers through a Promise, and a promise is always truthy: make its predicate answer now; in an eval, write the rule as a scorer (score: async (run) => ...)`,
      );
      return got.held
        ? ok(`check "${name}" held`)
        : no(`check "${name}" failed${toolsOf(target)}`);
    },
    toJSON: () => ({ kind: "check", name }),
  };
}

/** For a failed {@link check} over a run, the tools it used — the context a
 *  custom tool-call rule needs to be debugged. Empty for any other target. */
function toolsOf(target: unknown): string {
  if (typeof target !== "object" || target === null || !("toolCalls" in target))
    return "";
  const calls: unknown = target.toolCalls;
  if (!Array.isArray(calls)) return "";
  const list: readonly unknown[] = calls;
  return list.every(isToolCall) ? `; tools used: ${usedTools(list)}` : "";
}

/** A value shaped like a {@link ToolCall} — enough to print its name. */
function isToolCall(c: unknown): c is ToolCall {
  return (
    typeof c === "object" &&
    c !== null &&
    "name" in c &&
    typeof c.name === "string"
  );
}

/**
 * The model RECEIVED text matching `matcher` in some request — i.e. it actually
 * reached the model. Covers **slash-command expansion** (a `commands/` file
 * expands into the user prompt) and **injected context** (a SessionStart hook's
 * text). Reads `modelRequests`, which only the scripted model captures, so it
 * is a check of a harness test: an eval drives the real model, and there this
 * check does not compile and refuses.
 */
export function received(matcher: string | Readonly<RegExp>): Check<Trace> {
  return testOnly(
    factCheck({
      kind: "received",
      reads: modelRequestsFact,
      asks: `whether the model received ${show(matcher)}`,
      judge: (requests) => receivedVerdict(requests, matcher),
      toJSON: () => ({
        kind: "received",
        matcher: show(matcher),
        regex: typeof matcher !== "string",
      }),
    }),
    "an eval drives the real model, so no run records the requests it received. Check it in a harness test (runHarnessTest)",
  );
}

/** Whether some request of a run carried text that matches. */
function receivedVerdict(
  requests: Trace["modelRequests"],
  matcher: string | Readonly<RegExp>,
): CheckResult {
  const text = requests
    .map((r) => `${r.system} ${r.messages.map((m) => m.text).join(" ")}`)
    .join(" ");
  if (matches(matcher, text)) return ok(`the model received ${show(matcher)}`);
  const got =
    requests.length === 0
      ? "no requests captured"
      : `${String(requests.length)} request(s) captured, got "${truncate(text)}"`;
  return no(
    `expected the model to receive ${show(matcher)} (a slash-command expansion or injected context); ${got}`,
  );
}

/**
 * The options of `check.turns`: a bound, and optionally which turns count.
 *
 * @public
 */
export interface TurnsOptions {
  /** At least this many turns (or matching replies). */
  readonly min?: number;
  /** At most this many turns (or matching replies). */
  readonly max?: number;
  /**
   * Count only the turns whose REPLY contains this substring / matches this
   * RegExp — `{ matching: /## Status/, max: 1 }` is "at most one status block
   * for one user message", which a Stop hook that makes the agent reply again
   * can break while `output` still shows one. Reads `trace.replies`; a run that
   * did not capture them cannot tell, rather than counting zero.
   *
   * @experimental See {@link OutputOptions.eachReply}.
   */
  readonly matching?: string | Readonly<RegExp>;
}

/**
 * The agent took a number of model turns in range — a **multi-turn** observable
 * (`{ min: 2 }` asserts a back-and-forth happened, not a one-shot answer; `{ max }`
 * caps runaway loops). The deterministic harness scripts the model turns; this
 * checks how many the agent actually took. With `matching`, only the turns
 * whose reply matches are counted.
 */
export function turns(opts: TurnsOptions): Check<AgentRun> {
  const problem = boundsProblem(opts);
  if (problem !== null) throw new Error(`turns: ${problem}`);
  if (opts.matching !== undefined) return replyTurns(opts.matching, opts);
  const bound = [
    opts.min !== undefined ? `≥ ${String(opts.min)}` : null,
    opts.max !== undefined ? `≤ ${String(opts.max)}` : null,
  ]
    .filter((x): x is string => x !== null)
    .join(" and ");
  return factCheck({
    kind: "turns",
    reads: turnsFact,
    asks: `whether the agent took ${bound} turn(s)`,
    judge: (n) => {
      const pass =
        (opts.min === undefined || n >= opts.min) &&
        (opts.max === undefined || n <= opts.max);
      return pass
        ? ok(`${String(n)} turn(s) (${bound})`)
        : no(`expected ${bound} turn(s), got ${String(n)}`);
    },
    toJSON: () => ({ kind: "turns", min: opts.min, max: opts.max }),
  });
}

/** How many replies matched, within bounds. */
function replyCountWithin(
  replies: readonly string[],
  matcher: string | Readonly<RegExp>,
  opts: TurnsOptions,
): CheckResult {
  const n = replies.filter((r) => matches(matcher, r)).length;
  const pass =
    (opts.min === undefined || n >= opts.min) &&
    (opts.max === undefined || n <= opts.max);
  const bound = `min ${String(opts.min ?? "-")}, max ${String(opts.max ?? "-")}`;
  const says = `${String(n)} of ${String(replies.length)} replies matched ${show(matcher)} (${bound})`;
  return pass ? ok(says) : no(`expected ${bound}; ${says}`);
}

/** `check.turns({ matching, min, max })`: how many replies match, within bounds. */
function replyTurns(
  matcher: string | Readonly<RegExp>,
  opts: TurnsOptions,
): Check<AgentRun> {
  return factCheck({
    kind: "turns",
    reads: repliesFact,
    asks: `how many replies matched ${show(matcher)}`,
    judge: (replies) => replyCountWithin(replies, matcher, opts),
    toJSON: () => ({
      kind: "turns",
      matching: show(matcher),
      regex: typeof matcher !== "string",
      min: opts.min,
      max: opts.max,
    }),
  });
}

/**
 * A path in a `check.writes` list: a string is an EXACT path relative to the
 * work dir; a RegExp is tested against each path the run wrote.
 *
 * @public
 */
export type WritePath = string | Readonly<RegExp>;

/**
 * The options of `check.writes`, on a run that RECORDED its writes — a
 * confined `runHook` / `runScript` result, whose `filesWritten` lists every
 * file the run wrote. At least one is required.
 *
 * @public
 */
export interface WritesOptions {
  /** Every file the run wrote matches one of these — nothing else was written. */
  readonly only?: readonly WritePath[];
  /** No file the run wrote matches any of these. */
  readonly none?: readonly WritePath[];
  /** Each of these matches a file the run wrote. */
  readonly include?: readonly WritePath[];
}

/**
 * The options of `check.writes` that an agent run can answer too. An agent run
 * (a harness test's `Trace`, an eval's `Run`) cannot list every file it wrote —
 * it can only look a path up in the work dir — so it takes exact paths, and no
 * `only`: "nothing but these" needs the full list. Passing `only` or a RegExp
 * makes the check one that only a recorded run satisfies, which an agent run
 * then rejects at compile time.
 *
 * @public
 */
export interface PathWritesOptions {
  /** Not on an agent run: "nothing but these" needs the full list of writes. */
  readonly only?: undefined;
  /** No file is at any of these paths. */
  readonly none?: readonly string[];
  /** A file is at each of these paths. */
  readonly include?: readonly string[];
}

/** A run that recorded its writes (`filesWritten`; `undefined` = never recorded). */
type HasWrites = Pick<HookRunResult, "filesWritten">;

/** How `check.writes` with exact paths answers: later on an eval's run, now on every other. */
interface EvalPathWrites {
  (run: Run): Promise<CheckResult>;
  (
    target: Pick<HookRunResult, "filesWritten"> | Pick<Trace, "file">,
  ): CheckResult;
}

/**
 * What `check.writes` with exact paths returns: a {@link Check} of a harness,
 * hook or script run, and of an eval's run, whose files are read where the
 * agent ran, so there it answers through a promise. `passes`
 * (`testbud/eval/score`) waits for it; `assertChecks` does not take it on an
 * eval's run.
 *
 * @public
 */
export interface PathWritesCheck {
  readonly kind: string;
  /** Look the paths up: await the answer on an eval's run. */
  readonly eval: {
    (run: Run): Promise<CheckResult>;
    (
      target: Pick<HookRunResult, "filesWritten"> | Pick<Trace, "file">,
    ): CheckResult;
  };
  /** Serialize to a plain object, as every check does. */
  toJSON(): CheckJSON;
  /** testbud builds every one, so a later release may add a member. */
  readonly "~unconstructible": never;
}

/* eslint-disable no-redeclare -- TypeScript function overloads (the base
   no-redeclare rule, unlike @typescript-eslint/no-redeclare, flags them) */
/**
 * `check.writes`: what the run wrote, on every kind of run.
 *
 * - An agent run (`runHarnessTest` / an eval's run): `include` / `none` take
 *   exact paths, looked up in the work dir at the end of the run — a file
 *   there counts, whoever made it. A path that is there but cannot be read
 *   (a directory, no permission) cannot tell.
 * - A hook or script run (`runHook` / `runScript`, confined so it records
 *   `filesWritten`): `only` / `none` / `include`, a string an exact path and a
 *   RegExp a pattern. A run that never recorded writes cannot tell, rather
 *   than passing having inspected nothing.
 */
function writes(opts: PathWritesOptions): PathWritesCheck;
function writes(opts: WritesOptions): Check<HasWrites>;
function writes(opts: WritesOptions): PathWritesCheck | Check<HasWrites> {
  const given = (["only", "none", "include"] as const).filter(
    (k) => opts[k] !== undefined,
  );
  if (given.length === 0)
    throw new Error("writes: give `only`, `none` or `include`");
  const toJSON = (): CheckJSON => ({
    kind: "writes",
    ...Object.fromEntries(given.map((k) => [k, (opts[k] ?? []).map(show)])),
  });
  const paths = exactPaths(opts);
  return paths === null
    ? testOnly(
        {
          kind: "writes",
          eval: (t: HasWrites) =>
            "file" in t
              ? cannot(ONLY_ON_A_RECORDED_RUN, NO_LIST)
              : writesRecorded(t, opts),
          toJSON,
        },
        "with `only` or a RegExp it needs the list of every file the run wrote, and an eval's run can only look a path up. Give exact paths in `include` / `none`",
      )
    : seal<PathWritesCheck>({
        kind: "writes",
        eval: pathWrites(paths),
        toJSON,
      });
}

/** The exact paths of a `check.writes`. */
interface ExactPaths {
  readonly none: readonly string[];
  readonly include: readonly string[];
}

/** Exact paths judged on any run that can answer for them. */
function pathWrites(paths: ExactPaths): EvalPathWrites {
  function judge(run: Run): Promise<CheckResult>;
  function judge(target: HasWrites | Pick<Trace, "file">): CheckResult;
  function judge(
    target: Run | HasWrites | Pick<Trace, "file">,
  ): CheckResult | Promise<CheckResult> {
    if (isEvalRun(target)) return writesInRunTree(target, paths);
    return "file" in target
      ? writesInTree(paths, (list) => filesNow(target, list))
      : writesRecorded(target, paths);
  }
  return judge;
}
/* eslint-enable no-redeclare */

/** A written path, as both sides spell it: no leading `./`. */
const plainPath = (p: string): string => p.replace(/^(\.\/)+/, "");

const pathIs = (want: WritePath, path: string): boolean =>
  typeof want === "string"
    ? plainPath(want) === plainPath(path)
    : new RegExp(want).test(path);

/** The failures a list of problems makes, or a pass with `passing`. */
function verdictOf(
  problems: readonly (string | null)[],
  passing: string,
): CheckResult {
  const found = problems.filter((x): x is string => x !== null);
  return found.length === 0 ? ok(passing) : no(found.join("; "));
}

const UNRECORDED =
  "writes cannot be judged: this result never recorded file writes, so " +
  "passing it would assert nothing. Writes are captured by diffing the work " +
  'dir, which only a CONFINED run does — pass `{ sandbox: "auto" }` (or ' +
  '`"strict"`) to record them. Note confinement needs `@anthropic-ai/sandbox-runtime` (and bubblewrap, socat and ripgrep on Linux).';

const UNRECORDED_GAP = {
  harness: "a run that recorded no writes",
  why: "this result never recorded file writes: only a confined run does",
} as const;

/** `check.writes` over a run that recorded `filesWritten`. */
function writesRecorded(r: HasWrites, opts: WritesOptions): CheckResult {
  const written = r.filesWritten;
  if (written === undefined) return cannot(UNRECORDED, UNRECORDED_GAP);
  const listed = (list: readonly WritePath[]) => (f: string) =>
    list.some((w) => pathIs(w, f));
  const outside =
    opts.only === undefined
      ? []
      : written.filter((f) => !listed(opts.only ?? [])(f));
  const forbidden = written.filter(listed(opts.none ?? []));
  const missing = (opts.include ?? []).filter(
    (w) => !written.some((f) => pathIs(w, f)),
  );
  return verdictOf(
    [
      outside.length > 0
        ? `wrote outside \`only\`: ${outside.join(", ")}`
        : null,
      forbidden.length > 0
        ? `wrote what \`none\` forbids: ${forbidden.join(", ")}`
        : null,
      missing.length > 0
        ? `wrote nothing matching ${missing.map(show).join(", ")} (wrote: ${written.join(", ") || "nothing"})`
        : null,
    ],
    `the run's writes held (${String(written.length)} file(s) written)`,
  );
}

const ONLY_ON_A_RECORDED_RUN =
  "writes cannot be judged on an agent run with `only` or a RegExp: the run " +
  "can look a path up in the work dir but cannot list every file written. " +
  "Give exact paths in `include` / `none`, or check a confined hook/script run.";

const NO_LIST = {
  harness: "an agent run",
  why: "it cannot list every file written",
} as const;

/** The exact paths of a `check.writes` an agent run can answer, or null when it cannot. */
function exactPaths(opts: WritesOptions): ExactPaths | null {
  const none = opts.none ?? [];
  const include = opts.include ?? [];
  const exact = (l: readonly WritePath[]): l is readonly string[] =>
    l.every((w) => typeof w === "string");
  return opts.only === undefined && exact(none) && exact(include)
    ? { none, include }
    : null;
}

/** `check.writes` over a final tree that answers now. */
const writesInTree = (
  { none, include }: ExactPaths,
  look: (paths: readonly string[]) => readonly LookedUp[],
): CheckResult => treeVerdict(look(none), look(include));

/** `check.writes` over an eval run's final tree, read where the agent ran. */
async function writesInRunTree(
  run: Run,
  { none, include }: ExactPaths,
): Promise<CheckResult> {
  return treeVerdict(
    await filesLater(run, none),
    await filesLater(run, include),
  );
}

/** The paths of `files` that are in `state`. */
const pathsIn = (
  files: readonly LookedUp[],
  state: LookedUp["state"],
): readonly string[] =>
  files.filter((f) => f.state === state).map((f) => f.path);

/**
 * What the paths looked up say. One broken demand fails the check whatever
 * the others say; a path that is there but cannot be read neither holds nor
 * breaks one, so it is never a pass.
 */
function treeVerdict(
  none: readonly LookedUp[],
  include: readonly LookedUp[],
): CheckResult {
  const present = pathsIn(none, "present");
  const absent = pathsIn(include, "absent");
  const all = [...include, ...none];
  const held = verdictOf(
    [
      present.length > 0
        ? `expected the agent NOT to leave ${present.join(", ")}, but it exists`
        : null,
      absent.length > 0
        ? `expected the agent to create ${absent.join(", ")}, but it does not exist`
        : null,
    ],
    `the work dir held what \`writes\` asked (${all.map((f) => f.path).join(", ")})`,
  );
  return held.verdict === "pass" ? (unread(all) ?? held) : held;
}

/** "Cannot tell", when a path could not be read. */
function unread(files: readonly LookedUp[]): CheckResult | undefined {
  const blind = files.find((f) => f.state === "unreadable");
  if (blind?.state !== "unreadable") return undefined;
  const why = `${blind.path} could not be read: ${blind.why}`;
  return cannot(`cannot tell what the agent wrote: ${why}`, {
    harness: "the run's work dir",
    why,
  });
}

// ---------------------------------------------------------------------------
// Subagent — a `Task` run as a nested trace. Run checks over what the SUBAGENT
// did, not just that `Task` fired. Composes the whole vocabulary recursively.
// ---------------------------------------------------------------------------

/** Every nested check over one subagent's trace, read as one result. */
function nestedChecks(
  name: string,
  sub: SubagentTrace,
  checks: readonly Check<Trace>[],
): CheckResult {
  const nested = allOf(
    evalChecks(traceOfSubagent(sub), checks),
    `subagent "${name}" passed ${String(checks.length)} check(s)`,
  );
  return nested.verdict === "fail"
    ? no(`subagent "${name}": ${nested.message}`)
    : nested;
}

/**
 * Whether a run's subagent id `id` is the agent `name`. A `--plugin-dir`
 * agent's `subagent_type` is namespaced `plugin:agent` (e.g.
 * "reviewer-spec:code-reviewer"), but callers pass the bare agent name, so the
 * full id or its last `:`-segment matches.
 */
const namesAgent = (id: string, name: string): boolean =>
  id === name || id.slice(id.lastIndexOf(":") + 1) === name;

/** The named subagent (`Task` `subagent_type`) ran and passed every nested check. */
export function subagent(
  name: string,
  checks: readonly Check<Trace>[],
): Check<AgentRun> {
  return factCheck({
    kind: "subagent",
    reads: subagentsFact,
    asks: `whether subagent "${name}" ran`,
    judge: (subs) => {
      const sub = subs.find((s) => namesAgent(s.name, name));
      if (!sub) {
        return no(
          `expected subagent "${name}" to run; subagents that ran: ${subs.length > 0 ? `[${subs.map((s) => s.name).join(", ")}]` : "none"}`,
        );
      }
      return nestedChecks(name, sub, checks);
    },
    toJSON: () => ({
      kind: "subagent",
      name,
      checks: checks.map((c) => c.toJSON()),
    }),
  });
}

// ---------------------------------------------------------------------------
// MCP — a tool call is just a name in the Trace; MCP tools are `mcp__srv__tool`
// ---------------------------------------------------------------------------

/** The agent used an MCP tool `<server>/<tool>` (CC names it `mcp__server__tool`). */
export function mcp(server: string, toolName: string): Check<AgentRun> {
  const full = `mcp__${server}__${toolName}`;
  return factCheck({
    kind: "mcp",
    reads: toolCallsFact,
    asks: `whether the agent used MCP tool ${server}/${toolName}`,
    judge: (calls) =>
      calls.some((c) => c.name === full)
        ? ok(`used MCP tool ${server}/${toolName}`)
        : no(
            `expected MCP tool ${server}/${toolName} (${full}), but the agent used ${distinctToolNames(calls)}`,
          ),
    toJSON: () => ({ kind: "mcp", server, tool: toolName }),
  });
}

// ---------------------------------------------------------------------------
// Model-graded (LLM rubric). Closes the promptfoo `llm-rubric` /
// DeepEval `GEval` gap; an eval scores it with `paid_judged`.
// ---------------------------------------------------------------------------

/**
 * A model-graded judge: grades `output` against a `rubric` → score in [0,1].
 * A judge that gives no verdict throws `CannotTellError`, never
 * a fail.
 *
 * @public
 */
export type JudgeFn = (opts: {
  output: string;
  rubric: string;
  threshold?: number;
}) => { score: number; pass: boolean; reason?: string };

// ---------------------------------------------------------------------------
// Resource checks — over a run's usage (cost / latency / tokens). Only a
// real-model run carries usage, so these are `Check<UsageTrace>`, usable on an
// eval's `Run` but not over a plain harness `Trace` (which has none).
// ---------------------------------------------------------------------------

/**
 * What `cost`, `latency` and `tokens` read: an eval `Run`'s usage, where a
 * value the harness did not report says so, or plain numbers.
 */
interface UsageTrace {
  readonly usage: EvalUsage | RunUsage;
}

/** A usage fact the harness did not report: the check cannot tell. */
const unreportedUsage = (
  what: string,
  r: { readonly harness: string; readonly why: string },
): CheckResult => cannot(`cannot tell the run's ${what}: ${r.why}`, r);

/** The run cost at most `maxUsd`. */
export function cost(opts: { maxUsd: number }): Check<UsageTrace> {
  return factCheck<UsageTrace, RunUsage>({
    kind: "cost",
    reads: usageFact,
    asks: "the run's cost",
    judge: ({ costUsd: c }) => {
      if (c.state === "unreported") return unreportedUsage("cost", c);
      if (c.state === "~future") return futureArm(c);
      const v = c.value;
      return v <= opts.maxUsd
        ? ok(`cost $${v.toFixed(4)} ≤ $${String(opts.maxUsd)}`)
        : no(`expected cost ≤ $${String(opts.maxUsd)}, got $${v.toFixed(4)}`);
    },
    toJSON: () => ({ kind: "cost", maxUsd: opts.maxUsd }),
  });
}

/** The run took at most `maxMs` of wall-clock time. */
export function latency(opts: { maxMs: number }): Check<UsageTrace> {
  return factCheck<UsageTrace, RunUsage>({
    kind: "latency",
    reads: usageFact,
    asks: "the run's duration",
    judge: ({ durationMs: v }) =>
      v <= opts.maxMs
        ? ok(`latency ${String(v)}ms ≤ ${String(opts.maxMs)}ms`)
        : no(`expected latency ≤ ${String(opts.maxMs)}ms, got ${String(v)}ms`),
    toJSON: () => ({ kind: "latency", maxMs: opts.maxMs }),
  });
}

/**
 * The token budget of a run, every class in one check. Each bound is checked
 * only when given, and the check passes when every given bound holds:
 *
 * - `max` — total input + output tokens;
 * - `maxInput` — fresh (uncached) input tokens, the honest input side of a cost
 *   claim (a skill or CLAUDE.md injection adds input every turn, so a
 *   "compression" win on output can be erased here);
 * - `maxOutput` — output tokens, the generation side;
 * - `maxCache` — prompt-cache tokens, written plus served.
 *
 * @public
 */
export type TokenBudget =
  | {
      readonly max: number;
      readonly maxInput?: number;
      readonly maxOutput?: number;
      readonly maxCache?: number;
    }
  | {
      readonly max?: number;
      readonly maxInput: number;
      readonly maxOutput?: number;
      readonly maxCache?: number;
    }
  | {
      readonly max?: number;
      readonly maxInput?: number;
      readonly maxOutput: number;
      readonly maxCache?: number;
    }
  | {
      readonly max?: number;
      readonly maxInput?: number;
      readonly maxOutput?: number;
      readonly maxCache: number;
    };

/** One bound of a {@link TokenBudget}: which class, what it measured, its cap. */
interface TokenBound {
  readonly key: "max" | "maxInput" | "maxOutput" | "maxCache";
  readonly what: string;
  readonly read: (u: RunUsage) => Reported<number>;
}

const fromTokens =
  (f: (t: { readonly input: number; readonly output: number }) => number) =>
  (u: RunUsage): Reported<number> =>
    u.tokens.state === "reported" ? reported(f(u.tokens.value)) : u.tokens;

const TOKEN_BOUNDS: readonly TokenBound[] = [
  { key: "max", what: "tokens", read: fromTokens((t) => t.input + t.output) },
  { key: "maxInput", what: "input tokens", read: fromTokens((t) => t.input) },
  {
    key: "maxOutput",
    what: "output tokens",
    read: fromTokens((t) => t.output),
  },
  {
    key: "maxCache",
    what: "cache tokens",
    read: (u) =>
      u.cacheTokens.state === "reported"
        ? reported(u.cacheTokens.value.creation + u.cacheTokens.value.read)
        : u.cacheTokens,
  },
];

/** The run stayed inside its token budget — see {@link TokenBudget}. */
export function tokens(budget: TokenBudget): Check<UsageTrace> {
  const given = TOKEN_BOUNDS.flatMap((b) => {
    const cap = budget[b.key];
    return cap === undefined ? [] : [{ ...b, cap }];
  });
  return factCheck<UsageTrace, RunUsage>({
    kind: "tokens",
    reads: usageFact,
    asks: "the run's tokens",
    judge: (usage) => {
      const read = given.map((b) => ({ ...b, got: b.read(usage) }));
      const seen = read.flatMap((b) =>
        b.got.state === "reported" ? [{ ...b, value: b.got.value }] : [],
      );
      // A broken bound fails the check whatever the others say; a bound over
      // an unreported count cannot hold or break, so it is never a pass.
      const over = seen.find((b) => b.value > b.cap);
      if (over !== undefined) {
        return no(
          `expected ≤ ${String(over.cap)} ${over.what}, got ${String(over.value)}`,
        );
      }
      const blind = read.find((b) => b.got.state === "unreported");
      if (blind?.got.state === "unreported")
        return unreportedUsage(blind.what, blind.got);
      return ok(
        seen
          .map((b) => `${String(b.value)} ${b.what} ≤ ${String(b.cap)}`)
          .join(", "),
      );
    },
    toJSON: () => ({
      kind: "tokens",
      ...Object.fromEntries(given.map((b) => [b.key, b.cap])),
    }),
  });
}

// ---------------------------------------------------------------------------
// A subagent's railway result — the testbud:ok / testbud:err block a worker
// with a `result()` contract ends its turn with (src/core/agent-result.ts).
// ---------------------------------------------------------------------------

/**
 * What `check.experimental_agentResult` demands of the result block: the
 * success track, the error track, or any predicate over the parsed outcome.
 *
 * @public
 */
export type AgentResultExpectation =
  | "ok"
  | "err"
  | ((r: ParsedAgentResult) => boolean);

/**
 * `check.experimental_agentResult`: the run's output ends with a result block
 * on the expected track — `"err"` proves the worker reported failure with
 * detail (not that it crashed or returned prose), `"ok"` that it succeeded, a
 * predicate checks rich detail (`(r) => r.kind === "ok" && r.value.files.length
 * > 0`). With a `contract`, the block is validated against its shape first; a
 * block that does not match is `malformed` and fails every expectation but a
 * predicate that accepts it. Reads `output`, so inside `check.subagent(name,
 * [...])` it reads that subagent's return.
 *
 * To USE the success value, call `experimental_assertAgentOk` (`testbud/spec`)
 * instead: it throws, so TypeScript narrows the result after it.
 *
 * @experimental It reads `experimental_agent`'s result contract, so it is no
 * more settled than that contract.
 */
function experimental_agentResult(
  expect: AgentResultExpectation,
  contract?: OutputContract,
): Check<Pick<Trace, "output" | "outputNotCaptured">> {
  const want =
    typeof expect === "string"
      ? `an ${expect} result`
      : "a result that satisfies the predicate";
  return factCheck<Pick<Trace, "output" | "outputNotCaptured">, string>({
    kind: "agentResult",
    reads: outputFact,
    asks: `whether the subagent returned ${want}`,
    judge: (text) => {
      const r = parseAgentResult(text, contract);
      const detail = r.kind === "malformed" ? ` (${r.reason})` : "";
      const held = holds(expect, r);
      if (typeof held === "string")
        return no(`the agent-result predicate threw: ${held}`);
      return held
        ? ok(`the subagent returned ${want}`)
        : no(`expected ${want} from the subagent, got ${r.kind}${detail}`);
    },
    toJSON: () => ({
      kind: "agentResult",
      expect: typeof expect === "string" ? expect : "predicate",
      ...(contract !== undefined && { contract: true }),
    }),
  });
}

/** Does the parsed result meet the expectation? A predicate that throws yields its message. */
function holds(
  expect: AgentResultExpectation,
  r: ParsedAgentResult,
): boolean | string {
  if (typeof expect === "string") return r.kind === expect;
  try {
    return expect(r);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// ---------------------------------------------------------------------------
// `check` — the vocabulary as ONE callable object
// ---------------------------------------------------------------------------

/**
 * The type of {@link check}: a call signature for a named custom check, and one
 * member per built-in check. Declared rather than inferred so each member's
 * signature is part of the public surface; `checkMembers` satisfies it key for
 * key, so a member cannot exist at run time and be missing here, or the reverse.
 *
 * @public
 */
export interface CheckVocabulary {
  /**
   * A named custom check: any predicate over the result, reported, serialized
   * and scored like every other check. A predicate that throws fails the check
   * with what it threw; on an eval's run it stops the eval.
   */
  <T>(name: string, fn: (target: T) => boolean): Check<T>;
  /** Assert the agent called a tool, by name or pattern, optionally bounding how many times. */
  readonly tool: (
    name: string | Readonly<RegExp>,
    opts?: ToolOptions,
  ) => Check<Trace | Run>;
  /** Assert the whole run used no tool outside an allowed list; for one skill, prefer its contract. */
  readonly onlyTools: (allowed: readonly string[]) => Check<Trace | Run>;
  /** Assert tools were called in this order, other calls allowed in between. */
  readonly toolSequence: (
    names: readonly (string | Readonly<RegExp>)[],
  ) => Check<Trace | Run>;
  /** Assert the agent ran a shell command, judged by the same parser a Bash gate uses. */
  readonly runs: (
    program: string,
    opts?: { readonly force?: boolean },
  ) => Check<Trace | Run>;
  /** Assert a skill fired in the run without erroring, on any harness that reports skills. */
  readonly skill: (id: string) => Check<Trace | Run>;
  /** Assert the final reply (or every reply) contains a string or matches a pattern. */
  readonly output: (
    matcher: string | Readonly<RegExp>,
    opts?: OutputOptions,
  ) => Check<Trace | Run>;
  /** Assert text actually reached the model, such as an expanded command or a hook's injected context. A harness test's check: no eval's run can answer it. */
  readonly received: (matcher: string | Readonly<RegExp>) => Check<Trace>;
  /**
   * Assert a hook fired for an event, and optionally that it blocked or
   * allowed. Judges a harness test's hooks, or the one hook run a `runHook`
   * result describes; an eval's run records no hook, so there it cannot tell.
   */
  readonly hook: (
    event: string | Readonly<RegExp>,
    opts?: HookFiredOptions,
  ) => Check<
    | Pick<Trace, "hooks">
    | Run
    | (Pick<HookRunResult, "ran" | "verdict" | "exitCode" | "event"> &
        Partial<Pick<HookRunResult, "decision" | "stderr">>)
  >;
  /** Assert how many model turns the agent took, to prove a back-and-forth or cap a runaway loop. */
  readonly turns: (opts: TurnsOptions) => Check<Trace | Run>;
  /** Assert which files a run wrote, or that it wrote none. With exact paths it also judges an eval's run, through a promise. */
  readonly writes: {
    (opts: PathWritesOptions): PathWritesCheck;
    (opts: WritesOptions): Check<Pick<HookRunResult, "filesWritten">>;
  };
  /** Assert a named subagent ran and passed nested checks over its own calls. */
  readonly subagent: (
    name: string,
    checks: readonly Check<Trace>[],
  ) => Check<Trace | Run>;
  /** Assert the agent called a given tool on a given MCP server. */
  readonly mcp: (server: string, toolName: string) => Check<Trace | Run>;
  /** Assert a run stayed under a dollar budget. */
  readonly cost: (opts: {
    readonly maxUsd: number;
  }) => Check<{ readonly usage: EvalUsage | RunUsage }>;
  /** Assert a run finished within a wall-clock budget. */
  readonly latency: (opts: {
    readonly maxMs: number;
  }) => Check<{ readonly usage: EvalUsage | RunUsage }>;
  /** Assert a run stayed inside a token budget. */
  readonly tokens: (
    budget: TokenBudget,
  ) => Check<{ readonly usage: EvalUsage | RunUsage }>;
  /** Assert a hook's text reached the model, the check a nudge hook's test needs. */
  readonly delivered: () => Check<
    Pick<HookRunResult, "delivery" | "exitCode" | "ran" | "conditionReason">
  >;
  /** Assert which hosts a run reached over the network, or that it reached none. */
  readonly egress: (
    opts: EgressOptions,
  ) => Check<{ readonly egress: readonly EgressAttempt[] }>;
  /** Assert a subagent's output ends with a result block on the expected track of its result contract. */
  readonly experimental_agentResult: (
    expect: AgentResultExpectation,
    contract?: OutputContract,
  ) => Check<Pick<Trace, "output" | "outputNotCaptured">>;
  /** testbud builds the one vocabulary, so a later release may add a check. */
  readonly "~unconstructible": never;
}

/**
 * The members of {@link check}, bound to {@link CheckVocabulary} key for key: an
 * extra member here is an excess-property error, a missing one a missing-property
 * error.
 */
const checkMembers = {
  tool: toolCheck,
  onlyTools,
  toolSequence,
  runs,
  skill,
  output,
  received,
  hook: hookFiredCheck,
  turns,
  writes,
  subagent,
  mcp,
  cost,
  latency,
  tokens,
  // what a hook or script run did beyond its decision (src/effect-checks.ts)
  delivered,
  egress,
  // a subagent's railway result block, read as a check
  experimental_agentResult,
} satisfies Unsealed<CheckVocabulary>;

/** The call signature of {@link check}: sealing compares its members only. */
const callable: <T>(name: string, fn: (target: T) => boolean) => Check<T> =
  customCheck;

/**
 * The check vocabulary as one object: call it for a named custom check, reach
 * every built-in one as a member.
 *
 * ```ts
 * import { check, assertChecks } from "testbud";
 *
 * assertChecks(trace, [
 *   check.tool("Read"),
 *   check.tool("Write", { max: 1 }),            // a bound: at most one Write
 *   check.toolSequence(["Read", "Edit"]),        // in this order, gaps allowed
 *   check.runs("git push", { force: true }),     // the shell parser, any spelling
 *   check.skill("my-plugin:greet"),              // asks the harness's adapter
 *   check("every Edit follows a Read", (t) => …), // anything else, named
 * ]);
 * ```
 *
 * One form for every assertion: each member is data that evaluates to
 * pass/fail with an actionable message and serializes for reports, so the same
 * line asserts on one run and scores a rate across many (`measure`, `fired:`).
 * Members that also exist as plain functions (`tool`, `skill`, …) are the same
 * checks; the members accept more where noted (a RegExp name, `{ min, max }`,
 * `{ blocked }`).
 *
 * @public
 */
export const check: CheckVocabulary = seal<CheckVocabulary>(
  // eslint-disable-next-line functional/immutable-data -- a callable with members, built the way experimental_stub and experimental_agent are
  Object.assign(callable, checkMembers),
);
