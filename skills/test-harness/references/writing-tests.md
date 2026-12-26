# Writing the test for the chosen level

Read this once the level is picked. Covers the per-level skeleton and the one
mistake that silently swallows failures.

## Write the test for the chosen level

**Unit (`runHook`)** — hand a hook a synthesized event, assert the decision:

```ts
import { runHook, check, assertChecks } from "testbud";

const r = runHook(hookCommand, {
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "git commit --no-verify" },
});
assertChecks(r, [check.hook("PreToolUse", { blocked: true })]); // exit 2 / decision:"block" / permissionDecision:"deny"
```

Testing a hook you didn't write (a vendored third-party script)? Mark it
`{ trusted: false }` and it runs confined under bubblewrap by default (read-only
host, cleared env, no network egress). Add `{ recordEgress: true }` to also
**record** what it tries to reach — `r.egress` plus `check.egress({ none: true })`
(nothing at all) / `check.egress({ only: [...] })` — the supply-chain check for "what does this skill
phone home to / install from?". When the hook's setup needs a _real_ install,
`{ egress: { allow: ["registry.npmjs.org"] } }` lets it reach only that
allowlist (a packet-layer `nft` wall, so a raw socket off-list is dropped too) →
`r.egress` (allowed hosts) + `r.egressDropped`. Be precise about the boundaries:
see
[`docs/safety.md`](../../../docs/safety.md#host-confinement-in-depth-whats-isolated-whats-recorded) (it blocks destruction and
egress, but does NOT isolate reads of host files, and only under bwrap).

**Integration (`runHarnessTest`)** — load the real plugin, drive a scripted
mock model, assert the hook fired (or the context landed):

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
// `scriptModel` is the Claude-Code TRANSPORT, deliberately not re-exported from
// the harness-agnostic root surface — import it from the harness package:
import { scriptModel, claudeCode } from "testbud/harness/claude-code";

const r = await runHarnessTest(claudeCode(), {
  project: { files: {} },
  extensions: [{ kind: "plugin", dir: "./" }],
  model: scriptModel([{ text: "ok" }]),
});
assertChecks(r, [
  check.hook("SessionStart"),
  check.received("expected injected text"), // did it actually land?
]);
```

`claudeCode()` is the harness, and Claude Code's own options go inside it:
`tools`, `allowedTools`, `permissionMode`, `settings`, `userSettings`,
`outputStyle`. On Codex the first argument is `codex()` from
`testbud/harness/codex`, with `settings` and `userSettings`. Skills that belong to no
plugin load with `extensions: [{ kind: "skills", dir }]`.

**Eval — absolute (a `score` that calls `ctx.judge`)** — testing _one_ skill, the usual case:
score its output directly against a rubric. No on/off baseline — this is the
"is it any good?" oracle (what promptfoo/DeepEval lead with), and the right
default when there's nothing to compare against:

A request takes the same setup as a test (`project`, `extensions`,
`timeoutMs`, `sandbox`). Harness options go in
`harness: claudeCode({ … })`; name it in every run of the eval or in none, so
put it in `task`, not in one arm. Name a skill as its author did (`my-skill`,
not `my-plugin:my-skill`).

An eval file **describes** its eval — it must never run one at the top level,
because importing such a file spends real money. Write `<name>.eval.mjs`:

```ts
import { defineEval } from "testbud/eval";
import { experimental_skillFired, rate, summary } from "testbud/eval/score";

const skillFired = experimental_skillFired("my-skill");

