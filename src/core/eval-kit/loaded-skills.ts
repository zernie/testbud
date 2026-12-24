/**
 * THE SKILLS A RUN LOADS, each by the name its AUTHOR gave it: `tdd`, whatever
 * the harness calls it, and `<plugin>:tdd` only where two of the run's skills
 * share the name. A project's own skill always keeps its bare name.
 *
 * WHY ONE LIST: harnesses spell a fire differently (one adds the plugin, one
 * uses the folder's name), and an eval compared on two of them has one spelling
 * to write. So the list is made once from what the setup installs; the plan
 * checks a scorer's skill against it, and the run port renames each fire by
 * it, so a check never meets a spelling the author did not write.
 *
 * Two skills one harness would spell alike cannot be told apart in a run, so
 * such a setup is refused.
 *
 * Pure.
 */
import { seal } from "../future.js";
import type { SkillFacts } from "../harness-driver.js";

/**
 * One skill a run loads, from an extension or from its project.
 *
 * @public
 */
export interface LoadedSkill {
  readonly "~unconstructible": never;
  /** What a run's `skills.fired` calls it: its name, or `<plugin>:<name>` where two loaded skills share the name. */
  readonly id: string;
  /** The folder its `SKILL.md` is in. */
  readonly name: string;
  /** The plugin that carries it; absent for the project's own. */
  readonly plugin?: string;
}

/** A skill as it was found: where, and how the harness spells its fire. */
export interface FoundSkill {
  readonly name: string;
  readonly plugin?: string;
  /** The harness's own spelling, which its parser reports. */
  readonly firesAs: string;
  /** What installs it, for a refusal. */
  readonly from: string;
}

const qualified = (s: Pick<FoundSkill, "name" | "plugin">): string =>
  s.plugin === undefined ? s.name : `${s.plugin}:${s.name}`;

/** Why two of `found` would fire under one name on `harness`, or undefined. */
function twins(
  found: readonly FoundSkill[],
  harness: string,
): string | undefined {
  const second = found.find((s, i) =>
    found.slice(0, i).some((x) => x.firesAs === s.firesAs),
  );
  if (second === undefined) return undefined;
  const from = found
    .filter((s) => s.firesAs === second.firesAs)
    .map((s) => s.from);
  return `the skill ${JSON.stringify(second.name)} comes from ${from.join(" and from ")}, and the ${harness} harness calls both "${second.firesAs}", so one would replace the other: install one of them, or rename its folder`;
}

/** The id of `s` among `found`: its bare name unless another skill has it too. */
const idOf = (s: FoundSkill, found: readonly FoundSkill[]): string =>
  found.filter((x) => x.name === s.name).length === 1 ? s.name : qualified(s);

const loadedOf = (s: FoundSkill, found: readonly FoundSkill[]): LoadedSkill =>
  seal<LoadedSkill>({
    id: idOf(s, found),
    name: s.name,
    ...(s.plugin === undefined ? {} : { plugin: s.plugin }),
  });

/** `found` by the names their author gave them; throws where the harness would spell two alike. */
export function loadedSkills(
  found: readonly FoundSkill[],
  harness: string,
): readonly LoadedSkill[] {
  const why = twins(found, harness);
  if (why !== undefined) throw new Error(why);
  return found.map((s) => loadedOf(s, found));
}

/** `facts` with each fire renamed from the harness's spelling to the author's. */
export function firesByName(
  facts: SkillFacts,
  found: readonly FoundSkill[],
): SkillFacts {
  if (!facts.observable) return facts;
  const byFire = new Map(
    found.map((s) => [s.firesAs, loadedOf(s, found)] as const),
  );
  const fired = facts.fired.map((f) => {
    const s = byFire.get(f.id);
    if (s === undefined) return f;
    const plugin = s.plugin === undefined ? {} : { plugin: s.plugin };
    return { ...f, id: s.id, ...plugin };
  });
  return { ...facts, fired };
}

/** The skill an author's word means, or why none or more than one does. */
export type SkillNamed =
  | { readonly kind: "one"; readonly skill: LoadedSkill }
  | { readonly kind: "none" }
  | { readonly kind: "several"; readonly why: string };

/**
 * The skill of `loaded` that `word` names: by its id, by `<plugin>:<name>`, or
 * by a bare name only one of them has.
 */
export function skillNamed(
  word: string,
  loaded: readonly LoadedSkill[],
): SkillNamed {
  const exact = loaded.find((s) => s.id === word || qualified(s) === word);
  if (exact !== undefined) return { kind: "one", skill: exact };
  const same = loaded.filter((s) => s.name === word).map((s) => s.id);
  return same.length === 0
    ? { kind: "none" }
    : {
        kind: "several",
        why: `"${word}" names ${same.join(" and ")}: write one of them`,
      };
}
