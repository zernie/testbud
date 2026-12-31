# Stability

**Since version 83.2 (25 December 2026), an update within a major version does not
break the stable API.** A breaking change waits for the next major version and
comes with [what to change](docs/api/migrating.md).

| Word             | What it promises                                      |
| ---------------- | ----------------------------------------------------- |
| **Stable**       | Your code keeps working until the next major version. |
| **Experimental** | It may change in any release.                         |

**Stable:** the verbs (`init`, `compile`, `eject`, `migrate`, `lint`, `test`,
`eval`, `audit`, `generate`), their flags and
[exit codes](docs/cli.md#exit-codes), eval files, compiled output, and every
import marked `stable` in the [entry table](docs/api/README.md).

**Experimental:** imports marked `experimental` in that table, and any name that
starts with `experimental_` ([details](docs/experimental.md)).

## Why is the version number so high?

Until 25 December 2026, every incompatible change, however small, was released as
its own major version. Now they are collected into one.

## Which versions get fixes?

Only the latest one on npm, security fixes included
([security policy](SECURITY.md#disclosure)).

## Which Claude Code and Codex versions does it work with?

**The newest release of each.** testbud follows what the newest version does. Every
night its tests ask the newest release of each what it loads and runs. Some older
statements are [not checked that way yet](docs/contributing/real-agent-tests.md#facts-about-an-agent).

- **A new release changes something:** the nightly run fails and opens an issue.
  Until the fix is out, `audit` can be wrong about what changed. Update testbud to
  get the fix.
- **You use an older version:** most checks still hold, but where the two differ,
  testbud describes the newest. Every change to testbud is also tested on one older,
  fixed version of each.
- **`audit` says something your version does not do:** report it, with the output of
  `claude --version` or `codex --version`.

## Can an update turn my CI red?

Only if you update: an existing lint rule may find more real mistakes in a minor
release. The CI file `init` writes does not update testbud by itself: it names one
exact version, or installs from your lockfile. An older file that says
`zernie/testbud@v1` can: [pin it the same way](docs/github-action.md#what-init-writes).

To pin your local copy too:

```bash
npm install --save-dev --save-exact testbud
```

New rules join `testbud:recommended` only in a major version.
