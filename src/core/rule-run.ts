/**
 * Runs a rule set, as one pure step: each rule that is on is asked what it
 * says, and its answer is graded (`grade-answer.ts`). The result is a list of
 * {@link RuleRun}, and everything a command shows or exits with is computed
 * from it (`src/rule-log.ts`).
 *
 * Nothing here names a rule, and nothing here can hide one: a rule that throws
 * ends the run ({@link RuleFailedError}).
 */
import { mergeAll } from "remeda";

import { RuleFailedError, harnessesOf } from "./apply-rules.js";
import {
  graded,
  type GradedItem,
  type Places,
  type RuleSettings,
} from "./grade-answer.js";
import type { NonEmpty } from "./harness-evidence.js";
import { inOrder } from "./in-order.js";
import { inheritedAsOne } from "./inherited-finding.js";
import type {
  Answer,
  EditedFile,
  RepoFacts,
  RuleNeed,
  RuleSpec,
  RuleThatRuns,
  ScanInput,
} from "./rule.js";

/** What one rule said where it was asked. */
export interface RuleRun<R extends RuleSpec = RuleSpec> {
  readonly rule: R;
  readonly said: readonly GradedItem[];
}

/** The rules to ask, and what the config says of them. */
export interface RulesOn<R extends RuleSpec> {
  readonly rules: readonly R[];
  readonly settings: RuleSettings;
}

/** One plugin of the run, as the harnesses that read it load it. */
export interface PluginRead extends Pick<Places, "at"> {
  readonly scan: () => ScanInput;
  readonly harnesses: NonEmpty<string>;
  readonly has: (need: RuleNeed) => boolean;
}

/** The repository, or one file of it. */
export interface RootRead<Facts> extends Places {
  readonly facts: Facts;
}

/** How a line names the harness capability a rule needs. */
const NEEDS: Readonly<Record<RuleNeed, string>> = {
  subagents: "subagents",
  shellHooks: "shell hooks",
};

/** The rules of the set that run at one moment and are on somewhere. */
const thoseOn = <R extends RuleSpec, When extends RuleSpec["runs"]>(
  { rules, settings }: RulesOn<R>,
  when: When,
): readonly (R & RuleThatRuns<When>)[] =>
  rules.filter(
    (r): r is R & RuleThatRuns<When> =>
      r.runs === when && settings.mayFire(r.id),
  );

/**
 * The options of every rule that carries `schema`. Rules that share ONE schema
 * share one value, so an option written beside any of them holds for each:
 * merged in the order of the set.
 */
export const optionsUnder = <T>(
  schema: { readonly parse: (written: unknown) => T },
  { rules, settings }: RulesOn<RuleSpec>,
): T =>
  schema.parse(
    mergeAll(
      rules
        .filter((r) => Object.is(r.options, schema))
        .flatMap((r) => settings.optionsOf(r.id) ?? []),
    ),
  );

const optionsFor = (rule: RuleSpec, on: RulesOn<RuleSpec>): unknown =>
  rule.options && optionsUnder(rule.options, on);

/** What one rule says of one plugin. */
function saidOf(
  rule: RuleThatRuns<"per-plugin">,
  on: RulesOn<RuleSpec>,
  plugin: PluginRead,
): readonly GradedItem[] {
  if (rule.needs !== undefined && !plugin.has(rule.needs)) {
    const names = plugin.harnesses.join(", ");
    const message = `n/a: no selected agent has ${NEEDS[rule.needs]} (${names})`;
    return [{ kind: "n/a", message }];
  }
  const scan = plugin.scan();
  const loading = () => harnessesOf(scan);
  const g = { rule, settings: on.settings, at: plugin.at, loading };
  const answer = rule.findings(scan, optionsFor(rule, on));
  return inheritedAsOne(rule.inherited, graded(g, answer));
}

/** What the rules asked per plugin say of one plugin. */
export const askPlugin = <R extends RuleSpec>(
  on: RulesOn<R>,
  plugin: PluginRead,
): readonly RuleRun<R>[] =>
  thoseOn(on, "per-plugin").map((rule) => {
    try {
      return { rule, said: saidOf(rule, on, plugin) };
    } catch (cause) {
      throw new RuleFailedError(rule.id, cause);
    }
  });

/** Whether a rule is on for a file the facts name. */
const onAt =
  (rule: string, { settings }: RulesOn<RuleSpec>, { at }: Places) =>
  (path: string): boolean =>
    settings.severityAt(rule, at(path)) !== false;

/** The facts as one rule sees them: no instruction file that it is off for. */
const seenWhere = (
  facts: RepoFacts,
  isOn: (path: string) => boolean,
): RepoFacts => ({
  ...facts,
  instructionFiles: () =>
    facts.instructionFiles().filter(({ path }) => isOn(path)),
});

/** Asks each rule in turn, and grades what it says; a failure names its rule. */
const askInTurn = <R extends RuleSpec>(
  { rules, settings }: RulesOn<R>,
  places: Places,
  ask: (rule: R) => Answer<string> | Promise<Answer<string>>,
): Promise<readonly RuleRun<R>[]> =>
  inOrder(rules, async (rule) => {
    try {
      const said = graded({ rule, settings, ...places }, await ask(rule));
      return { rule, said };
    } catch (cause) {
      throw new RuleFailedError(rule.id, cause);
    }
  });

/** What the rules asked once say of the repository. */
export const askRepository = <R extends RuleSpec>(
  on: RulesOn<R>,
  { facts, ...places }: RootRead<RepoFacts>,
): Promise<readonly RuleRun<R>[]> =>
  askInTurn({ ...on, rules: thoseOn(on, "once") }, places, (rule) =>
    rule.findings(
      seenWhere(facts, onAt(rule.id, on, places)),
      optionsFor(rule, on),
    ),
  );

/** What the rules asked on an edit say of the edited file. */
export const askEdit = <R extends RuleSpec>(
  on: RulesOn<R>,
  { facts, ...places }: RootRead<EditedFile>,
): Promise<readonly RuleRun<R>[]> =>
  askInTurn(
    {
      ...on,
      rules: thoseOn(on, "on-edit").filter(({ id }) =>
        onAt(id, on, places)(facts.path),
      ),
    },
    places,
    (rule) => rule.findings(facts, optionsFor(rule, on)),
  );
