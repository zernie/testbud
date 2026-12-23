/**
 * SETUP: what one run of an agent starts in, in the same words wherever a run
 * is described (an eval's request, an A/B's arm, a battery). The harness's own
 * options are not here: they are in the harness value (`./harness-value.ts`).
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { SandboxOption } from "./confinement.js";
import { isHarness, NOT_MADE, type Harness } from "./harness-value.js";
import { ownFields } from "./own-fields.js";
import {
  projectSchema,
  relPath,
  type Extension,
  type Project,
} from "./project.js";
import { sandboxOptionProblem } from "./script-options.js";

/**
 * What an extension is: `"plugin"`, a plugin dir; `"skills"`, a loose dir of
 * `<name>/SKILL.md` folders; or a harness's own kind, `<vendor>:<name>`.
 *
 * @public
 */
export type ExtensionKind = "plugin" | "skills" | `${string}:${string}`;

/**
 * What a run starts in, whatever harness runs it.
 *
 * @public
 */
export interface Setup {
  /** The project the agent starts in: `{ dir }`, a copy of a git work tree, or `{ files }`, a made-up one. */
  readonly project?: Project;
  /** The plugins and loose skills installed for the run, beside the project's own. */
  readonly extensions?: readonly Extension<ExtensionKind>[];
  /**
   * How long the whole run may go, in ms, above 0, every subagent it starts
   * included; absent: the harness's default.
   */
  readonly timeoutMs?: number;
  /**
   * The run's sandbox: `"auto"` (the default), `"strict"`,
   * `{ external: "<what isolates it>" }` or
   * `{ dangerouslyUnsandboxed: "<why>" }`.
   */
  readonly sandbox?: SandboxOption;
}

/**
 * A {@link Setup} with the agent that runs in it.
 *
 * @public
 */
export interface AgentSetup extends Setup {
  /**
   * The harness that runs it, with its own options: `claudeCode({ ... })`,
   * `codex({ ... })`, or another adapter's. Absent: the harness the eval is
   * run on. The runs of one eval all name their harness, or none does.
   */
  readonly harness?: Harness;
  /** The model, in the harness's own words. */
  readonly model?: string;
  /** The reasoning effort, in the harness's own words. */
  readonly effort?: string | number;
}

/** A value of `T` that `is` accepts and `why` finds nothing wrong with. */
const declared = <T>(
  is: (u: unknown) => u is T,
  words: {
    readonly expected: string;
    readonly why?: (raw: T) => string | undefined;
  },
) =>
  Schema.declare(is, { expected: words.expected }).check(
    Schema.makeFilter((raw) => words.why?.(raw)),
  );

/** Any value at all, held to be a `T` once `why` says nothing: `why` is `T`'s one parser. */
const parsedBy = <T>(why: (raw: unknown) => string | undefined) =>
  declared((_u: unknown): _u is T => true, { expected: "a value", why });

/** Why `raw` is no project, in the project parser's own words. */
function projectWhy(raw: unknown): string | undefined {
  if (typeof raw === "string")
    return `project is a path as text: write project: { dir: ${JSON.stringify(raw)} }`;
  const r = projectSchema.safeParse(raw);
  return r.success
    ? undefined
    : `project ${r.error.issues[0]?.message ?? "is not a project"}`;
}

const isKind = (u: unknown): u is ExtensionKind =>
  typeof u === "string" &&
  (u === "plugin" || u === "skills" || /^[^:]+:[^:]+$/.test(u));

const KIND = declared(isKind, {
  expected: `"plugin", "skills", or a harness's own kind, "<vendor>:<name>"`,
});

const INSIDE = Schema.String.check(
  Schema.makeFilter((path) =>
    relPath(path) === undefined
      ? `includeIgnored ${JSON.stringify(path)} is not a relative path inside the extension`
      : undefined,
  ),
);

/** One extension; which kinds a harness takes is asked where the harness is known. */
const EXTENSION = Schema.Struct({
  kind: KIND,
  dir: Schema.String.check(
    Schema.makeFilter((dir) =>
      dir.trim().length > 0 ? undefined : "an extension's dir is blank",
    ),
  ),
  includeIgnored: Schema.optional(Schema.Array(INSIDE)),
});

const TIMEOUT_MS = Schema.Finite.check(
  Schema.makeFilter((ms) =>
    ms > 0
      ? undefined
      : `timeoutMs is ${String(ms)}: a run needs a time above 0 ms; leave timeoutMs out for the harness's default`,
  ),
);

/** `raw` without the fields written as `undefined`: an undefined field is an absent one. */
export const definedOnly = <T extends object>(raw: T): T =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the same record, less keys whose value is undefined, which every type that has one marks optional
  Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined),
  ) as T;

/**
 * {@link AgentSetup}'s fields as a schema reads them, for every struct that
 * takes a setup: a request, an arm, a battery's options.
 */
export const AGENT_SETUP_FIELDS = {
  harness: Schema.optional(
    parsedBy<Harness>((raw) =>
      isHarness(raw) ? undefined : `harness ${NOT_MADE}`,
    ),
  ),
  project: Schema.optional(parsedBy<Project>(projectWhy)),
  extensions: Schema.optional(Schema.Array(EXTENSION)),
  timeoutMs: Schema.optional(TIMEOUT_MS),
  sandbox: Schema.optional(
    parsedBy<SandboxOption>((raw) => sandboxOptionProblem(ownFields(raw))),
  ),
  model: Schema.optional(Schema.String),
  effort: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
};
