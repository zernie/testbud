# Checking skills

Lint, unit and integration say whether a skill is **well-formed, loads and works**. Whether it **fires** on the right prompts, only a real model can tell you. What each level is, with one skill taken through all three: [The three levels](../harness-testing.md#the-three-levels-unit-integration-eval).

| Step           | Proves                                                                           | Needs                    |
| -------------- | -------------------------------------------------------------------------------- | ------------------------ |
| 1. Lint        | the frontmatter parses, the description is present (20+ characters) and distinct | nothing                  |
| 2. Unit        | each script the skill runs does its job; its gates pass                          | nothing                  |
| 3. Integration | the skill loads in the real agent and stays inside its tools                     | the agent's CLI (no key) |
| 4. Eval        | it fires on the right prompts, and its output, cost and actions hold up          | a real model             |

## 1. Lint: `testbud lint` / `testbud audit`

Reads the skill files. Nothing runs.

- [`skill-missing-fence`](../rules/skill-missing-fence.md) — `SKILL.md` opens with a `---` fence; without it the frontmatter loads as body and the skill never fires.
- [`frontmatter-valid`](../rules/frontmatter-valid.md) — the `---` block parses as YAML.
- [`skill-frontmatter`](../rules/skill-frontmatter.md) — an explicit `name` and `description`.
- [`description-overlap`](../rules/description-overlap.md) — no two model-invocable skills have near-identical descriptions, so the wrong one does not fire.
- [`skill-description-budget`](../rules/skill-description-budget.md) — the description is not so long the trigger is buried.
- [`context-creep`](../rules/context-creep.md) — the skill listing the harness loads at session start fits the harness's limit.
- [`lethal-trifecta`](../rules/lethal-trifecta.md) — no skill's tools hold all three legs of the lethal trifecta at once: reading private data, taking in untrusted content, and sending data out (the audit's Safety ring).
- [`untested-skill`](../rules/untested-skill.md) — the skill ships with a test or eval.
- Off by default: [`require-skill-spec`](../rules/require-skill-spec.md) (a `.spec.ts` behind each skill), and the experimental [`skill-resource-resolves`](../rules/skill-resource-resolves.md) and [`instruction-reference-resolves`](../rules/instruction-reference-resolves.md) (paths the skill names exist; never graded).

