/**
 * `compile-budget` — a compiled instruction file over one of its size budgets.
 * The compiler measures; this says it at the compiled file.
 *
 * `lint` says nothing about size below `error`: at `warn` the budgets are a
 * warning of `compile` alone (`atWarn`). See docs/rules/compile-budget.md.
 */
import { sizeBudgetOptions } from "../core/config-schema.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const overIn = async ({ path, target, compiled }: Spec): Promise<Answer> =>
  ((await compiled())?.overBudget ?? []).map((why) => ({
    kind: "finding",
    path: target,
    subject: target,
    message: `${target}: ${why} (from ${path})`,
  }));

export const compileBudget = defineRule({
  id: "compile-budget",
  runs: "once",
  atWarn: "silent",
  printed: {
    heading: "Compile budget check (compile-budget)",
    annotated: "no-file",
  },
  group: "structural",
  // Exact once a threshold is chosen: a length or a count read off the spec
  // and its rendered output. The threshold is the judgment: the default stays
  // `warn`, and `testbud:recommended` sets `error`.
  bucket: "structural-closed",
  surface: ["instruction"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A compiled instruction file stays within its size budgets (command entries, sections, the Rules total).",
  detector: "checkContentBudgets",
  options: sizeBudgetOptions,
  upstreamPrevention:
    "compile measures the spec before writing; a render policy (enforce render, guidance details) meets a budget without deleting a rule",
  weights: "free",
  findings: async (repo: Pick<RepoFacts, "specs">) =>
    (await Promise.all(repo.specs().map(overIn))).flat(),
});
