/**
 * What a hook event's MATCHER is compared against — a harness fact, recorded on
 * the dialect (`HarnessDialect.experimental_hookMatcherSubjects`) and read by
 * the hook matcher check (`./hook-matcher.ts`).
 *
 * A matcher is not always a tool name. On a tool event it selects the tool the
 * call names; on a lifecycle event it selects a SOURCE: Claude Code compares a
 * `SessionStart` matcher with how the session started (`startup`, `resume`, …)
 * and a `Setup` matcher with the flag that ran setup (`init`, `maintenance`).
 * Judging a source matcher against the tool catalog told oh-my-claudecode,
 * whose `SessionStart` hook carries `"matcher": "init"`, to try `Edit` (#1124).
 *
 * An event the table does not hold is not judged: the harness compares its
 * matcher with something testbud does not model (an agent type, a file name, a
 * server name), or ignores it. A dialect without the table keeps the old
 * reading, a tool name on every event, so an adapter written before it behaves
 * as it did.
 */

import type { HarnessDialect } from "./dialect.js";
import type {
  HookMatcherSubject,
  HookMatcherSubjects,
  HookToolNames,
} from "./matcher-facts.js";

/**
 * The subject of `event`'s matcher, or `null` when the table holds a matcher
 * subject testbud does not judge. No table at all means the tool-name reading.
 */
export function matcherSubjectOf(
  table: HookMatcherSubjects | undefined,
  event: string,
): HookMatcherSubject | null {
  if (table === undefined) return { kind: "tool-name" };
  // Own keys only: an event named `constructor` or `__proto__` would otherwise
  // read a property inherited from Object as its subject.
  return Object.hasOwn(table.events, event)
    ? (table.events[event] ?? null)
    : null;
}

/**
 * What is wrong with a table, one line each: an event the harness does not
 * fire, a source list that is empty or repeats a value, a built-in tool its
 * own matcher would miss, no `capturedFrom`.
 * Read by the adapter conformance kit.
 */
export function hookMatcherSubjectProblems(
  table: HookMatcherSubjects | undefined,
  {
    hookEvents,
    builtinAgentTools,
  }: Pick<HarnessDialect, "hookEvents" | "builtinAgentTools">,
): readonly string[] {
  if (table === undefined) return [];
  return [
    ...Object.entries(table.events).flatMap(([event, subject]) =>
      eventProblems(event, subject, hookEvents),
    ),
    ...(table.toolNames === undefined
      ? []
      : toolNameProblems(table.toolNames, builtinAgentTools)),
    ...(table.capturedFrom.trim() === ""
      ? ["needs `capturedFrom`: the vendor page or probe it was read from"]
      : []),
  ];
}

/**
 * The problems with how tool names are read, asked about the built-in tools:
 * one whose own name could not hold its characters, or is not read as that
 * name, would have a working matcher called dead.
 */
function toolNameProblems(
  { nameHolds, readMatcher, builtin, aliases = [] }: HookToolNames,
  agentTools: readonly string[],
): readonly string[] {
  const readsAsItself = (name: string): boolean => {
    const form = readMatcher(name);
    return form.kind === "pattern"
      ? form.source.includes(name)
      : form.names.join() === name;
  };
  return [...(builtin ?? agentTools), ...aliases].flatMap((name) => [
    ...(Array.from(name).every(nameHolds)
      ? []
      : [`\`toolNames.nameHolds\` refuses a character of its tool "${name}"`]),
    ...(readsAsItself(name)
      ? []
      : [`\`toolNames.readMatcher\` does not read "${name}" as that tool`]),
  ]);
}

/** The problems with one row of the table. */
function eventProblems(
  event: string,
  subject: HookMatcherSubject,
  hookEvents: readonly string[],
): readonly string[] {
  const unknown = hookEvents.includes(event)
    ? []
    : [`names "${event}", which is not in hookEvents`];
  if (subject.kind !== "source") return unknown;
  return [
    ...unknown,
    ...(subject.values.length === 0
      ? [`"${event}" lists no source; record it as unjudged by leaving it out`]
      : []),
    ...(new Set(subject.values).size === subject.values.length
      ? []
      : [`"${event}" lists a source twice`]),
  ];
}

/**
 * How a matcher on a SOURCE event fares: it reaches a source, it is a pattern
 * this check leaves to the regex check, or it is a single name no source holds.
 */
export type SourceMatcherVerdict =
  | { readonly kind: "fires" }
  | { readonly kind: "pattern" }
  | { readonly kind: "dead"; readonly message: string };

/** A single name: the one shape a source matcher is judged in. */
const SINGLE_NAME = /^[A-Za-z0-9_-]+$/;

/**
 * Judge a matcher on a source event. Only a single name is judged; a list or a
 * pattern is left alone, the same don't-cry-wolf line the tool checks draw. A
 * name is dead only when NO source contains it, which holds under both
 * matching styles: equality, and an unanchored regex, where `start` would
 * still reach `startup`. A name another event lists says to move the hook.
 */
export function judgeSourceMatcher(
  { event, matcher }: { readonly event: string; readonly matcher: string },
  values: readonly string[],
  table: HookMatcherSubjects | undefined,
): SourceMatcherVerdict {
  if (!SINGLE_NAME.test(matcher)) return { kind: "pattern" };
  if (values.some((v) => v.includes(matcher))) return { kind: "fires" };
  const owners = eventsWithSource(table, matcher);
  return {
    kind: "dead",
    message:
      owners.length > 0
        ? `Hook matcher \`${matcher}\` is a ${anyOf(owners)} source, not a \`${event}\` one — the hook never fires; move the hook to ${anyOf(owners)}.`
        : `Hook matcher \`${matcher}\` is not a \`${event}\` source — the hook never fires. \`${event}\` matches ${values.join(", ")}.`,
  };
}

/** `` `A` `` or `` `A` or `B` ``. */
function anyOf(names: readonly string[]): string {
  return names.map((n) => `\`${n}\``).join(" or ");
}

/** Every recorded event that lists `value` among its sources. */
function eventsWithSource(
  table: HookMatcherSubjects | undefined,
  value: string,
): readonly string[] {
  return Object.entries(table?.events ?? {}).flatMap(([event, subject]) =>
    subject.kind === "source" && subject.values.includes(value) ? [event] : [],
  );
}