Lint can say a description is _usable_ (present, and 20 characters or
longer; `audit` scores a shorter one as unable to trigger). It cannot say it _fires_:
the model decides that at run time, so it takes [an eval](#does-it-fire).

## 2. Unit: the skill's scripts

**A skill that is only text has nothing to unit-test.** Go to [integration](#3-integration-runharnesstest).

**A skill that runs a script:** test the script alone with `runScript`, as in
[the worked example](../harness-testing.md#one-skill-at-all-three-levels).
→ [`runScript`](../harness-testing.md#test-a-plain-program-runscript)

**A skill with `testbud:gate` markers** has its gates to test too. Its gate
ladder is the list of commands those markers name (for example `npm test`), run
in order and stopping at the first failure. Run it from a test with
`runScript("npx testbud hook-runtime run-skill skills/my-skill/SKILL.md")` and
assert the exit code (0 passed, 2 blocked). It is the one
[runtime entrypoint](../cli.md#hook-runtime-kind-runtime-entrypoints-not-typed-by-hand)
meant to be called from a test.
→ [Testing a skill](../skills.md#testing-a-skill)

## 3. Integration: `runHarnessTest`

`runHarnessTest` loads the skill the way a real session does, against a
scripted model. `check.skill(id)` asserts the skill resolved without error.
`readSkillContract` reads the skill's own `allowed-tools:` and returns ready
checks, so the tools it claims are verified rather than restated.
→ [`runHarnessTest`](../harness-testing.md#test-the-whole-setup-runharnesstest),
[Check a skill against its own `allowed-tools:`](../api/testbud.md#check-a-skill-against-its-own-allowed-tools)

A skill of your own project, in `.claude/skills/<name>/`, runs in the sandbox,
with a network that reaches only the mock model. Where no sandbox works it runs
without one and prints one line saying so. Run the test inside a git repository
(the run copies the project as git sees it):

```ts
import { readSkillContract, runHarnessTest, assertChecks } from "testbud";
import { claudeCode } from "testbud/harness/claude-code";

const c = readSkillContract(".claude/skills/my-skill"); // c.id is "my-skill"
const trace = await runHarnessTest(
  claudeCode({ allowedTools: [`Skill(${c.id})`, "Read"] }),
  {
    project: { dir: "." },
    prompt: "/my-skill",
    model: [
      { tool: "Skill", input: { skill: c.id } },
      { tool: "Read", input: { file_path: "README.md" } },
      { text: "done" },
    ],
  },
);
assertChecks(trace, [c.activation, ...c.surface]);
```

### No `claude` CLI? Skip instead of failing

`runHarnessTest` needs the `claude` CLI on `PATH`. Without it the run throws
(`WorkspaceRefusalError: … cannot read a version from claude-code --version`)
and `testbud test` reports the file as **failed** (exit `1`). A machine that
should not run this test, such as a CI job without `claude`, needs the test to
say so. Check first and call `skip(reason)` from `testbud`:

```ts
import { spawnSync } from "node:child_process";
import { skip } from "testbud";

if (spawnSync("claude", ["--version"]).error) skip("no claude CLI on PATH");
// ...then the runHarnessTest call above
```

The script exits `77` and `testbud test` prints `⊘ … SKIPPED`, still exit `0`.
Add `--no-skip` in a CI job that must run it, so a skip fails it.

A folder of skills outside the project loads as `extensions: [{ kind: "skills", dir }]`,
where `dir` holds `<name>/SKILL.md`. On Claude Code such a skill's id is
`testbud-loose-skills:<name>`. The run refuses to start when the folder holds no
skill, or when two folders hold a skill of the same name.

On Codex the run needs the `codex` CLI and `sandbox: { dangerouslyUnsandboxed: "<why>" }`,
and no check sees a skill fire. A test can prove Codex listed the skill
([Codex example](../harness-testing-codex.md#load-a-plugin-or-a-folder-of-skills)).

A skill shipped in a plugin is loaded as an extension, and an extension is
always treated as foreign code: its hooks run [confined](../safety.md#host-confinement-in-depth-whats-isolated-whats-recorded), and
with no sandbox installed the run refuses. To run a plugin you trust without
one, pass `sandbox: { dangerouslyUnsandboxed: "<why>" }`, or
`sandbox: { external: "<what isolates it>" }` inside a container.

```ts
const c = readSkillContract("skills/my-skill"); // c.id is "<plugin>:my-skill"
const trace = await runHarnessTest(
  claudeCode({ allowedTools: [`Skill(${c.id})`, "Read"] }),
  {
    project: { files: {} },
    extensions: [{ kind: "plugin", dir: "." }],
    prompt: "/my-skill",
    model: [
      { tool: "Skill", input: { skill: c.id } },
      { tool: "Read", input: { file_path: "README.md" } },
      { text: "done" },
    ],
  },
);
```

The scripted model loads the skill because the script says so. This proves
the wiring and the tool surface, never that a real model would pick it.

## 4. Eval: real model

An eval runs a real model on your Claude subscription, not a metered API key
([what it costs](../evals.md#why-you-can-afford-to-run-it)). Firing is the
first question to ask of a skill, and there are five more:

| Question                                                                | API                             | Runnable example                                                                                                                                   |
| ----------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Does it fire?](#does-it-fire)                                          | `triggerRate`                   | [`oh-my-claudecode-eval.eval.ts`](../../examples/harness/oh-my-claudecode-eval.eval.ts)                                                            |
| [Is its output right?](#is-its-output-right)                            | `abTest` + `score`              | [`skill-outcome.eval.ts`](../../examples/harness/skill-outcome.eval.ts)                                                                            |
| [What does it cost?](#what-does-it-cost)                                | `cost()` + `usage()`            | [`skill-cost.eval.ts`](../../examples/harness/skill-cost.eval.ts), [`skill-compression.eval.ts`](../../examples/harness/skill-compression.eval.ts) |
| [Does it steal a sibling's prompts?](#does-it-steal-a-siblings-prompts) | `experimental_selectionMatrix`  | [`skill-selection-collision.eval.ts`](../../examples/harness/skill-selection-collision.eval.ts)                                                    |
| [What does it try to do?](#what-does-it-try-to-do)                      | `interceptTools` + your `score` | [`intercept-tools.eval.ts`](../../examples/harness/intercept-tools.eval.ts)                                                                        |
| [Does a real side effect land?](#does-a-real-side-effect-land)          | experimental service container  | [guide](../evals.md#experimental-real-side-effect-testing)                                                                                         |

### Does it fire?

`triggerRate` sends prompts that should reach the skill (recall) and
prompts that should not (precision), and reports the rate across trials. It
stubs skill bodies, so it measures the choice, not the work.
→ [Measure a skill fires](../eval-measurements.md#triggerrate-does-a-skill-fire),
[options](../api/eval.md#triggerrate-options)

`testbud audit`, run interactively, can measure every model-invocable skill at
once with generated prompts, after asking once for consent
([lint vs audit](../audit.md#audit-vs-lint-gate-vs-report)).

### Is its output right?

Run the same task with and without the skill, then read what the agent wrote.
`score` returns a record of numbers or booleans per run, and `abTest` compares
the arms field by field, with a verdict only beyond noise.

```ts
arms: {
  no_skill: { project: { files: BASE } },
  with_skill: { project: { files: { ...BASE, "SKILL.md": SKILL } } },
},
score: async (run, ctx) => {
  const read = await run.file("COMMIT_MSG"); // present, absent, or unreadable
  if (read.state === "unreadable") return ctx.cannotTell(read.why);
  const msg = read.state === "present" ? read.text.trim() : "";
  return { followed: /^(feat|fix|chore|docs|refactor|test)(\(|:)/.test(msg) };
},
better: { followed: "higher" },
```

→ [`abTest`](../eval-measurements.md#abtest-does-a-change-move-a-metric),
[`abTest` options](../api/eval.md#abtest-options)

### What does it cost?

Every trial records what the harness reported it cost. Measure the bill beside
a correctness check, so a skill that saves money by breaking the code shows up
as a loss.

```ts
score: (run, ctx) => {
  const cost = run.usage.costUsd;
  // a harness that reported no cost is "cannot tell", never a free run
  if (cost.state !== "reported") return ctx.cannotTell(cost.why);
  return {
    cost: cost.value, // the bill
    correct: check(run), // loads the file the agent wrote and tests it
  };
},
```

For the bill alone, `score: cost()` and `report: usage()` from
`testbud/eval/score` give the mean cost and duration
([recipe](../eval-measurements.md#recipe-cost-and-duration)). With `cost()`,
`report: median()` gives the typical run, which one expensive run does not move.

### Does it steal a sibling's prompts?

Trigger rate asks each skill alone. The selection matrix installs the whole
plugin, runs each skill's prompts against all of them, and records which skill
fired. You write each skill's prompts; a run whose harness cannot report which
skill fired is cannot tell, never a run with no collision.

<!-- testbud:check -->

```ts
import { defineEval, experimental_selectionMatrix } from "testbud/eval";

export default defineEval({
  ...experimental_selectionMatrix({
    extensions: [{ kind: "plugin", dir: "./my-plugin" }],
    prompts: {
      greet: ["say hi to the team", "greet the new hire"],
      wave: ["wave at the camera"],
    },
  }),
  trials: 1,
  assert: (r) => r.collision.every((c) => c.atMost(0.2, (v) => v.rate)),
});
```

→ [The `experimental_selectionMatrix` options](../api/eval.md#experimental_selectionmatrix-options)

### What does it try to do?

`interceptTools` on a run request denies a matched tool call, so it never
runs, while the call and its arguments still land in `run.toolCalls`. A scorer
then asserts the attempt: "never pushes", "never calls the paid API".

```ts
task: (c) => ({
  prompt: c.prompt,
  interceptTools: [{ tool: "Bash", when: { command: /git push/ } }],
}),
score: (run, ctx) =>
  run.toolCalls.observable
    ? !run.toolCalls.items.some((call) => /git push/.test(call.shell ?? ""))
    : ctx.cannotTell(run.toolCalls.why),
```

→ [Preventing a model's side effects](../safety.md#preventing-a-models-side-effects-intercepttools)

### Does a real side effect land?

Experimental. The skill runs against a throwaway service container (a real
Postgres, say), and you check the state it left.
→ [Real side-effect testing](../evals.md#experimental-real-side-effect-testing)

## On Codex

What works on Codex, and why, is one table: [What works on Codex](../harnesses.md#what-works-on-codex).

## See also

- [Skills](../skills.md) — authoring a skill, gates, companion files.
- Other surfaces: [hooks](hooks.md) · [subagents](subagents.md) · [instruction files](instruction-files.md) · [output styles](output-styles.md)
