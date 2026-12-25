# Stability

**From version 84 on, testbud's stable API only grows.** A breaking change is
rare. When one is needed, several are collected into one version, and each comes
with [what to change](docs/api/migrating.md).

The version number is high because every breaking change before 84 was released
as a major version of its own.

| Word             | What it promises                                                          | How to recognise it                                               |
| ---------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Stable**       | Your code keeps working until the next major version. Minors add to it.   | Marked `stable` in the [entry table](docs/api/README.md)          |
| **Beta**         | Ready to use, but it may change in a minor release.                       | Marked `beta` in the same table, and under the title of its page  |
| **Experimental** | No promise: it may change, be renamed or disappear in any release.        | The name starts with `experimental_`, in a stable or a beta entry |
| Not public       | Nothing. Anything you cannot import from an entry may change at any time. | It is not in the [entry table](docs/api/README.md)                |

## What is stable

- **The CLI**: the verbs (`init`, `compile`, `eject`, `migrate`, `lint`, `test`,
  `eval`, `audit`, `generate`), their flags and their
  [exit codes](docs/cli.md#exit-codes). The GitHub Action wraps it.
- **The stable library entries**, listed below.
- **The shape of an eval file**, which
  [describes its eval](docs/evals.md#eval-files-describe-their-eval).
- **Compiled output**: the `testbud:sha256` header and the markdown a spec
  compiles to.
- **The `testbud:recommended` preset**, as described under
  [Lint rules](#lint-rules).

| Stability | Entries                                                                                                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stable    | `testbud`, `testbud/spec`, `testbud/eval`, `testbud/eval/score`, `testbud/eval/testing`, `testbud/hook/testing`, `testbud/harness/claude-code`, `testbud/vitest`, `testbud/jest` |
| beta      | `testbud/hook`, `testbud/fixtures`, `testbud/rule-proof`, `testbud/harness/codex`, `testbud/harness/kit`                                                                         |

What has to happen before an entry leaves beta, and everything experimental, is
in [`docs/experimental.md`](docs/experimental.md). The largest pieces there are
compiled hooks and typed skills and subagents.

**Compiled hooks are beta as a whole**: `testbud/hook`, and the names and
extensions of hook and provider files, may change in a minor release. Testing a
hook with `testbud/hook/testing` is stable. If a compiled hook stops loading after
an upgrade, it prints the fix. On Claude Code your session goes on, and only a
broken tool gate blocks, for the calls it guards
([details](docs/compiled-hooks.md#when-a-hook-cannot-load)).

`testbud/harness/kit` is for people who write an adapter for another agent. If
you only test Claude Code, its beta label does not affect you.

## Lint rules

A new version can turn your CI red without breaking the API:

| Change                                                               | Release          |
| -------------------------------------------------------------------- | ---------------- |
| An existing rule finds more real mistakes                            | minor or patch   |
| A rule is added to `testbud:recommended`, or raised to `error` in it | major (breaking) |
| A rule is removed from `testbud:recommended`                         | minor or patch   |

To choose when this happens, pin the exact version. The GitHub Action
[runs the version your `package.json` declares](docs/github-action.md#versioning).

```bash
npm install --save-dev --save-exact testbud
```

## Reading results in code

- **Keep a `default` branch** in a `switch` over a kind testbud returns, such as
  how an eval ended. A minor release may add a kind.
- **Results may gain fields** in a minor release. In a test, build one with a
  helper such as `fakeRun` from `testbud/eval/testing`, not by hand.
- **An upgrade makes your committed eval locks stale only in a major version.**

More: [results that may grow](docs/api/README.md#results-that-may-grow).
