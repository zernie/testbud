/**
 * What each `RunRequest` field means on a harness other than the one it was
 * first written for. Every field takes one of three meanings, and a new field
 * cannot be added without choosing one (`satisfies` over every key):
 *
 * - `neutral` — the same on every harness (the prompt, the starting tree, the
 *   time budget, a loose skills dir).
 * - `translated` — testbud maps it into the harness's own shape, and refuses
 *   what has no counterpart there (a plugin dir becomes the harness's skill
 *   root; a part with no counterpart is refused before the run; a tool to
 *   intercept becomes a deny hook in the run's settings; a stubbed tool becomes
 *   a shim first on the run's PATH).
 * - `harness-vocabulary` — passed verbatim, never translated; a harness that
 *   takes no such value refuses it before any run (a model, an effort, a tool
 *   list, settings, stubbed skill bodies).
 *
 * Pure: data.
 */
import type { RunRequest } from "./run.js";

/** How a request field reaches a harness. */
export type FieldMeaning = "neutral" | "translated" | "harness-vocabulary";

const NEUTRAL = "neutral";
const VOCABULARY = "harness-vocabulary";

/** The meaning of every request field. */
export const REQUEST_FIELD_MEANING = {
  prompt: NEUTRAL,
  project: NEUTRAL,
  timeoutMs: NEUTRAL,
  skillsDir: NEUTRAL,
  plugin: "translated",
  model: VOCABULARY,
  effort: VOCABULARY,
  tools: VOCABULARY,
  settings: VOCABULARY,
  stubSkillBodies: VOCABULARY,
  // A hook in the harness's own settings shape, written by its HookProtocol;
  // a harness with no such hook refuses the field (`RunDefaults`).
  interceptTools: "translated",
  // Shims on the run's PATH; a harness whose shell commands do not get the
  // run's PATH refuses the field (`RunDefaults`).
  experimental_stubs: "translated",
  // The starting tree, like `project`: a harness that does not start its
  // agent in the run's directory refuses the field (`RunDefaults`).
  experimental_workspace: NEUTRAL,
} as const satisfies Record<keyof RunRequest, FieldMeaning>;
