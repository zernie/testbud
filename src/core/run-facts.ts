/**
 * The ONE reader of what a run captured, for the check vocabulary.
 *
 * A check judges two kinds of run: a harness test's `Trace` (plain lists, a
 * turn count as a number, files read now) and an eval's `Run` (facts that say
 * whether the harness reported them, files read through a promise). Each fact
 * a check asks for is a `RunFact` here: it reads either kind and answers in
 * one shape, `Reported`, so a check gets the value or "not captured" and
 * never the run itself. A comparison of a promise with null, or of a reported
 * value with a number, has nowhere to be written.
 *
 * A fact a run did not capture is `unreported`, for every reason: the harness
 * reports none, a hand-built trace lacks the field, a field read throws
 * `CannotTellError`.
 *
 * Pure.
 */
import { CannotTellError, cannotTellWhy } from "./cannot-tell-error.js";
import { callOutcome } from "./call-outcome.js";
import type {
  EvalUsage,
  RunUsage,
  SubagentTrace,
  Trace,
} from "./eval-driver.js";
import type { RunSubagent } from "./eval-kit/run-subagent.js";
import type { Run } from "./eval-kit/run.js";
import type {
  Facts,
  HookFire,
  ModelRequest,
  SkillFacts,
  SkillFire,
  ToolCall,
} from "./harness-driver.js";
import { seal } from "./future.js";
import { reported, unreported, type Reported } from "./reported.js";

/** The two kinds of agent run a check judges. */
export type AgentRun = Trace | Run;

/** One fact of a run `T`: what a "cannot tell" calls it, and its one read. */
export interface RunFact<T, V> {
  /** The fact with its verb, as a message prints it: `"tool calls are"`. */
  readonly noun: string;
  readonly read: (run: T) => Reported<V>;
}

/** Where and why a fact is missing. */
interface Gap {
  readonly harness: string;
  readonly why: string;
}

/** True for an eval's run: only it can run a command in the final tree. */
// eslint-disable-next-line local/no-hand-rolled-guard -- it re-describes no Run: a Run is sealed and only testbud builds one, so its own member tells it from every other target
export const isEvalRun = (run: unknown): run is Run =>
  typeof run === "object" && run !== null && "sh" in run;

/** The name a message gives a run whose facts nobody recorded. */
const HAND_BUILT = "a hand-built run";
const EVAL_TIER = "the eval tier";
const SUBAGENT = "subagent";

const noField = <V>(field: string): Reported<V> =>
  unreported(HAND_BUILT, `it has no \`${field}\``);

/** The gap a `CannotTellError` names. */
function gapOf(e: Readonly<CannotTellError>): Gap {
  const first = e.results.find((r) => r.verdict === "unknown");
  return { harness: first?.harness ?? HAND_BUILT, why: cannotTellWhy(e) };
}

/** `read`'s answer; a field that throws "cannot tell" was not captured. */
function attempt<V>(read: () => Reported<V>): Reported<V> {
  try {
    return read();
  } catch (e) {
    if (!(e instanceof CannotTellError)) throw e;
    const gap = gapOf(e);
    return unreported(gap.harness, gap.why);
  }
}

const fact = <T, V>(
  noun: string,
  read: (run: T) => Reported<V>,
): RunFact<T, V> => ({ noun, read: (run) => attempt(() => read(run)) });

/** A list as either kind of run carries it. */
function listed<T>(
  list: readonly T[] | Facts<T> | undefined,
  field: string,
): Reported<readonly T[]> {
  if (list === undefined) return noField(field);
  if (!("observable" in list)) return reported(list);
  return list.observable
    ? reported(list.items)
    : unreported(list.harness, list.why);
}

/** Refuse a read of `what` on a trace whose run did not capture it. */
export function notCaptured(what: string, gap: Gap): never {
  throw new CannotTellError([
    {
      verdict: "unknown",
      message: `${what} not captured on ${gap.harness} (${gap.why})`,
      ...gap,
    },
  ]);
}

// ---------------------------------------------------------------- the facts

/** The tools the agent called. */
export const toolCallsFact: RunFact<AgentRun, readonly ToolCall[]> = fact(
  "tool calls are",
  (run) => listed<ToolCall>(run.toolCalls, "toolCalls"),
);

/**
 * The whole set of tools the agent used, for a check over what it did NOT
 * use. An eval's run says whether it captured the calls, so no call is a fact;
 * a trace's empty list also stands for a run that captured nothing.
 */
export const toolSetFact: RunFact<AgentRun, readonly ToolCall[]> = fact(
  "tool calls are",
  (run) => {
    const calls = toolCallsFact.read(run);
    const bare = calls.state === "reported" && calls.value.length === 0;
    return bare && !isEvalRun(run)
      ? unreported(
          "a trace",
          "this trace recorded no tool calls, which is also how a run that died before its first turn looks, so nothing was captured to hold to the list",
        )
      : calls;
  },
);

/** How many model turns the run's own agent took. */
export const turnsFact: RunFact<AgentRun, number> = fact(
  "the turn count is",
  (run) => {
    const { turns } = run;
    if (typeof turns === "number") return reported(turns);
    return turns ?? noField("turns");
  },
);

/** The fields that hold a run's answer. */
type HasOutput = Pick<Trace, "output" | "outputNotCaptured">;

