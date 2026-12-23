/**
 * What the batteries that measure a skill's choice (`triggerRate`, the
 * selection matrix) share: one parse of their options, the setup half of them
 * as each run's request takes it, and the skill an author's word names among
 * those the setup loads.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import { movedFieldWhy } from "./core/eval-kit/moved-fields.js";
import { frozenCopy } from "./core/eval-kit/piece.js";
import { skillNamed, type LoadedSkill } from "./core/eval-kit/loaded-skills.js";
import type { RunRequest } from "./core/eval-kit/run.js";
import type { InputReader } from "./core/eval-kit/samples.js";
import { definedOnly, type AgentSetup } from "./core/agent-setup.js";

/**
 * `raw` read by `schema` from a frozen copy, so nothing a part reads is the
 * caller's object. A field written as `undefined` is absent; an unknown one is
 * refused, not stripped, with the new spelling where it moved.
 */
export function batteryOptions<T>(
  who: string,
  schema: Schema.Decoder<T>,
  raw: object,
): T {
  const fields = definedOnly(raw);
  const moved = movedFieldWhy(fields);
  if (moved !== undefined) throw new TypeError(`${who}: ${moved}`);
  try {
    return Schema.decodeUnknownSync(schema)(frozenCopy(fields), {
      onExcessProperty: "error",
    });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new TypeError(`${who}: ${why.replace(/\n\s*/g, " ")}`, { cause: e });
  }
}

/** A run of `setup` on `prompt` that stops at selection: its extensions' skill bodies are stubbed. */
export const selectionRun = (
  setup: AgentSetup,
  prompt: string,
): RunRequest => ({
  ...setup,
  prompt,
  ...((setup.extensions ?? []).length > 0 ? { stubSkillBodies: true } : {}),
});

/** The skills `setup` loads. */
export const poolOf = (
  setup: AgentSetup,
  io: InputReader,
): readonly LoadedSkill[] => io.skills(setup);

/** The skill `word` names in `pool`; throws where it names none or several. */
export function skillIn(
  who: string,
  word: string,
  pool: readonly LoadedSkill[],
): LoadedSkill {
  const named = skillNamed(word, pool);
  switch (named.kind) {
    case "one":
      return named.skill;
    case "several":
      throw new TypeError(`${who}: skill ${named.why}`);
    case "none":
      throw new TypeError(
        `${who}: the setup loads no skill ${JSON.stringify(word)}; it loads ${pool.map((s) => s.id).join(", ") || "none: name them in extensions or project"}`,
      );
  }
}
