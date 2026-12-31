/**
 * The probe `skill-load`: whether an agent offers the model a skill whose file
 * lacks a header or a description. `../skill-load.real-agent.test.ts` asks the same
 * of what `audit` says; here the bare fact is recorded.
 */
import { entries, mapKeys, mapValues, pickBy } from "remeda";
import * as Schema from "effect/Schema";

import type { HarnessDialect } from "../core/dialect.js";
import type { SkillGap } from "../core/skill-load-rules.js";
import { layDown } from "./mcp-repositories.test-support.js";
import { SKILL_FILES, type SkillFile } from "./skill-lacks.test-support.js";

/** The skill with nothing missing: every session that worked offers it. */
const CONTROL = "whole";

const files: Readonly<Record<string, SkillFile>> = SKILL_FILES;
/** Each file testbud judges, by the gap it has. */
const GAPS: Readonly<Record<string, SkillGap>> = Object.fromEntries(
  entries(files).flatMap(([skill, { lacks }]) => {
    if (lacks === null || lacks === "not-judged") return [];
    return [[skill, lacks === "opening-line" ? "no-header" : lacks]];
  }),
);

const decode = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      skill: Schema.Literals(Object.keys(GAPS)),
      offered: Schema.Boolean,
    }),
  ),
);

export const skillLoad = {
  differences: (
    { name, experimental_skillLoad: rules }: HarnessDialect,
    recorded: unknown,
  ): readonly string[] => {
    if (rules === undefined)
      throw new Error(`${name} does not say which skills it loads`);
    return decode(recorded)
      .map((row) => ({ ...row, says: rules.byGap[GAPS[row.skill]] }))
      .filter(({ offered, says }) => says !== (offered ? "listed" : "left-out"))
      .map(
        ({ skill, offered, says }) =>
          `skill "${skill}": the agent ${offered ? "offers" : "leaves out"} it, the dialect says ${String(says)}`,
      );
  },
};

/** Writes the skills below `cwd` in the agent's own folder; their paths and text. */
export function skillFiles(cwd: string, folder: string) {
  const asked = mapValues(
    pickBy(files, (_, skill) => skill === CONTROL || skill in GAPS),
    ({ text }) => text,
  );
  const written = mapKeys(asked, (skill) => `${folder}/${skill}/SKILL.md`);
  layDown(cwd, written);
  return written;
}

/** The answer, given the name of every skill a session offered. */
export function skillAnswer(offered: readonly string[]) {
  if (!offered.includes(CONTROL))
    throw new Error(
      `the whole skill was not offered, so this session answers nothing. It offered: ${offered.join(", ") || "(no skill)"}`,
    );
  return Object.keys(GAPS).map((skill) => ({
    skill,
    offered: offered.includes(skill),
  }));
}
