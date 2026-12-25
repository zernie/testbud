# Stability

**Since version 83.2 (25 December 2026), testbud's stable API only grows.**
Breaking changes are rare, collected into one version, and come with
[what to change](docs/api/migrating.md).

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

Until 25 December 2026, each feature or fix was released as soon as it merged,
and any incompatible change made a new major version. That included the kit for
writing your own adapter, which nobody outside testbud had used, as far as we
know.

## Can an update turn my CI red?

Yes: an existing lint rule may find more real mistakes in a minor release. Pin
the exact version to choose when:

```bash
npm install --save-dev --save-exact testbud
```

New rules join `testbud:recommended` only in a major version.
