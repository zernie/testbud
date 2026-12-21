/**
 * Pure rule over `SKILL.md` text that the eval tier applies before a run: a
 * skill reduced to its trigger surface (frontmatter kept, body stubbed). The
 * filesystem side — packaging skills into a plugin dir — stays with the run
 * pipeline in `src/eval.ts`.
 */
import { frontmatterBody } from "./frontmatter-read.js";

/**
 * Rewrite a SKILL.md to keep its YAML frontmatter (the trigger surface — name +
 * description) but replace the body with a no-op stub. Trigger-rate is a property
 * of the frontmatter ONLY: the model picks a skill from its name + description
 * before the body is ever loaded, so the body is causally downstream of selection
 * and irrelevant to whether the skill fires. Stubbing it lets a trigger run stop
 * AT selection instead of executing an expensive multi-step procedure — cheaper,
 * faster, and side-effect-free, without changing what's measured. Pure.
 */
export function stubSkillBody(skillMd: string): string {
  // The shared reader says where the frontmatter ends (a BOM, CRLF and a
  // legacy stamp comment above the fence included); everything before that
  // point is kept byte for byte, so the stub lists exactly as the original.
  const head = skillMd.slice(
    0,
    skillMd.length - frontmatterBody(skillMd).length,
  );
  const frontmatter = head === "" ? "" : `${head}\n`;
  return `${frontmatter}\nThis skill was selected (trigger-test stub). Acknowledge and stop — do not perform any actions.\n`;
}
