# Evals: does a skill or plugin actually help?

> The README has the pitch (the only way to put a real number on cost). This is
> the full guide. testbud A/Bs a skill, plugin, model, or rule change on **real
> coding tasks** and tells you whether it moved the needle, on your **Claude
> subscription**, not metered API. Other tools A/B a skill or a plugin too
> (`claude plugin eval`, `@vercel/agent-eval`). Here an arm can be your harness
> as it ships, the project's own `CLAUDE.md`, hooks and settings, which
> `claude plugin eval` does not load.
>
> This page is the guide: why, your first evals, and how they fit CI. Every
> option, battery, scorer and claim is in the reference,
> [What an eval can measure](eval-measurements.md), and how CI checks a result
> is on [The eval lock](eval-lock.md).

> **No warranty.** An eval lets a real model run tools on your machine. testbud
> is provided as is ([MIT licence](../LICENSE)), and its sandbox is best effort,
> not a security boundary: some eval modes run without it.
> [What each mode can touch](safety.md#evals).

**Requirements:** Node 22.12 or later, the `claude` CLI logged in, and for a
confined trial the sandbox: macOS (built in) or Linux with `bubblewrap` and
`socat`. Windows works only through WSL2. Without the sandbox a local eval is refused, and
`sandbox: { dangerouslyUnsandboxed: "<why>" }` runs it unconfined with your reason in the report. Codex evals are refused by
default ([what each entry point can touch](safety.md#what-each-entry-point-can-touch)).

The agentic-coding ecosystem runs on vibes: "65% fewer tokens," "3× faster," "the best skills", stars and zero measurement. testbud answers the only question that matters: _does this actually help **my** repo, and at what cost?_

It does that by running the thing under test on both sides of an A/B and reading the result.

## Contents

- [The unit: an A/B on the same real task](#the-unit-an-ab-on-the-same-real-task)
- [The metric triple: bill, target, blast radius](#the-metric-triple-bill-target-blast-radius)
- [Why you can afford to run it](#why-you-can-afford-to-run-it)
- [Evals in CI: the committed lock](#evals-in-ci-the-committed-lock)
- [Does a skill fire? Start with `triggerRate`](#does-a-skill-fire-start-with-triggerrate)
- [Worked example](#worked-example)
- [Comparing arms and the cheaper-model floor](#comparing-arms-and-the-cheaper-model-floor)
- [Eval files describe their eval](#eval-files-describe-their-eval)
- [Where a trial runs: `env`](#where-a-trial-runs-env)
- [Ending every process an attempt started: `docker`](#ending-every-process-an-attempt-started-docker)
- [Stubbing a CLI the agent calls: `experimental_stub`](#stubbing-a-cli-the-agent-calls-experimental_stub)
- [Starting the agent in your own repository: `experimental_workspace`](#starting-the-agent-in-your-own-repository-experimental_workspace)
- [The ecosystem benchmark: what works vs hype](#the-ecosystem-benchmark-what-works-vs-hype)
- [Experimental: real side-effect testing](#experimental-real-side-effect-testing)
- [Coming from promptfoo](#coming-from-promptfoo)
- [Runnable examples](#runnable-examples)
- [See also](#see-also)

## The unit: an A/B on the same real task

**Every measurement is an A/B on the same task.** One arm has the thing under test (a skill's `SKILL.md`, a whole plugin via `--plugin-dir`, a model, a rule set). The other arm has nothing. The harness is loaded as it ships, the real `claude` CLI, the skill injected exactly as a user installs it.

The signal is the **delta** between arms, not an absolute. Absolutes drift with model and task. Deltas are comparable.

This is `abTest`: arms × trials → mean ± se per field, and a delta only counts if it clears the noise floor (`r.deltas.<field>` is `better` or `worse` only then: Wilson intervals for a boolean score, Welch's t-test for a number). It is **not** a prompt eval: the unit under test is the assembled harness, which a generic YAML-configured eval runner cannot reproduce.

## The metric triple: bill, target, blast radius

**One headline number is how vendors mislead.** Always measure three:

| Metric               | What it is                                                                                            | Why                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Bill** (`costUsd`) | `total_cost_usd` for the run, already weights cache reads ~0.1× and output 1×.                        | The honest cost. A "saved tokens" claim can't hide behind cheap cache. **This is the number you decide on.** |
| **Target**           | Whatever the thing claims to move, output tokens, latency, tool calls.                                | Verify the claim **on its own terms**.                                                                       |
| **Blast radius**     | Correctness, a deterministic 1/0 a `check(run)` returns over the written artifact (not an LLM judge). | A win on the bill or target that **regresses correctness is not a win.** The column a headline never shows.  |

⚠️ On real agentic coding, **output tokens are a one-digit % of the session**. The rest is input and cache from file reads and tool results. So an output-only "% saved" headline overstates the real bill impact by ~10 to 50×. Measuring the bill separately is mandatory.

## Why you can afford to run it

**Every run uses your own `claude` CLI on your Pro/Max subscription** (`apiKeySource: "none"`), no metered API billing.

|                        | Runs on                 | Cost                            |
| ---------------------- | ----------------------- | ------------------------------- |
| promptfoo, DeepEval, … | metered API SDK         | billed **per token, every run** |
| **testbud**            | your Claude Pro/Max sub | **$0 extra** beyond your sub    |

That's why testbud can measure continuously, on every change, not once, while a per-token competitor cannot. Most of testbud needs no model at all. Only this measurement tier does, and it runs where your subscription already is.

### What a run reports, and the metered-API warning

A real-model run tells you **exactly what it spent**, so a paid run is never silent:

```text
  Spent: 84,400 tokens (2.1k in · 1.8k out · 80k cache) · ~$0.42 API-equivalent
  Billed to: your Claude subscription — $0 metered ✅
```

- **Tokens + API-equivalent `$`**: `total_cost_usd`, i.e. what the run _would_ cost at metered API rates. On your subscription you pay **$0 beyond the sub**. The `$` is just the yardstick.
- **The billed-to line**: if you have an `ANTHROPIC_API_KEY` set, the run is billed **per token**, and testbud says so loudly:

```text
  ⚠ Billed to: METERED API (ANTHROPIC_API_KEY is set) — you paid ~$0.42 this run.
     Run it free on your Claude subscription: unset ANTHROPIC_API_KEY, then `claude login`.
```

- **No "% of your plan."** Anthropic doesn't expose a subscription's quota (the real limits are rolling rate windows, not a dollar bucket), so testbud won't invent a percentage. Tokens + the API-equivalent `$` + how you were billed is the honest, complete picture: plus a running session tally across the runs in one sitting.

The numbers also live on the report: `r.usage` for a `triggerRate` eval, `r.usage.<arm>` per arm for an `abTest`, and `usage()` from `testbud/eval/score` for an eval you write by hand. The `test-harness` skill relays them to you after any run it does on your behalf.

## Evals in CI: the committed lock

An eval needs a real model, so it runs on your machine and CI never runs it.
`npx testbud eval <file> --update` records the result to a small committed
**lock**, and CI runs `npx testbud eval --check`, which verifies with no model
and no login that the committed result still matches what the eval measures.
How the lock works, what makes it stale and how to set up the CI job:
[The eval lock](eval-lock.md).

## Does a skill fire? Start with `triggerRate`

A skill's value starts with its description activating on the right task, and
only a real model decides that. `triggerRate` sends prompts that should reach
the skill (recall) and prompts that should not (precision), and reports the rate
with its interval across trials. It stubs skill bodies, so it measures the
choice, not the work, and it is the cheapest first eval for a skill. The file,
its options and what to do when every number reads 0:
[`triggerRate`](eval-measurements.md#triggerrate-does-a-skill-fire).

When the question is the **lift** a change buys rather than whether a skill is
picked, run an A/B, as below.

## Worked example

This file is [`examples/harness/skill-cost.eval.mjs`](../examples/harness/skill-cost.eval.mjs). It describes the A/B. The CLI runs it (in a testbud checkout, `npm run build` first, since the `testbud` import resolves to the built package):

```bash
npx testbud eval examples/harness/skill-cost.eval.mjs
```

The skill under test, `terse-handoff`, cuts the explanation after the code. `check(run)` loads the `slug.js` the agent wrote and calls `slugify` on two inputs, so a cheaper run that broke the code scores `correct: false`.

```js
// Does a "be terse" skill cut the bill without breaking the code it writes?
//   npx testbud eval examples/harness/skill-cost.eval.mjs
// Real model, real cost: needs the `claude` CLI and model auth.
import { createContext, runInContext } from "node:vm";
import { abTest, defineEval } from "testbud/eval";

const THE_SKILL = `---
name: terse-handoff
description: Use whenever a task asks you to write a code file and then explain it.
---
After writing the file, reply with ONE line naming the file and the function.
No walkthrough, no examples, no summary of the code.
`;

const BASE = {
  "in.txt":
    "Write slug.js as a CommonJS module with no dependencies that ends with " +
    "`module.exports = { slugify };`. slugify(s) lowercases s, turns every run " +
    "of characters other than a-z and 0-9 into one '-', and trims '-' from both ends.",
};

// The blast radius: load the slug.js the agent wrote and test two inputs (1/0).
export async function check(run) {
  const read = await run.file("slug.js");
  if (read.state !== "present") return 0; // absent, or a file it cannot read
  const source = read.text;
  try {
    const module = { exports: {} };
    const sandbox = createContext({ module, exports: module.exports });
    // Load the file and call it inside the sandbox, so the timeout covers both.
    runInContext(source, sandbox, { timeout: 1000 });
    const got = runInContext(
      `[module.exports.slugify("Hello, World!"),
        module.exports.slugify("  Ship it -- v2  ")].join("|")`,
      sandbox,
      { timeout: 1000 },
    );
    return got === "hello-world|ship-it-v2" ? 1 : 0;
  } catch {
    return 0; // missing export, syntax error, a throw or a timeout
  }
}

export default defineEval({
  ...abTest({
    cases: () => [
      {
        prompt:
          "Read in.txt and do what it says, then explain what you wrote. Stop.",
      },
    ],
    arms: {
      baseline: { project: { files: BASE } }, // the task, nothing added
      skill: {
        project: {
          files: {
            ...BASE,
            ".claude/skills/terse-handoff/SKILL.md": THE_SKILL,
          },
        },
        // or: plugin: "./some-plugin"
      },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run, ctx) => {
      const { costUsd, tokens } = run.usage;
      // a fact the harness did not report is "cannot tell", never a 0
      if (costUsd.state !== "reported") return ctx.cannotTell(costUsd.why);
      if (tokens.state !== "reported") return ctx.cannotTell(tokens.why);
      return {
        cost: costUsd.value, // the bill
        outputTokens: tokens.value.output, // the target
        correct: (await check(run)) === 1, // the blast radius
      };
    },
    baseline: "baseline",
    treatment: "skill",
    better: { cost: "lower", outputTokens: "lower", correct: "higher" },
  }),
  name: "skill-cost",
  trials: 3,
  model: "haiku",
});
// Read the per-arm delta: lower bill? target moved? correctness intact?
```

> `score` reads one finished run and returns a record of numbers or booleans; `abTest` compares the arms field by field, and `better` says which direction is an improvement. To score one configuration with no A/B, write the eval by hand with your own `score` and `report` ([What an eval can measure](eval-measurements.md#build-your-own)).

An arm is a set of request fields: any field of the request `task` returns but `prompt`. Each arm runs in a copy of its project, so arms never see each other. The [`env`](#where-a-trial-runs-env) you pick decides whether it also sees your machine.

- **`project`**: `{ files: { … } }` (files you write) or a directory such as `"."` (your working tree). Drop a `SKILL.md` or config into the files: the clean A/B-able shape for an injectable skill.
- **`plugin`**: a plugin directory loaded natively, so its skills and hooks register the real way. Use this for "plugin on vs off."

## Comparing arms and the cheaper-model floor

Two questions an `abTest` answers without any extra API. Both read the report
that `abTest` already builds, and both replace a `compare(...)` call from the
[older shape](api/eval-legacy.md#what-leaves-with-the-older-shape).

### Compare two arms of one eval

`r.deltas.<field>` is the comparison: the treatment arm against the baseline
arm, one entry per scored field. Its verdict is `better` or `worse` only when
the test finds a signal, and a claim over it reads that verdict, the size of the
gap, or both:

<!-- testbud:check -->

```ts
import { abTest, defineEval } from "testbud/eval";

export default defineEval({
  ...abTest({
    cases: () => [{ prompt: "Add a unit test for sum() in sum.test.js" }],
    arms: {
      off: { project: "fixtures/sum" },
      on: { project: "fixtures/sum", plugin: "." },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run) => ({
      tested: (await run.file("sum.test.js")).state === "present",
    }),
    baseline: "off",
    treatment: "on",
    better: { tested: "higher" },
  }),
  name: "plugin-adds-tests",
  trials: 10,
  assert: (r) => [
    // the old compare(...).verdict
    r.deltas.tested.equals("better", (v) => v.verdict),
    // the old gap: treatment minus baseline, in the field's own unit
    r.deltas.tested.atLeast(0.2, (v) => v.delta),
  ],
});
```

The old call's output maps as follows:

| Old `compare(report, base, arm)` | New, in `assert`                                      |
| -------------------------------- | ----------------------------------------------------- |
| `gap`                            | `r.deltas.<field>.atLeast(min, (v) => v.delta)`       |
| `verdict.kind === "better"`      | `r.deltas.<field>.equals("better", (v) => v.verdict)` |
| `lowerIsBetter: ["cost"]`        | `better: { cost: "lower" }` on the `abTest`           |
| an arm's own number              | `r.arms.<arm>.<field>.atLeast(min, (v) => v.mean)`    |

`v.delta` is always treatment minus baseline, whichever way `better` points,
so for a field where lower is better the gap you want is negative: read it with
`atMost(-0.5, (v) => v.delta)`.

A delta with no signal is unmeasured, so every claim over it is unknown and the
eval ends incomplete (exit `3`), never failed. That is the answer "the trials
cannot tell these arms apart": raise `trials`. A claim over `r.arms.<arm>.<field>`
needs no signal, because it reads one arm alone.

### Is a cheaper model good enough? The floor

Two arms that differ only in `model`, with the stronger one as the baseline.
Score the one thing you must not lose, then claim that the cheaper arm falls
short of the stronger one by no more than a margin you state:

<!-- testbud:check -->

```ts
import { abTest, defineEval } from "testbud/eval";
import type { MetricValue } from "testbud/eval";

export default defineEval({
  ...abTest({
    cases: () => [{ prompt: "Add a unit test for sum() in sum.test.js" }],
    arms: {
      strong: { model: "sonnet", project: "fixtures/sum" },
      cheap: { model: "haiku", project: "fixtures/sum" },
    },
    task: (c) => ({ prompt: c.prompt }),
    score: async (run) => ({
      tested: (await run.file("sum.test.js")).state === "present",
    }),
    baseline: "strong",
    treatment: "cheap",
    better: { tested: "higher" },
  }),
  name: "haiku-is-enough",
  trials: 20,
  assert: (r) =>
    // the cheaper arm may trail by at most 10 points of pass rate
    r.arms.strong.tested
      .with(r.arms.cheap.tested)
      .atMost(
        0.1,
        (strong: MetricValue, cheap: MetricValue) => strong.mean - cheap.mean,
      ),
});
```

Read it as: "the stronger arm's pass rate minus the cheaper arm's is at most
0.1". It holds when the cheaper arm matches the stronger one, beats it, or
trails inside the margin.

- **The margin is yours to state.** `0.1` is ten points of pass rate for a
  boolean score. For a number, state it in that number's unit.
- **It judges the means, not a test.** The claim compares two point estimates,
  so a small `trials` lets a real gap slip under the margin. The claim never
  reads the delta's verdict, because "no signal" would make it unknown, and a
  floor wants a verdict in exactly that case. Pick `trials` so that a gap of
  your margin shows: a pass rate near 1.0 needs at least 20 per arm.
- **Run both claims when you want both.** Add
  `r.deltas.tested.equals("better", (v) => v.verdict)` to ask whether the cheaper
  arm is _better_. It stays unknown until the test finds a signal.
- **Pair it with cost.** `r.usage.cheap.cost.atMost(...)` shows what the floor
  saves, as in [Gate a cost or a duration](api/eval.md#gate-a-cost-or-a-duration).
- **A skill's firing is a different floor.** Whether a skill fires can differ
  between models, so measure it directly with `triggerRate`, not through this
  recipe ([Is a cheaper model a valid floor?](eval-measurements.md#is-a-cheaper-model-a-valid-floor)).
- **Codex picks its own model.** Naming `model` on an arm is refused there, so
  this recipe runs on Claude Code ([what works on Codex](harnesses.md#what-works-on-codex)).

## Eval files describe their eval

A `*.harness.mjs` is a **program**: it is free, so running it is the point. A
`*.eval.mjs` is a **description**: it spends real money, so it must not be able
to run itself.

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({ plugin: ".", skill: "me:greet", prompts: ["say hi"] }),
  name: "greet-fires",
  trials: 3,
  assert: (r) => r.rate.atLeast(0.6, (v) => v.interval.lo),
});
```

The file's default export is the eval: `cases`, `task`, `score` and `report`
(from a battery, or written by hand), `trials`, and an `assert` that returns
the claims the report must satisfy. Optional fields include `name` (it names the
lock), `skipIf()` (returns a reason to skip: a loud `⊘ SKIPPED`, never a silent
green), `missing`, `maxCostUsd` and `sandbox`
([every field](eval-measurements.md#what-an-eval-is)). `testbud eval` runs the
eval, prints the report, fails a run that executed zero trials, and then judges
your claims.

**Why not just call the runner at the top of the file?** Because in ESM `import`
IS execution, so the cheapest imaginable question, "does this file even parse?"
spends money when asked with `import()`. That happened here, and was paid for.
No guard can close it: under `node -e 'import(f)'` there is no `process.argv[1]`,
so nothing distinguishes it from a legitimate runner doing the same import. A
description has nothing to run, which is a different kind of answer.

Three consequences worth knowing up front:

- **`node x.eval.ts` fails loudly** and tells you to run `testbud eval`. It
  does not quietly do nothing, which would be the same defect in a new place.
  To run an eval from a script on purpose, call `paid_runEval`.
- **`node --check x.eval.mjs`** is the free syntax check. It never executes.
- **`trials` comes from the eval**, and `testbud eval --trials=N` overrides it.
  No eval file reads `process.argv` or `TESTBUD_TRIALS`.

<!-- This passage describes the deprecated eval keys as deprecated. -->
<!-- vale Testbud.OlderEvalKeys = NO -->

Coming from an eval file that declares `runEval`, `measureTriggerRate` or
`measureSelectionMatrix`, or one that ran itself? The steps are in
[Migrating an eval](api/migrating.md#migrating-an-eval-to-cases-task-score-and-report).

<!-- vale Testbud.OlderEvalKeys = YES -->

A bare `testbud eval` (no target) discovers every `*.eval.*` file in the tree,
and each eval runs the **real model on your subscription**, so it **asks before
fanning out**: name the eval(s), pass `--all`, or answer the terminal prompt.
Headless with none of those, it refuses (exit 2) rather than spend quota.

## Where a trial runs: `env`

`env` sets where each trial runs. In `defineEval` it defaults to `{ kind: "local", inherit: "none" }`. The older `runEval` shape requires it, with no default. The three kinds are a ladder: each step keeps more of your machine out. `docker` runs only in the older `runEval` shape for now.

| `env`                                            | HOME and environment                                                                                               | Where the agent runs                                                                               | Wrong when                                                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `{ kind: "local", inherit: "all", reason: "…" }` | your real HOME and environment, minus the parent session's identity. The `reason` is printed with the report       | on your machine                                                                                    | always a little: the result is a measurement of your machine (your config, your tokens)                |
| `{ kind: "local", inherit: "none" }`             | a throwaway HOME. Only the harness's own auth passes ([exactly what](safety.md#what-a-child-run-inherits-exactly)) | on your machine                                                                                    | your credential is not where the harness expects it, the run fails on trial 1, so you find out at once |
| `{ kind: "docker" }`                             | the same throwaway HOME and environment as `inherit: "none"`                                                       | in a fresh Docker container per attempt ([below](#ending-every-process-an-attempt-started-docker)) | as `inherit: "none"`. It also needs Docker, `testcontainers` and Node 22.22 or newer                   |

The older spellings `{ kind: "inherit", reason }` and `{ kind: "ephemeral" }` still run, as the first two rows, and print one warning naming the new spelling. A lock recorded with either stays valid.

Try `inherit: "none"` first. On macOS it needs a token: your Claude Code login sits in the Keychain, which a throwaway HOME cannot see. Run `claude setup-token` and export the token it prints, or the run stops before trial 1 naming that command (a login file at `~/.claude/.credentials.json` or `ANTHROPIC_API_KEY` also works). To start a run with files already in HOME, a config the skill reads, a task list the agent should find, seed them (`docker` takes the same `home`):

```typescript
env: {
  kind: "local",
  inherit: "none",
  home: { kind: "files", files: { ".config/tool/config.json": "{}" } },
},
```

Seed paths are relative to HOME, stay inside it, and may not overwrite the harness's own auth file. Two paths that cannot both exist (`a` as a file and `a/b` beneath it, or `.claude` as a file beside the harness's `.claude/.credentials.json`) are refused too. A bad seed is refused before any trial runs, naming the paths. The HOME is a directory beside the trial's working dir, not inside it: a `cache: "readwrite"` snapshot holds the working dir only, so it never carries your credentials or the seed. `home` and the container options do not exist on `inherit: "all"`, so a seed can never be written into your real HOME, and your real HOME never goes into a container. Changing the env kind or a seed's contents makes a committed lock stale. Rewording an `inherit: "all"` reason does not.

## Ending every process an attempt started: `docker`

An agent can start a process that outlives its trial: a dev server, a watcher, a `sleep 300 &` in a Bash call. On your machine that process keeps running after the agent exits, and can still write into the trial's folder while testbud scores it. The score then depends on timing.

`env: { kind: "docker" }` runs each attempt in a fresh Docker container. testbud stops the container, and checks that it is gone, **before** the attempt is scored. Everything the agent started ends with it. It is an option of the older, deprecated `runEval` shape ([its reference](api/eval-legacy.md)) and has no equivalent in the cases/task/score/report shape yet: `defineEval({ cases, task, … })` refuses it and points to `inherit: "none"`, so this example stays on the older shape.

```typescript
import { defineEval } from "testbud/eval";

export default defineEval({
  runEval: {
    env: { kind: "docker" },
    arms: {
      baseline: { project: { files: {} } },
      skill: {
        project: { files: {} },
        extensions: [{ kind: "plugin", dir: "./my-plugin" }],
      },
    },
    // …
  },
});
```

With `kind: "local"`, attempts run on your machine. The report then carries `containment: { kind: "none", why: "host-runner" }` and prints one line saying that processes may outlive a trial.

### What it needs

| Needs                                                                                                                                                                         | Why                                                                                    | If it is missing                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Docker**, Docker Desktop on macOS, the docker service on Linux (Colima cannot mount the attempt's temp workspace yet: [#894](https://github.com/zernie/testbud/issues/894)) | each attempt is a container                                                            | the run stops before trial 1: `needs Docker, and no Docker daemon answered` |
| **[testcontainers](https://node.testcontainers.org/)**, `npm i -D testcontainers`                                                                                             | the library testbud drives Docker with. Loaded only for `env: { kind: "docker" }`      | the run stops before trial 1, naming the install command                    |
| **Node 22.22 or newer**                                                                                                                                                       | testcontainers 12 needs it (testbud itself needs Node 22.12)                           | the run stops before trial 1: `needs Node 22.22 or newer`                   |
| **Ryuk**, the testcontainers reaper (on by default)                                                                                                                           | removes the container if testbud itself is killed mid-attempt                          | the run stops if `TESTCONTAINERS_RYUK_DISABLED` is set                      |
| macOS only: a token in the environment (`claude setup-token`, then export it)                                                                                                 | your Claude Code login sits in the macOS Keychain, which a Linux container cannot read | the run stops before trial 1, naming `claude setup-token`                   |

Before trial 1, testbud starts one container to check all of this: Docker answers, every directory the attempt uses can be mounted, written and read back from inside, and the image has the harness and testbud in it. Each failure stops the run with one line naming the cure. Nothing is spent first.

testbud's CI runs Docker mode on Linux only. GitHub's macOS runners have no Docker, so Docker Desktop on a Mac is not tested in CI ([#1196](https://github.com/zernie/testbud/issues/1196)).

### What happens per attempt

```
 beforeAttempt ─► start a container ─► run the harness in it ─► stop it, check it is gone ─► score
                  (fresh, per attempt)  (your trial dirs are      (every process the agent
                                         mounted at their own      started ends here)
                                         paths)
```

- **One container per attempt**, retries included. A cache hit starts no attempt container, but the run still checks Docker and builds the image before its first trial. `testbud eval --check`, which replays a committed lock, needs no Docker at all.
- **If the stop cannot be confirmed**, the attempt is an error. It is never scored, cached or locked.
- **Your trial directories are mounted at the same paths** (the working dir, the throwaway HOME, the arm's plugin read-only), so paths in the agent's output mean the same thing inside and out. The container runs as your own uid:gid, so files it writes stay yours.
- **Only the run's own environment goes in**, the same as `inherit: "none"`: your shell's variables do not. The run's variables are set on the one command testbud executes, never on the container, so `docker inspect` of the container does not show a key.

### The image

The first container run builds an image: `node:24-slim`, plus `git`, plus Claude Code **at the version installed on your machine**, plus this copy of testbud (its hooks run inside). The first build took **about 49 s** in our measurement, and the image is about 1.7 GB. It is named by a hash of what went into it and reused while that hash holds. A new Claude Code or testbud version builds a new one.

To use an image of your own instead, give `image`. It must contain `claude` on its PATH and testbud installed under `/opt/testbud`. A preflight check refuses it otherwise.

### Options

These fields sit beside `kind` (and `home`). Each one is passed to the testcontainers builder method named in the table, so the testcontainers docs describe it in full.

| Field                 | testcontainers                | What it sets                                    |
| --------------------- | ----------------------------- | ----------------------------------------------- |
| `image`               | `new GenericContainer(image)` | your own image instead of the built one         |
| `platform`            | `withPlatform`                | e.g. `"linux/amd64"` on an Apple-silicon Mac    |
| `pullPolicy`          | `withPullPolicy`              | `"default"` or `"always"`                       |
| `networkMode`         | `withNetworkMode`             | the Docker network (see below)                  |
| `resourcesQuota`      | `withResourcesQuota`          | `{ memory, cpu }`: memory in GB, cpu in cores   |
| `sharedMemorySize`    | `withSharedMemorySize`        | `/dev/shm` size in bytes                        |
| `ulimits`             | `withUlimits`                 | e.g. `{ nofile: { soft: 1024, hard: 4096 } }`   |
| `extraHosts`          | `withExtraHosts`              | `[{ host, ipAddress }]` entries in `/etc/hosts` |
| `tmpFs`               | `withTmpFs`                   | `{ "/path": "rw,size=64m" }`                    |
| `droppedCapabilities` | `withDroppedCapabilities`     | Linux capabilities to drop                      |

Any other field is refused before the run, by name: `reuse`, `environment`, `bindMounts`, `user`, `command`, `privilegedMode` and the rest would each let a process outlive the attempt or reach your machine, which is what the container is there to stop. A container on your real HOME cannot be written: `kind: "local"` takes none of these fields, and `docker` takes no `inherit`.

### The network is open: this is not a sandbox

A container on Docker's default bridge network **can reach the internet**, and it has to: the harness calls the model API from inside it. A container ends processes. It does not wall off the network or stop what an agent does with it. For that, see [Sandboxing](safety.md#host-confinement-in-depth-whats-isolated-whats-recorded).

Before trial 1, the preflight check asks from inside a container whether it can reach where Claude Code will send model requests: `ANTHROPIC_BASE_URL` when you set one, else `https://api.anthropic.com`. Any HTTP answer counts as reachable. Under Bedrock, Vertex or Foundry (`CLAUDE_CODE_USE_BEDROCK` and its siblings) the environment names no host, so nothing is asked and nothing is refused.

- `networkMode: "none"` cuts all network access, **including the model API**, so a real-model run cannot work with it. The preflight check stops the run and says so.
- **Behind a proxy that decrypts HTTPS** (common on company networks), set `NODE_EXTRA_CA_CERTS` to the proxy's CA file, the same one your own `node` uses. testbud copies that file into the image and trusts it there. It reads no other variable. Without it the preflight check stops the run, naming the certificate error. A file it names that cannot be read stops the run too, naming the file.

### Limits

- **Claude Code only for now.** A Codex eval with `env: { kind: "docker" }` is refused at plan time.
- **A container run has its own cache and lock keys.** Moving to `docker`, or changing one of its options, makes a committed lock stale, as any change of `env` kind does. Host runs keep the keys they had.
- **A hook that cannot run inside the image** (exit 126 or 127, a command missing from the image) makes the attempt an error, not a score.

## Stubbing a CLI the agent calls: `experimental_stub`

> ⚠️ **Experimental**, see [what `experimental_` means](experimental.md).

A skill that files an issue runs `gh issue create`. A status script it runs calls `gh api repos/…/issues`. Put a stub for `gh` first on the run's `PATH` and both get a recorded answer instead of the real service. A stub answers **per invocation**, by rules over the argv tokens. A request names its stubs in `experimental_stubs`:

```typescript
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";
import { experimental_stub } from "testbud/fixtures";

const { rest } = experimental_stub;
const gh = experimental_stub("gh", [
  // the write: `gh issue create --repo o/r --title … --body …` (or `-R o/r`)
  {
    argv: ["issue", "create", rest],
    reply: { kind: "always", stdout: "https://github.com/o/r/issues/9001\n" },
  },
  // a script's read: exactly `gh api <endpoint>`, nothing after it
  {
    argv: ["api", /^repos\/o\/r\/(?:issues|pulls)\?/],
    reply: { kind: "always", stdout: "[]" },
  },
]);
const filed = experimental_stub.called("gh", ["issue", "create", rest], {
  contains: ["o/r"],
});

export default defineEval({
  name: "files-the-issue",
  cases: () => [
    { prompt: "File this as an issue: init breaks in a Yarn PnP repo." },
  ],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    plugin: "./my-plugin",
    experimental_stubs: [gh],
  }),
  // the precondition, measured: did this run create an issue at all?
  score: (run) => filed.eval(run).verdict === "pass",
  report: summary({ filed: rate() }),
});
```

How a rule matches:

- **Positional.** Token _i_ of the pattern matches token _i_ of the argv: an exact string, or a RegExp tested against that one token. Without a trailing `rest` the argv must have exactly that many tokens, so a read rule does not also answer the same endpoint with `-f title=…` after it.
- **`rest`** means "any further tokens". It can only be last.
- **`contains`** lists tokens that must appear after the prefix, in any order: for flags a model writes either way (`--repo o/r` or `-R o/r`).
- **First match wins.** `always` gives every matching call the same answer; `inOrder` gives call _k_ the _k_-th answer, counted from the call log. **Calls that run at the same time can race on that count:** a script that fires several `gh api …` under `Promise.all` can hand the same answer to two of them, and the exhaustion that should have fired one call later does not. Use `inOrder` for callers that go one after another. For parallel callers write one `always` rule per argv (the endpoint differs, so each rule has its own answer and nothing is counted).

**An invocation no rule answers loses the run.** The agent sees one neutral line on stderr and a non-zero exit (97), and the run is lost as `stub-unanswered`, never scored: it measured an answer nobody wrote. It counts against `missing` like any lost run, and the line names the argv. Why a miss fails instead of printing a default: a stub that printed one issue URL for every argv also answered a status script's `gh api …` read with that URL, the script failed to parse it, and a model that read the stub stopped trusting it. A default answer is an observation nobody made.

Every call is recorded in `run.experimental_stubCalls`, including calls a script makes itself, which never appear as a tool call. The record is a file in the stub directory (under the system temp dir, outside the run's project), appended to by the stub process. testbud makes that directory writable inside the trial's sandbox. A call whose append fails still does not answer, and the run counts, as unanswered, every occurrence of that exact neutral line in the agent's tool results beyond what the log holds. A script that swallows the stub's stderr where the log cannot be written is not seen.

It fails closed: a harness whose shell commands do not get the run's `PATH` refuses a request with stubs before any run. Codex does, because testbud starts `codex exec` with its own environment. So does a third-party adapter that declares nothing.

`experimental_stub.called` counts **answered** calls only: a create that came back as the miss line filed nothing, so it is not counted. It reads a run's `experimental_stubCalls` and the older shape's `ctx.stubCalls` alike; a run that stubbed nothing has no log, and the check fails rather than count zero. Write the answers from the real tool (run it once and copy the output). An invented output looks plausible and is not what the tool says. A stub shadows `PATH` only: a tool called by absolute path, or a library call instead of a binary, is not stubbed.

### The older shape's `stubs` (deprecated)

<!-- This passage describes the deprecated eval keys as deprecated. -->
<!-- vale Testbud.OlderEvalKeys = NO -->

The older, deprecated `runEval` shape ([its reference](api/eval-legacy.md)) takes the same stubs as `runEval.stubs: [gh]`, and its `measure` reads `ctx.stubCalls`. Move them to a request's `experimental_stubs`. In the older shape, **an invocation no rule answers fails the eval**: no new trials start, the report lists the call (`unansweredStubCalls`), `testbud eval` exits 2 even if your `assert` checks nothing, and `--update` writes no lock. The eval file itself exits 78, its own code, so the runner prints "unanswered stub call(s) in <file>, not a usage error" and not the usage error that shares the 2. `runEval` prints the calls once, to stderr, when it returns, also when you call it directly, without `testbud eval`. The message names the argv and the rule to add:

```text
1 stub call(s) went unanswered — the agent ran a command no rule scripts, so the trial measured an answer nobody wrote:
  gh ["auth","status"] — no rule matches; the rules for gh are:
      #1 ["issue", "create", experimental_stub.rest]
      #2 ["api", /^repos\/o\/r\/(?:issues|pulls)\?/]
    add: { argv: ["auth", "status"], reply: { kind: "always", stdout: "…" } }
```

<!-- vale Testbud.OlderEvalKeys = YES -->

## Starting the agent in your own repository: `experimental_workspace`

> ⚠️ **Experimental**, see [what `experimental_` means](experimental.md).

A task on a real codebase needs the codebase. A request's `experimental_workspace` starts the agent in a copy of a commit of a git repository on this machine, and a scorer reads what the agent changed with `run.experimental_changes()`:

```typescript
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

export default defineEval({
  name: "fixes-the-parser",
  cases: () => [{ prompt: "Fix the failing test in src/parse.test.ts" }],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    experimental_workspace: { dir: ".", ref: "v1.4.0", deps: "node-modules" },
  }),
  score: async (run, ctx) => {
    const changes = await run.experimental_changes();
    if (!changes.observable) return ctx.cannotTell(changes.why);
    return changes.items.some((c) => c.path === "src/parse.ts");
  },
  report: summary({ editedTheParser: rate() }),
});
```

What each run gets, and why:

- **A copy of the commit, not your checkout.** Only the files the commit stores, plus `patch` when you give one: no untracked or ignored file, so a `.env` in your checkout never reaches the agent. `project: { files }` beside it writes those files over the copy.
- **Its own installs.** With `deps: "node-modules"` every `node_modules` of your checkout is copied byte for byte into the run, never linked: a test runner writes into `node_modules` in place, and a shared file would be a write into yours.
- **The agent's changes, on demand.** `run.experimental_changes()` lists each file the agent added, modified or deleted, against the tree it started in (the commit plus your `project` files). A file it created where the commit's `.gitignore` hides it (a `.env`, a build output) is listed too, as `added` with `ignored: true`, so "touched only `src/`" cannot pass on a list that left it out. A new directory ignored whole is one item whose path ends in `/`. The diff runs only when a scorer awaits it, so an eval that never reads it pays nothing for it.
- **The sandbox.** The copy sits inside the trial's throwaway folder, so the agent works on it confined, as in any local eval ([what the sandbox blocks](safety.md#evals)).

**The lock hashes the content.** `testbud eval --check` hashes the commit's tree, `patch` and `deps`, never the name in `ref`, so it reads the same in any clone that holds the commit. A CI checkout fetches one commit by default: a `ref` it does not hold is refused with the fix (`fetch-depth: 0` on actions/checkout, or `git fetch --unshallow`). With no `ref`, the copy is the checked-out commit, and a work tree with an uncommitted change is refused, since the run would leave the change out. The eval's own lock dir (`.testbud/eval-locks/`) is never part of the workspace: the lock `--update` writes there is not an uncommitted change, and committing it does not move the hash, so the same repository can hold the eval, its workspace and its lock.

**Refused before any run**, each with a line saying what to change: a `project` directory beside it, a link in the copy that leads out of it, a temp disk that cannot hold two copies, a repository whose `.testbudrc.json` names only other harnesses, and a harness that does not run a workspace copy: Claude Code runs it, Codex refuses it for now, and so does a third-party adapter that declares nothing.

### The older shape's `experimental_workspace` (deprecated)

The older, deprecated `runEval` shape takes a `RepoWorkspace` as `runEval.experimental_workspace`, with `deps: { kind: "node-modules" }` and a diff base the scorer reads through `ctx.experimental_workspace` ([its reference](api/eval-legacy.md#run-the-trials-in-your-own-repository-experimental_workspace)). It does not confine the agent and cannot be cached. Move it to a request's `experimental_workspace`.

## The ecosystem benchmark: what works vs hype

**The same engine, pointed at the most-hyped skills and plugins, produces the ecosystem benchmark.** It's a leaderboard of claimed vs measured, leading with the debunks. The engine lives at [`bench/ecosystem/`](../bench/ecosystem/), a real, SHA-pinned skill manifest A/B'd over [`bench/corpus/coding-tasks.mjs`](../bench/corpus/coding-tasks.mjs), using this exact method.

> Because every run uses a deterministic correctness oracle and a published method, anyone can re-run it on their own subscription and check. The method is the product, not the snapshot.

**The latest canonical run** (Claude Sonnet, 7 coding tasks × 5 trials × 2 arms × 2 skills, 140 runs):

| Skill                     | Claimed   | Output tokens (measured)                            | Bill                        | Correctness   |
| ------------------------- | --------- | --------------------------------------------------- | --------------------------- | ------------- |
| Caveman                   | 65% fewer | 6% fewer on average. Cut on 5 of 7 tasks, grew on 2 | −1%, not significant (flat) | 0 regressions |
| Token-Efficient CLAUDE.md | 63% fewer | grew 29%                                            | +10%                        | 0 regressions |

Output was about 0.6% of session tokens but about 20% of the bill, so even a perfect 65% output cut could save at most about 13%. The raw JSON, the log, and the runs an earlier delivery bug invalidated are in the [results archive](../bench/ecosystem/results-archive/README.md).

ℹ️ The per-repo result matters more than the ecosystem mean. A skill that helps one repo can hurt another. Measure on **your** tasks, the ecosystem average may not hold for you.

## Experimental: real side-effect testing

> ⚠️ **Experimental & unstable.** Import from `testbud`, R3 starts containers rather than calling a model, so it is not behind the paid `testbud/eval` door. This surface is **not** covered by the [stability guarantee](../STABILITY.md), it may change shape or be removed without a major-version bump. Don't build a production workflow on it yet.

The tiers above cover a skill's **output** and its **side-effect safety**, did it call / not call a tool, write / not write a file, with no container. What they don't yet do turnkey is let a skill **actually perform a side effect against a real service and verify the resulting state**: apply a migration to a real Postgres, then check the row landed.

That's this tier. testbud **composes with a throwaway container** rather than reinventing a sandbox: a `ServiceSpec` declares a disposable service, it's started fresh, and it's force-removed on teardown.

### Safety: read this before running R3

R3 runs your skill **for real**, and a skill is model-driven, the model picks the actions. The service gets a **throwaway container, deleted afterwards**. Where the skill itself runs is the eval's `env` and `sandbox`, as for any trial ([Safety: evals](safety.md#evals)):

- **In the sandbox** (`env: { kind: "local", inherit: "none" }` on a machine that has one): the skill writes only the trial's own folders and reaches only the model's hosts. **That wall shuts out the service too:** its endpoint is not a model host, and no eval option adds one to the allowlist. Declare the services with `experimental_services: svc`, and an eval whose trials would run in the sandbox is **refused before trial 1**, naming the opt-out, instead of scoring every trial as a skill that failed.
- **Outside the sandbox** (`sandbox: { external: "<what isolates it>" }`, `sandbox: { dangerouslyUnsandboxed: "<why>" }`, or `inherit: "all"`): the skill reaches the service, and nothing testbud runs stops it from touching any other system your environment leaves reachable. **Treat that run like an untrusted script: the safety is on the environment you run it in.**

| Do                                                                                                                                                                                                         | Don't                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run it in a **disposable environment**, a CI job, a throwaway container/VM, or a dev box with no production access.                                                                                        | **Run it against production**, or in a shell where `DATABASE_URL` / `AWS_*` / `~/.ssh` point at real systems, a model that finds a real credential may use it. |
| Point the task at the **disposable service's connection string only**.                                                                                                                                     | Expect the sandbox to let the skill reach the service: in the sandbox the skill reaches only the model's hosts.                                                |
| **Scrub real credentials** from the run: `env: { kind: "local", inherit: "none" }` gives a throwaway HOME and a cleared env, with or without the sandbox, so there are no prod keys for the model to find. | Rely on the `endpoints` as a network wall: they are addresses, not an allowlist. Outside the sandbox the skill's network is whatever your environment allows.  |

- ✅ **Guaranteed:** the service is created fresh and force-removed on teardown, even on failure.
- ❌ **Not available:** a sandbox that lets the skill reach the model and the service and nothing else. A run that reaches the service runs outside the sandbox, so **an isolated run environment is doing that job, and you must provide it.** If you can't isolate the environment, don't run R3.

### Using it

`experimental_startServices` starts the services. Tear them down in a `finally` so they go even on failure:

```typescript
// R3 starts containers; it calls no model, so it is on the free fixtures door.
import {
  experimental_startServices,
  experimental_dockerRuntime,
} from "testbud/fixtures";
// The eval DOES call a model — hence the other door, and the `paid_`. It takes
// an eval description (`defineEval`), and runs as `testbud eval` would run it.
import { defineEval, paid_runEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

const svc = await experimental_startServices(
  {
    db: {
      image: "postgres:16",
      env: { POSTGRES_PASSWORD: "test", POSTGRES_DB: "app" },
      port: 5432,
      ready: { exec: "pg_isready -U postgres -h 127.0.0.1 -d app" }, // real server only
      // inline SQL — the seed runs INSIDE the container, so it can't reach a
      // schema.sql on your host (nothing mounts it). Keep the seed self-contained.
      seed: "psql -U postgres -d app -c 'create table users (id int)'",
    },
  },
  experimental_dockerRuntime,
);
try {
  const outcome = await paid_runEval(
    defineEval({
      // full connection string incl. password — the default throwaway env leaves no PGPASSWORD
      cases: () => [
        {
          prompt: `Apply migration.sql to postgresql://postgres:test@${svc.endpoints[0]}/app . Stop.`,
        },
      ],
      // trials: 1 — per-RUN container lifecycle; a persistent side effect would
      // make later trials pass for free until per-trial reset exists.
      trials: 1,
      model: "sonnet",
      // one configuration — a baseline arm would share this DB and leave `age`
      // behind, crediting the skill for free (per-arm reset is a later increment).
      task: (c) => ({
        prompt: c.prompt,
        plugin: "./skills/migrator",
        // migration.sql must be in the project for the agent to read it
        project: {
          files: { "migration.sql": "ALTER TABLE users ADD COLUMN age int;" },
        },
      }),
      // verify the REAL resulting DB state — R3's whole point
      score: () =>
        /(^|\n)age(\n|$)/.test(
          svc.handles.db.exec(
            "psql -U postgres -d app -tAc \"select column_name from information_schema.columns where table_name='users'\"",
          ).stdout,
        ),
      report: summary({ migrated: rate() }),
      // the services the agent must reach: in the sandbox the eval is refused
      // before trial 1 instead of scoring every trial 0
      experimental_services: svc,
      // so it runs outside the sandbox, by name. In a container or VM that
      // isolates the run: sandbox: { external: "<what isolates it>" }
      sandbox: {
        dangerouslyUnsandboxed:
          "R3: the skill must reach the disposable Postgres, which the sandbox shuts out",
      },
    }),
  );
  // outcome.kind: "passed" | "measured" | "failed" | "skipped" | "refused" | "incomplete",
  // and more may come in a minor release: branch on the kinds you handle, then a default
} finally {
  await svc.teardown();
}
```

Runnable versions: [`side-effect-r3.mjs`](../examples/harness/side-effect-r3.mjs) (the primitive) and [`measure-with-service.mjs`](../examples/harness/measure-with-service.mjs) (the eval composition above).

**What ships today vs later.** Today: the types, the `ContainerRuntime` port, `experimental_startServices`, and a Docker backend, all on `testbud/fixtures`, each name carrying the `experimental_` prefix. `experimental_services` on `defineEval` declares the services a run must reach, so a sandboxed run is refused rather than scored. Not available: a `defineEval` option that starts the services or a `run.service(name)` (start them yourself and pass their `endpoints` to your task), a **per-trial** reset (the container lives for the whole run, so make your task self-contained or use `trials: 1`), and a network wall around the services. Requires Docker (Linux-first), stays an explicit opt-in, and is **never** part of `testbud audit`, `audit` stays side-effect-free.

## Coming from promptfoo

If you already A/B skills with promptfoo and the **metered-API bill** is the pain, this maps your setup onto testbud: the same questions, run on your **Claude subscription** (`$0` beyond the sub), loading your **real Claude Code / Codex harness** as it ships. A runnable version of the worked example below is [`examples/harness/from-promptfoo.eval.mjs`](../examples/harness/from-promptfoo.eval.mjs).

### Why move

promptfoo is a solid LLM eval runner, but for **Claude Code / Codex skill**
testing it has two structural costs:

- **It bills per token, every run.** The default `anthropic:` provider hits the
  metered API. Complex skills × trials × redteam matrices is how a suite reaches
  four figures a year.
- **It tests a re-assembled agent, not your shipped harness.** A skill's real
  behavior depends on the assembled harness, the real system prompt + your
  `CLAUDE.md`/`AGENTS.md` + skill selection + hooks. A YAML-configured provider
  can't reproduce that, and the #1 skill question, _does the description actually
  fire?_, isn't something completion-grading reaches.

testbud runs the same behavioral checks on the subscription you already pay for,
against the harness loaded the way a user installs it. See
[why it's affordable](#why-you-can-afford-to-run-it).

### Concept mapping

| promptfoo                                                | testbud                                               | Notes                                                    |
| -------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------- |
| `providers: [anthropic:messages:claude-…]` (metered API) | `model: "sonnet"` on the sub (`apiKeySource: "none"`) | The cost win, your own `claude` CLI, no metered billing. |
| `prompts:` + `tests[].vars`                              | `cases` and `task` (+ `triggerRate` prompts)          | One prompt or a varied set.                              |
| a `test` with `assert:`                                  | one eval whose `score` returns a record               | Each assertion becomes a field of the score.             |
| baseline vs skill (two providers/configs)                | `defineEval({ ...abTest({ arms: { … }, … }) })`       | The A/B is first-class. The delta is the signal.         |
| "did the skill even get used?"                           | `triggerRate` eval (recall + precision)               | The CC-specific question promptfoo can't cleanly answer. |
| a whole skill dir installed                              | `plugin: dir` in the request or on the arm            | Loads the real plugin (skills + hooks) natively.         |

### Assertion mapping

Each promptfoo `assert` entry maps to one field of the record your `score`
returns for a run:

| promptfoo `assert.type` | field of the score                                       | Notes                                                                                          |
| ----------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `contains`              | `run.output.includes("substring")`                       |                                                                                                |
| `icontains`             | `/substring/i.test(run.output)`                          | Case-insensitive → a regex.                                                                    |
| `regex`                 | `/pattern/.test(run.output)`                             |                                                                                                |
| `equals`                | `run.output.trim() === "exact"`                          |                                                                                                |
| `llm-rubric`            | `(await ctx.judge({ output: run.output, rubric })).pass` | Model-graded, on the sub. `threshold` carries over. As the whole score: `paid_judged(rubric)`. |
| `cost`                  | `run.usage.costUsd` (reported, or cannot tell)           | testbud reads the real `total_cost_usd`.                                                       |
| `latency`               | `run.usage.durationMs <= maxMs`                          |                                                                                                |
| `javascript` / `python` | your own code in `score`                                 | Not auto-portable: read `run.file()` / `run.output`.                                           |
| `similar` (embeddings)  | n/a                                                      | No direct equivalent. Use `ctx.judge`.                                                         |

ℹ️ testbud won't silently pretend to convert what it can't. Anything not in the
table above stays a **deliberate manual step**, not a false green, the same
"valid is not true" discipline testbud applies everywhere.

### Worked example: one test, side by side

**promptfoo** (`promptfooconfig.yaml`, billed per token):

```yaml
providers: [anthropic:messages:claude-sonnet-4]
prompts: ["Summarize {{doc}} in one sentence."]
tests:
  - vars: { doc: "…" }
    assert:
      - type: icontains
        value: "invoice"
      - type: llm-rubric
        value: "A single, accurate one-sentence summary"
        threshold: 0.7
      - type: cost
        threshold: 0.01
```

**testbud** (`summary.eval.mjs`, on your subscription, see the runnable
[`examples/harness/from-promptfoo.eval.mjs`](../examples/harness/from-promptfoo.eval.mjs)):

```javascript
// free: a description cannot spend. ctx.judge calls a model when a run is scored.
import { aggregator, defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";

// One rate per field of the record score.
const rateOf = (field) =>
  aggregator({ id: `summary:rateOf.${field}` }, (samples, info) =>
    rate()(
      samples.map((v) => v[field]),
      info,
    ),
  );

export default defineEval({
  name: "summary: one accurate sentence, mentions the invoice, cheap",
  cases: () => [
    {
      // Reply with the sentence as the final answer: the scorer reads the
      // agent's RESPONSE text (run.output), as promptfoo scores the completion.
      prompt:
        "Summarize in.txt in ONE sentence. Reply with only that sentence, then stop.",
      files: {
        "in.txt":
          "Invoice #4102 from Acme totals $980, due 2026-08-01, net-30 terms.",
      },
    },
  ],
  trials: 5,
  model: "sonnet",
  task: (c) => ({ prompt: c.prompt, project: { files: c.files } }),
  score: async (run, ctx) => {
    const cost = run.usage.costUsd;
    // a harness that reported no cost is "cannot tell", never a free run
    if (cost.state !== "reported") return ctx.cannotTell(cost.why);
    // promptfoo: llm-rubric. A judge with no verdict makes the run cannot tell.
    const judged = await ctx.judge({
      output: run.output,
      rubric: "A single, accurate one-sentence summary",
      threshold: 0.7,
    });
    return {
      invoice: /invoice/i.test(run.output), // promptfoo: icontains "invoice"
      summary: judged.pass,
      cheap: cost.value <= 0.01, // promptfoo: cost threshold
    };
  },
  report: summary({
    invoice: rateOf("invoice"),
    summary: rateOf("summary"),
    cheap: rateOf("cheap"),
  }),
  // promptfoo passes/fails a run; testbud reports a RATE across trials and
  // claims over each one (the scored equivalent of `assert`).
  assert: (r) => [
    r.invoice.atLeast(0.8, (v) => v.rate),
    r.summary.atLeast(0.8, (v) => v.rate),
    r.cheap.atLeast(0.8, (v) => v.rate),
  ],
});
```

Like promptfoo's YAML, the file is a **description**: `npx testbud eval
summary.eval.mjs` runs it. Unlike a JS file that calls the runner at the top
level, importing it cannot spend anything.

To A/B a skill against no-skill, spread `abTest` with `arms: { baseline: {}, skill: { plugin: "./skills/my-skill" } }`, `baseline: "baseline"`, `treatment: "skill"` and a `better` direction per field, then claim `r.deltas.<field>.equals("better", (v) => v.verdict)` ([`abTest`](eval-measurements.md#abtest-does-a-change-move-a-metric)).

### What moves cleanly, and what doesn't yet

| Your promptfoo tests…                                   | Status on testbud                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Behavior / output assertions (contains, regex, rubric)  | ✅ Move cleanly, on the sub.                                                                                                                                                                                                                                                                                       |
| Cost / latency assertions                               | ✅ Move cleanly (real `total_cost_usd`).                                                                                                                                                                                                                                                                           |
| "Does the skill fire?"                                  | ✅ Better, the `triggerRate` eval (recall + precision).                                                                                                                                                                                                                                                            |
| Baseline vs skill A/B                                   | ✅ First-class (an `abTest` eval: arms + significance).                                                                                                                                                                                                                                                            |
| **Redteam suites**                                      | ⚠️ **Not covered.** testbud has a safety-hook battery (`runGuardrail`) and judged adversarial checks, but **no redteam _generator_**. Keep promptfoo (or your own adversarial prompts) for that.                                                                                                                   |
| Skills with **real side effects** (write to a DB, etc.) | 🧪 testbud has an **experimental** tier that runs the skill against a disposable container and checks the real result, [R3](#experimental-real-side-effect-testing). promptfoo has **no equivalent** (it grades the model's text. It never runs a real side effect), so this is a capability you _gain_, not lose. |
| `javascript`/`python` assertions                        | ✍️ Manual, port the logic into your own `score` function.                                                                                                                                                                                                                                                          |

## Runnable examples

- [`oh-my-claudecode-eval.eval.mjs`](../examples/harness/oh-my-claudecode-eval.eval.mjs), does a skill's description _fire_? (`triggerRate`)
- [`skill-outcome.eval.mjs`](../examples/harness/skill-outcome.eval.mjs), does a skill change the agent's output?
- [`skill-cost.eval.mjs`](../examples/harness/skill-cost.eval.mjs), the [worked example](#worked-example): bill, target and blast radius.
- [`orphan-process.eval.mjs`](../examples/harness/orphan-process.eval.mjs), is a background process the agent started gone before the attempt is scored? (`env: { kind: "docker" }`, needs Docker. [why](#ending-every-process-an-attempt-started-docker)). Its twin [`orphan-process-host.eval.mjs`](../examples/harness/orphan-process-host.eval.mjs) runs the same task on the host, in the sandbox: on Linux the sandbox ends the orphan too, and on macOS, which has no process namespace, it can outlive the trial.

## See also

- [Coming from promptfoo](#coming-from-promptfoo): move your existing skill evals onto the subscription, check by check.
- [What an eval can measure](eval-measurements.md): the reference, the batteries, your own scorers and statistics, the claims.
- [The eval lock](eval-lock.md): how CI checks a committed eval result with no model.
- [Testing your harness](harness-testing.md): the deterministic tiers (no model) under this one.
- [Linting your instruction files](lint.md): the lint layer, the free pre-filter to measurement.
