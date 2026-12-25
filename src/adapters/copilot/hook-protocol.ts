/**
 * How Copilot CLI talks to a hook process: JSON on stdin, exit 2 or
 * `permissionDecision: "deny"` to refuse. Each entry is flat, with no nested
 * `hooks` list. docs.github.com/copilot/reference/hooks-reference, read
 * 2026-12-24.
 */
import type { HookProtocol } from "../../entries/harness/kit.js";

type Entries = Readonly<Record<string, readonly unknown[]>>;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const listOf = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);

/** One nested entry of a compiled hook, as the flat ones Copilot reads. */
const flattened = (entry: unknown): readonly unknown[] =>
  isRecord(entry)
    ? listOf(entry.hooks).map((handler) =>
        isRecord(handler) && entry.matcher !== undefined
          ? { matcher: entry.matcher, ...handler }
          : handler,
      )
    : [];

const mentions = (entry: unknown, file: string): boolean =>
  JSON.stringify(entry).includes(file);

export const copilotHookProtocol: HookProtocol = {
  name: "copilot",
  blockExitCode: 2,
  denyDecisionValues: ["deny"],
  eventEnvVars: [],
  matcherStyle: "regex",
  injectableEvents: [
    "sessionStart",
    "subagentStart",
    "postToolUse",
    "postToolUseFailure",
    "notification",
  ],
  registration: (on, matcher, command) => ({
    hooks: {
      [on]: [
        {
          type: "command",
          command,
          ...(matcher === undefined ? {} : { matcher }),
        },
      ],
    },
  }),
  mergeRegistrations(existing, compiled: Entries, managedBy) {
    const hooks = isRecord(existing.hooks) ? existing.hooks : {};
    const merged = Object.entries(compiled).map(([event, entries]) => [
      event,
      [
        ...listOf(hooks[event]).filter((e) => !mentions(e, managedBy)),
        ...entries.flatMap(flattened),
      ],
    ]);
    return { ...existing, hooks: { ...hooks, ...Object.fromEntries(merged) } };
  },
};