/** The answer the agent ended the run with. */
export const outputFact: RunFact<HasOutput, string> = fact(
  "the output is",
  (run) => {
    const gap = run.outputNotCaptured;
    if (gap !== undefined) return unreported(SUBAGENT, gap.why);
    return typeof run.output === "string"
      ? reported(run.output)
      : noField("output");
  },
);

/** Every reply the agent ended a turn with. */
export const repliesFact: RunFact<AgentRun, readonly string[]> = fact(
  "replies are",
  (run) => listed<string>(run.replies, "replies"),
);

/** The id a `Skill` tool call names. */
function skillIdOf(input: unknown): string {
  const id: unknown =
    typeof input === "object" && input !== null && "skill" in input
      ? input.skill
      : undefined;
  return typeof id === "string" ? id : "?";
}

/**
 * The skills a trace without `skills` fired, read off its `Skill` tool calls:
 * a trace built by hand, or by a runner older than that field.
 */
const firedByCalls = (calls: readonly ToolCall[]): readonly SkillFire[] =>
  calls
    .filter((c) => c.name === "Skill")
    .map((c) => ({
      id: skillIdOf(c.input),
      outcome: callOutcome(c),
      resultText: c.resultText,
    }));

/** The skills that fired, as the harness's adapter reports them. */
export const skillsFact: RunFact<AgentRun, readonly SkillFire[]> = fact(
  "skill activations are",
  (run) => {
    const facts: SkillFacts | undefined = run.skills;
    if (facts !== undefined)
      return facts.observable
        ? reported(facts.fired)
        : unreported(facts.harness, facts.why);
    const calls = toolCallsFact.read(run);
    return calls.state === "reported"
      ? reported(firedByCalls(calls.value))
      : calls;
  },
);

/** The hooks that fired. Only a harness test observes them. */
export const hooksFact: RunFact<
  Pick<Trace, "hooks"> | Run,
  readonly HookFire[]
> = fact("hook events are", (run) => {
  if (!("hooks" in run))
    return unreported(
      EVAL_TIER,
      "an eval's run records no hook event; observe the hook in a harness test, or run it alone with runHook",
    );
  return run.hooks.observable
    ? reported(run.hooks.fired)
    : unreported(run.hooks.harness, run.hooks.why);
});

/** The requests the scripted model received. Only a harness test captures them. */
export const modelRequestsFact: RunFact<Trace, readonly ModelRequest[]> = fact(
  "model requests are",
  (run) => listed<ModelRequest>(run.modelRequests, "modelRequests"),
);

/** What a run spent, in either spelling. */
export interface HasUsage {
  readonly usage: EvalUsage | RunUsage;
}

/** What the run spent; plain numbers were all reported. */
export const usageFact: RunFact<HasUsage, RunUsage> = fact(
  "usage is",
  ({ usage: u }: Partial<HasUsage>) => {
    if (u === undefined) return noField("usage");
    if (!("inputTokens" in u)) return reported(u);
    return reported({
      costUsd: reported(u.costUsd),
      durationMs: u.durationMs,
      tokens: reported({ input: u.inputTokens, output: u.outputTokens }),
      cacheTokens: reported({
        creation: u.cacheCreationTokens,
        read: u.cacheReadTokens,
      }),
    });
  },
);

// ---------------------------------------------------------------- subagents

/** What a subagent returned, as its trace spells it. */
function returned(
  output: Reported<string> | undefined,
): Pick<SubagentTrace, "output" | "outputNotCaptured"> {
  const answer = output ?? noField<string>("output");
  return answer.state === "reported"
    ? { output: answer.value }
    : { output: "", outputNotCaptured: { why: answer.why } };
}

/** An eval run's subagent, as a harness test's trace spells one. */
const asSubagentTrace = (s: RunSubagent): SubagentTrace => ({
  name: s.name,
  toolCalls: s.toolCalls,
  ...returned(s.output),
});

/** The subagents the run's own agent started. */
export const subagentsFact: RunFact<AgentRun, readonly SubagentTrace[]> = fact(
  "subagents are",
  (run) => {
    if (!isEvalRun(run))
      return listed<SubagentTrace>(run.subagents, "subagents");
    const subs = listed<RunSubagent>(
      run.experimental_subagents,
      "experimental_subagents",
    );
    return subs.state === "reported"
      ? reported(subs.value.map(asSubagentTrace))
      : subs;
  },
);

/** Why a subagent's trace holds no `what`. */
const inSubagent = (what: string): Gap => ({
  harness: SUBAGENT,
  why: `a subagent's trace carries ${what}`,
});

/**
 * One subagent's record as a trace, so a nested check reads it like a run of
 * its own: its calls and what it returned. Every other fact was not captured,
 * and reading one says so: a number or an empty list in its place would give
 * a nested check, or a predicate, the same answer whatever the subagent did.
 */
export const traceOfSubagent = (sub: SubagentTrace): Trace => {
  const partial = inSubagent("only its tool calls and its returned text");
  return seal<Trace>({
    toolCalls: sub.toolCalls,
    hooks: {
      observable: false,
      declared: [],
      ...inSubagent("no hook events"),
    },
    replies: { observable: false, ...inSubagent("only its returned text") },
    ...returned(outputFact.read(sub)),
    get modelRequests(): never {
      return notCaptured("model requests are", partial);
    },
    get turns(): never {
      return notCaptured("the turn count is", partial);
    },
    get subagents(): never {
      return notCaptured("subagents are", partial);
    },
    file: () => notCaptured("the final tree is", partial),
  });
};
