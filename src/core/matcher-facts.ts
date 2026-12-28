/**
 * What an adapter says about its harness's hook matchers
 * (`HarnessDialect.experimental_hookMatcherSubjects`): what each event's matcher
 * is compared with, and how a matcher on tool names is read. Types only, so the
 * kit exports them without loading a check; `./matcher-subjects.ts` judges a
 * table and `./matcher-language.ts` reads a matcher by it.
 */

/**
 * What one event's matcher selects: the tool a call names, one of a closed list
 * of sources the harness reports for that event, or the text of a shell command,
 * which a regex is searched in (`^git push`). Any text can match a command, so
 * there only a regex the harness cannot compile is reported.
 *
 * @beta
 */
export type HookMatcherSubject =
  | { readonly kind: "tool-name" }
  | { readonly kind: "source"; readonly values: readonly string[] }
  | { readonly kind: "command-text" };

/**
 * What a harness takes a tool-name matcher for: names it compares whole, or a
 * regex it compiles.
 *
 * @beta
 */
export type HookMatcherForm =
  | { readonly kind: "names"; readonly names: readonly string[] }
  | {
      readonly kind: "pattern";
      /** The regex as the harness compiles it, trimmed where it trims. */
      readonly source: string;
      readonly syntax: "javascript" | "rust";
    };

/**
 * How the harness reads a matcher on tool names. The adapter answers for its
 * harness, and testbud does the regex analysis, so an adapter loads no parser.
 * Measure the answers: on 2026-12-27 five agents read one and the same matcher
 * in four ways (testbud#1540).
 *
 * @beta
 */
export interface HookToolNames {
  /** What the harness takes this matcher for. */
  readonly readMatcher: (matcher: string) => HookMatcherForm;
  /**
   * Whether a tool name in a hook event can hold this character, MCP tools
   * included: probe an MCP tool named with a dot, a colon, a slash and a space.
   * One `false` too many calls a working matcher dead, so where a server's own
   * names arrive unchanged (`MCP:<any name>`) the answer is always `true`.
   */
  readonly nameHolds: (character: string) => boolean;
  /**
   * The built-in tools as a hook event names them (`tool_name`), when that is
   * not what the model calls them (`HarnessDialect.builtinAgentTools`). A
   * compiled hook may name only these.
   */
  readonly builtin?: readonly string[];
  /**
   * Names a matcher selects a built-in tool by though the event carries another
   * (`Edit` for a call that arrives as `apply_patch`).
   */
  readonly aliases?: readonly string[];
  /**
   * The hook's own field that takes a permission rule (`Tool(pattern)`), where
   * a rule written as a matcher belongs. Absent: the harness has none.
   */
  readonly ruleField?: string;
}

/**
 * The events whose matcher subject is recorded, with the vendor artifact the
 * table was read from.
 *
 * @beta
 */
export interface HookMatcherSubjects {
  /** Each judged event and what its matcher selects; an event left out is not judged. */
  readonly events: Readonly<Record<string, HookMatcherSubject>>;
  /** How a tool-name matcher is read. Absent: no matcher is called unmatchable. */
  readonly toolNames?: HookToolNames;
  /** e.g. `"code.claude.com/docs/en/hooks § Matcher patterns, read 2026-12-09"`. */
  readonly capturedFrom: string;
}
