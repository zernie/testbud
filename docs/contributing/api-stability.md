# API stability, for contributors

How testbud keeps the promise in [STABILITY.md](../../STABILITY.md): what earns a
public export, how it is named, and which check fails when a change breaks it.

## What earns a public export

A name is public only if a named external consumer uses it, or it is a deliberate
extension point. The one extension point today is the adapter kit,
`testbud/harness/kit`: third-party adapters are an intended use, so it is public
before a named external adapter exists. Everything else is internal.

A new export passes four gates (one entry, a release tag, the function budget, a
row in the entry table). They are described in
[public-exports-are-opt-in](rules.md#public-exports-are-opt-in).

## Naming

The first three rules are checked. The fourth is guidance.

1. **Unstable means `experimental_`, `@experimental` and `@beta`**, all three or
   none. The ESLint rule `local/experimental-name` checks it on every exported
   value. A stable export carries `@public`. Types are exempt, because a type
   annotation is not a call site.
2. **One name, one entry.** The exception is a copy left at an old entry and
   tagged `@deprecated` on its own declaration: a tag on a bare re-export reaches
   no editor. `scripts/export-gates.test.ts` checks it.
3. **`paid_` marks the last name you write before money is spent**: a call that
   spends, or a value that spends when a free name reads it (`paid_runEval`,
   `paid_judged`). `scripts/check-export-prefixes.mjs` checks every runtime export
   of `testbud/eval` against a closed list of free names.
4. **The word says what the name does.**
   - A verb acts when called: `runHook`, `makeTmpDir`.
   - A noun describes something run later: `triggerRate`, `scorer`, `guardrail`.
   - A combinator keeps the name of its SQL or Remeda operation: `where`,
     `groupBy`, `cross`.
   - `define…` is only for the value a file default-exports: `defineEval`.

`@internal` does not mean unstable. It means "not part of the API", so it is
correct only on something no entry exports. `npm run internal:check` reports an
`@internal` name that an entry does export.

### One experimental root per feature

A stable name must not depend on an unstable one, and `local/experimental-name`
cannot see that: it reads one declaration at a time. So everything that only works
with an experimental feature is a member of that feature's one prefixed name:

```ts
experimental_agent({ … })                  // the builder
experimental_agent.result(ok, err)         // its outcome contract
experimental_agent.railway({ steps: […] }) // the flat orchestrator
```

This also keeps words like `result` and `pipe` out of the package's top level, and
the warning survives destructuring: `const { result } = experimental_agent` still
names the root. Types stay top-level.

Build the root with `Object.assign(fn, { … })`, not a TypeScript `namespace`:
`@typescript-eslint/no-namespace` is an error here.

## Experimental entries

An entry's stability is its row in [the entry table](../api/README.md). An
experimental entry's page carries an **Experimental.** banner, and
[`experimental.md`](../experimental.md#experimental-entries) says when it leaves
that state. `scripts/export-gates.test.ts` fails when any of these disagree.

Names inside an experimental entry keep a plain name and `@public`. The label on the entry
is the warning, because `@beta` is allowed only together with the `experimental_`
prefix. The add-only check below reads tags, not entry labels, so it is stricter
than the entry's own promise: changing a `@public` name in an experimental entry still needs a
breaking title.

## The add-only check

`scripts/check-api-breaking.ts` compares the reports in `api-surface/` with the
merge-base. It fails when a pull request removes or changes a stable declaration
(`@public`, not `@deprecated`, not `experimental_`) and its title has no `!`. It
runs in the PR title workflow, so editing the title runs it again.

| Breaking                                                      | Not breaking                                             |
| ------------------------------------------------------------- | -------------------------------------------------------- |
| an export removed, or moved to another entry                  | an export added                                          |
| a member removed or changed, a required one added             | an optional member added, in an inline object type too   |
| an optional field made required, or the reverse               | an optional parameter appended                           |
| a return type changed, or parameters changed in any other way | a stable name marked `@deprecated`                       |
| `@public` lowered to `@beta`, `@alpha` or `@internal`         | a `@beta`, `@deprecated` or `experimental_` name changed |
| any other change, such as a union widened                     | a new kind in a union listed in `open.json`              |

The definition follows [semver-ts](https://www.semver-ts.org/). A widened union
counts as breaking because the report cannot show whether a type is read or
written.

`npm run api:check` fails when the public surface changes without its report, so
the diff of `api-surface/*.api.md` is where a reviewer reads the change.

## Leaving room to grow

What a user sees is in
[results that may grow](../api/README.md#results-that-may-grow). Each list is a
file in `api-surface/`, and the add-only check reads it.

| File                 | What it lists                                                                                                                                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `open.json`          | Unions that may gain a kind in a minor release. A new kind has a new tag and keeps every field all the old kinds share. Removing or changing a kind is breaking. So is adding a union to the list.                                                                                        |
| `unsealed.json`      | Outputs with no seal, and closed lists of words, each with its reason. Every other object testbud only hands out has a member typed `never`, so it can gain a required field. A required field added to a listed one is breaking.                                                         |
| `inline-inputs.json` | Objects a user writes inside an interface that still have no exported name, each with its reason. A named one can gain an optional field. The list only shrinks.                                                                                                                          |
| `lock-inputs.json`   | What testbud itself hashes into an eval lock: each harness's run defaults, a battery's default model, each piece's key, and the context check. Changing a value makes committed locks stale, so it is breaking. A new request field hashes as absent while it is unset, so no lock moves. |

An interface a user builds and passes in (options, a request, a case) is not
sealed, and a new field there is always optional.

## Lint rules and presets

- An existing rule that finds more real mistakes is a `fix` or a `feat`, although
  it can turn a user's CI red.
- Adding a rule to `testbud:recommended`, or raising one to `error` in it, is
  breaking. Removing one is not.
