# `testbud/harness/codex`

> **Experimental.** Usable, but may change in any release until
> [every known gap on Codex](../harnesses.md#every-known-gap-on-codex) is closed
> or written down as permanent; see [STABILITY.md](../../STABILITY.md).

The OpenAI Codex harness: `codex()`, the adapter object, the OpenAI Responses mock, the
parser of `codex exec` output, and the eval and live drivers.

**For:** test authors targeting Codex. It sits beside
[`testbud/harness/claude-code`](harness-claude-code.md): the same runners and
checks from `testbud`, a different transport (the `codex` binary and the Responses
mock). Subagent contracts are Claude Code only.

Trigger-rate on Codex is experimental. Codex emits no skill-selection event, so
testbud infers "fired" from a `SKILL.md` read and the number can be wrong either
way; treat it as directional. See
[Codex harness testing](../harness-testing-codex.md#trigger-rate-on-codex-is-experimental).

Signatures are in the [generated API reference](https://zernie.github.io/testbud/api/).

## Typical tasks

### Run an integration test against real `codex exec`

Pass `codex()`. The scripted model is text turns and scripted shell calls
(`{ tool: "shell", input: { command } }`), with no key and no network.

```ts
import { runHarnessTest } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(codex(), {
  project: { files: {} },
  prompt: "say exactly HELLO_CODEX and nothing else",
  model: [{ text: "HELLO_CODEX" }],
  sandbox: { dangerouslyUnsandboxed: "a scripted reply, no tools" },
  timeoutMs: 60_000,
});
console.log(r.output.includes("HELLO_CODEX"), r.modelRequests.length);
```

### Give the run Codex settings

`codex()` takes two options, both records of `config.toml` keys:

| Option         | Where it stands                                 |
| -------------- | ----------------------------------------------- |
| `settings`     | above the project's own config                  |
| `userSettings` | below it, in a throwaway Codex home; tests only |

```ts
import { runHarnessTest, check, assertChecks } from "testbud";
import { codex } from "testbud/harness/codex";

const r = await runHarnessTest(
  codex({ settings: { developer_instructions: "Answer in one line." } }),
  { project: { files: {} }, prompt: "hi", model: [{ text: "ok" }] },
);
assertChecks(r, [check.received("Answer in one line.")]);
```

Some keys are refused, each with its reason
([which ones](../harness-testing-codex.md#settings)).

### Measure a skill's trigger rate on Codex

A cases/task/score/report eval runs on Codex with `testbud eval --harness=codex`,
or from a script with `paid_runEval(def, { adapter: codexAdapter })`. The
`triggerRate` battery runs there too. A Codex repo keeps its skills at
`.agents/skills/<name>/SKILL.md` or `.codex/skills/<name>/SKILL.md`. Name the
repo as a plugin and the eval takes the skills of both folders. Two different
skills of one name are refused, because a run installs one skill per name.
Each run installs the skills with stub bodies:
Codex lists a skill from its frontmatter alone, and a fire is a read of its
`SKILL.md`, so the body never changes what is measured.

The number is experimental on Codex: Codex has no skill-selection event, so
firing is inferred from a `SKILL.md` read
([why that can be wrong](../harness-testing-codex.md#trigger-rate-on-codex-is-experimental)).

It is **refused by default**: `codex exec` runs with Codex's own sandbox bypassed, and testbud has no
sandbox for it yet, so every command the model chooses would run with your rights. On a machine you
can throw away, it takes two opt-ins: `TESTBUD_UNCONFINED_CODEX_EVAL="<why>"` in the environment, and
`sandbox: { dangerouslyUnsandboxed: "<why>" }` in the eval, because testbud does not start `codex` itself.
`TESTBUD_EXPECT_SANDBOX=1` still refuses. See [Safety](../safety.md).

<!-- testbud:check -->

```ts
import { defineEval, triggerRate } from "testbud/eval";

export default defineEval({
  ...triggerRate({
    extensions: [{ kind: "skills", dir: ".agents/skills" }],
    skill: "greet",
    prompts: ["say hi to the team", "greet the new hire"],
    irrelevant: ["sum 2 and 3"],
  }),
  name: "greet-fires-on-codex",
  trials: 2,
  sandbox: { dangerouslyUnsandboxed: "a VM I throw away" },
  assert: (r) => r.rate.atLeast(0.5, (v) => v.interval.lo),
});
```

Run it from the repo root with `testbud eval --harness=codex`.

### Drive the Responses mock directly

```ts
import { startCodexMock } from "testbud/harness/codex";

const mock = await startCodexMock([{ text: "HELLO_CODEX" }]);
try {
  // point a `codex exec` at mock.url, then read mock.requests
} finally {
  await mock.close();
}
```

## Exports

- `codexAdapter`: the Codex adapter and its five ports plus drivers. The paid eval runners take it as `{ adapter }`. `runHarnessTest` takes `codex()`.
- `CodexAdapter`: the type of `codexAdapter`, a `HarnessAdapter` with literal capability flags. Type a wrapper's parameter with it to keep them.
- `codex`: Codex as the harness of a run, with its own options: `codex({ settings: { model_reasoning_summary: "none" } })`. It throws one line for an option Codex does not have. It returns a [`Harness`](testbud.md#types-evals), the first argument of `runHarnessTest`.
- `CodexOptions`: those options, records of `config.toml` keys: `settings`, above the project's own, and `userSettings`, below them.
- `startCodexMock`: start the OpenAI Responses mock with a script of text turns and tool calls.
- `CodexTurn`: one scripted turn: its `text`, or a `tool` and its `input`.
- `CodexRequest`: one request the mock received: `prompt`, `model` and `toolNames`.
- `CodexMockHandle`: the running mock: `url`, `port`, `requests` and `close`. The scripted calls Codex answered, with their results, are the run's `toolCalls`.
