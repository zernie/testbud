/**
 * What each field of a planned request means on a harness other than the one it was
 * first written for. Every field takes one of three meanings, and a new field
 * cannot be added without choosing one (`satisfies` over every key):
 *
 * - `neutral` — the same on every harness, and done by testbud itself (the
 *   prompt, the starting tree, the time budget).
 * - `translated` — testbud maps it into the harness's own shape, and refuses
 *   what has no counterpart there (a plugin dir becomes the harness's skill
 *   root; a part with no counterpart is refused before the run; a tool to
 *   intercept becomes a deny hook in the run's settings; a stubbed tool becomes
 *   a shim first on the run's PATH; the agent starts in a workspace copy).
 * - `harness-vocabulary` — passed verbatim, never translated; a harness that
 *   takes no such value refuses it before any run (a model, an effort, a tool
 *   list, a permission mode, settings, stubbed skill bodies).
 *
 * Every field that is not neutral needs a row in the support table
 * (`./field-support.ts`), which says when a harness refuses it.
 *
 * Pure: data.
 */
import type { ModeOrigin, PlannedRequest } from "./planned-request.js";

/** How a request field reaches a harness. */
export type FieldMeaning = "neutral" | "translated" | "harness-vocabulary";

const NEUTRAL = "neutral";
const TRANSLATED = "translated";
const VOCABULARY = "harness-vocabulary";

/** The meaning of every request field. */
export const REQUEST_FIELD_MEANING = {
  prompt: NEUTRAL,
  project: NEUTRAL,
  timeoutMs: NEUTRAL,
  // Where the run goes, not what the harness is told.
  sandbox: NEUTRAL,
  // Which harness: matched with the one the eval runs on (`./plan.ts`).
  harnessName: NEUTRAL,
  // Loose skills are packaged as one plugin dir, so a harness that takes no
  // plugin takes none.
  extensions: TRANSLATED,
  model: VOCABULARY,
  effort: VOCABULARY,
  tools: VOCABULARY,
  allowedTools: VOCABULARY,
  permissionMode: VOCABULARY,
  settings: VOCABULARY,
  stubSkillBodies: VOCABULARY,
  // A hook in the harness's own settings shape, written by its HookProtocol;
  // a harness with no such hook refuses the field (`RunDefaults`).
  interceptTools: TRANSLATED,
  // Shims on the run's PATH; a harness whose shell commands do not get the
  // run's PATH refuses the field (`RunDefaults`).
  experimental_stubs: TRANSLATED,
  // A copy the agent starts in: a harness that does not start its agent in
  // the run's directory refuses the field (`RunDefaults`).
  experimental_workspace: TRANSLATED,
} as const satisfies Record<
  Exclude<keyof PlannedRequest, keyof ModeOrigin>,
  FieldMeaning
>;

type Meanings = typeof REQUEST_FIELD_MEANING;

/** The request fields a harness has to act on: every one that is not neutral. */
export type HarnessField = {
  readonly [K in keyof Meanings]: Meanings[K] extends "neutral" ? never : K;
}[keyof Meanings];