export default defineEval({
  name: "my-skill-output", // names the lock
  cases: () => [{ prompt: "…a task the skill should handle…" }],
  trials: 6,
  model: "sonnet", // the default is haiku; measure on the model your users run
  task: (c) => ({
    prompt: c.prompt,
    extensions: [{ kind: "plugin", dir: "./" }],
  }),
  score: async (run, ctx) => {
    // true only for a call that did not error; a harness that cannot see
    // skills fire is "cannot tell" (not a boolean), never "did not fire"
    const fire = await skillFired(run, ctx);
    if (typeof fire !== "boolean") return fire;
    // ctx.judge bills one judge turn (the harness's default model) per run it
    // grades, held inside maxCostUsd; no verdict is "cannot tell", never 0.
    // A score that is only the rubric is `paid_judged(rubric)` from
    // testbud/eval/score.
    const judged = await ctx.judge({
      output: run.output,
      rubric: "the answer correctly does X and avoids Y",
    });
    return fire && judged.pass; // it fired, and the output is good
  },
  report: summary({ good: rate() }),
  assert: (r) => r.good.atLeast(0.8, (v) => v.rate), // ≥ 80% of trials
});
```

Run it with `npx testbud eval <file>` — never `node <file>`, which refuses.

**Several evals in one file**: export them under keys, with no `name`, and run
one with `npx testbud eval <file>::fires`:

```ts
export default { fires: defineEval({ … }), works: defineEval({ … }) };
```

**Eval — relative (`abTest`, claim `better`)** — when the question is
_lift over no-skill_ (regression, or proving a change isn't noise): A/B the
change on vs off and gate on significance, not eyeballing:

```ts
import { abTest, defineEval } from "testbud/eval";

export default defineEval({
  ...abTest({
    cases: () => [{ prompt: "…a task the harness change should affect…" }],
    // an arm field replaces the request's field whole; nothing in it is merged
    arms: { off: {}, on: { extensions: [{ kind: "plugin", dir: "./" }] } },
    task: (c) => ({ prompt: c.prompt }),
    score: (run) => ({ ok: run.output.length > 0 }), // a record of booleans or numbers
    baseline: "off",
    treatment: "on",
    better: { ok: "higher" },
  }),
  name: "my-change-lifts",
  trials: 6,
  // no signal is unmeasured, so the eval ends inconclusive (exit 3): raise trials, or,
  // when both arms score the same everywhere, try a case the baseline gets wrong
  assert: (r) => r.deltas.ok.equals("better", (v) => v.verdict),
});
```

### Never hand-roll the runner — it silently eats stderr

Do **not** reach for `execFileSync` / `spawnSync` to drive the thing under test.
The failure is quiet and repeats: `execFileSync` returns **stdout only** on
success, while advisory output — including testbud's own compiled-hook
`notice()` — is written to **stderr**. A hand-rolled runner therefore reports a
perfectly healthy react hook as **dead**, and an assertion about a warning can
never pass. (Observed three times in one repo, twice after the first fix.)

Every testbud result already carries **both streams**, so the bug is
unrepresentable:

| Runner           | Result              | Carries                                             |
| ---------------- | ------------------- | --------------------------------------------------- |
| `runScript`      | `ScriptRunResult`   | `exitCode`, `stdout`, `stderr`, `filesWritten?`     |
| `runHook`        | `HookRunResult`     | all of the above, **plus** `blocked` / `decision`   |
| `runHarnessTest` | `HarnessTestResult` | `exitCode`, `stdout`, `stderr`, `cwd` + the `Trace` |

**Testing a plain helper script** (a bash/node/python program that isn't a hook)?
Use **`runScript`** — it runs any command and reports what it did:

```ts
import { runScript } from "testbud";

const r = runScript("bash scripts/check-links.sh", { cwd: repoDir });
assert.equal(r.exitCode, 0);
assert.match(r.stderr, /0 broken links/); // advisory output lives HERE
```

`runHook` is exactly `runScript` plus the hook protocol (event → stdin, exit code
→ allow/deny). Pick by the question you're asking: a **hook** has a _decision_, a
**script** has _effects_. That's why `ScriptRunResult` has no `decision` field —
a field that is always meaningless is worse than no field.

⚠️ **Asserting what a script wrote requires confinement.** `filesWritten` is
recorded by diffing the work dir, which only a confined run does — so it is
`undefined` after a plain run. That is deliberately _not_ the same as `[]`
("recorded, wrote nothing"): `check.writes({ only, none })` **fails** on an
unrecorded result rather than pass having inspected nothing. Pass
`{ sandbox: "auto" }` (Linux + bubblewrap) to actually record writes.
