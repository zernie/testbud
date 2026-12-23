/**
 * An eval's setup: the words a scripted test and an eval share
 * (`./run-setup.ts`, which reads them), and the agent that runs in it. The
 * harness's own options are in the harness value (`./harness-value.ts`).
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import type { SandboxOption } from "./confinement.js";
import { isHarness, NOT_MADE, type Harness } from "./harness-value.js";
import type { Project } from "./project.js";
import { wordProblem, type Extension, type Setup } from "./run-setup.js";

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

/** Any value at all, held to be a `T` once `why` says nothing: `why` is `T`'s one parser. */
const parsedBy = <T>(why: (raw: unknown) => string | undefined) =>
  Schema.declare((_u: unknown): _u is T => true, { expected: "a value" }).check(
    Schema.makeFilter((raw) => why(raw)),
  );

/** One word of {@link Setup}, read by its one parser. */
const setupWord = <T>(word: keyof Setup) =>
  Schema.optional(parsedBy<T>((raw) => wordProblem(word, raw)));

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
  project: setupWord<Project>("project"),
  extensions: setupWord<readonly Extension[]>("extensions"),
  timeoutMs: setupWord<number>("timeoutMs"),
  sandbox: setupWord<SandboxOption>("sandbox"),
  model: Schema.optional(Schema.String),
  effort: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
};
