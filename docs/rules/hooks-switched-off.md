# hooks-switched-off

Flag a hook the repository declares and **another of its committed settings
switches off**. The hook file still reads as a guard, and the agent never runs
it. Same detector in `testbud lint` and `testbud audit` (`switchedOffHooks` in
`src/core/switched-off-hooks.ts`).

## `audit` says it with no setup

You don't need this rule to see the problem. A plain `testbud audit` names it on
the first screen, in the full report and in `--json` (`switchedOffHooks`). The
rule is for `lint`: turn it on when CI should watch for it too.

## Experimental: off by default, never graded

This rule is in the **`experimental`** group. A repository may switch its hooks
off on purpose, so the finding is a fact and whether it is a mistake is not. It
reports at **`warn`**, and it never counts toward the `audit` score. Its
precision is **not measured yet**.

```json
{ "rules": { "hooks-switched-off": "warn" } }
```

## What it flags

```
⚠ .claude/settings.json: 2 hooks: never run: `disableAllHooks` in .claude/settings.json switches them off. Remove that setting, or the hooks.
```

One finding per hook file and the setting that switches it off. Every hook counts,
also one that runs no command (`prompt`, `http`). When only some
of a file's hooks are off, it says how many: `1 of 2 hooks`.

| Harness     | Setting                                                                                     | What it switches off      |
| ----------- | ------------------------------------------------------------------------------------------- | ------------------------- |
| Claude Code | `disableAllHooks: true` in `.claude/settings.json`                                          | every hook of the project |
| Codex       | `hooks = false` under `[features]` in `.codex/config.toml`, or the older name `codex_hooks` | every hook of the project |

Each row was checked by running the agent: Claude Code 2.1.187 and Codex
0.153.0, each with two hooks that write a file.

## What it does not say

- **Your own settings are not read.** A user's file can switch hooks off too,
  and the answer has to be the same on every machine. A hook this rule is silent
  about is not proven to run.
- **A plugin's hooks are not called off** by the settings of the repository the
  plugin is developed in. Those settings apply to the people working there, not
  to the people who install the plugin.
- **A harness testbud has no switch for is left alone.** An adapter names its
  switches with
  [`experimental_hookSwitches`](../authoring-an-adapter.md#optional-settings-that-switch-hooks-off).

## Fix it

Remove the setting, or remove the hooks.

## See also

- [hook-events](hook-events.md): a hook on an event that does not exist.
- [hook-script-exists](hook-script-exists.md): a compiled hook whose file is missing.
