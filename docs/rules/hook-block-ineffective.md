# hook-block-ineffective

Flag a **hook that appears to block or deny but silently doesn't** — the most
common hook failure reported upstream ([#45427](https://github.com/anthropics/claude-code/issues/45427),
[#24327](https://github.com/anthropics/claude-code/issues/24327)): `exit 1` where
`2` is required, or the wrong JSON field. The author wires up a guard, the guard
"runs" without error, but nothing is ever prevented.

Two shapes are detected, and they weigh differently:

| shape         | what is certain                                                    | costs points | in `lint`         |
| ------------- | ------------------------------------------------------------------ | ------------ | ----------------- |
| `wrong-field` | the agent drops the answer, so the call the hook refuses goes on   | yes          | the severity set  |
| `wrong-event` | nothing can be blocked there; whether you meant to is yours to say | no           | at most a warning |

## What it flags

### wrong-event: a block where nothing can be blocked

A hook on `SessionStart`, `SessionEnd`, `Notification`, `Interrupt` or
`PostModelSwitch` with a block in it: `exit 2`, `"decision":"block"` or
`"permissionDecision":"deny"`. Claude Code ignores a block on these events: it
stops nothing, and the model is not told. `exit 2` there only shows stderr to
the user.

Often that is the whole point, so the finding is a question and costs nothing:

```sh
# On SessionStart. Fine: it tells the user what to do.
npm ci || { echo "npm ci failed, run it yourself" >&2; exit 2; }

# On SessionStart. Not fine: the session starts anyway.
test -f .env && echo "blocked: remove .env" >&2 && exit 2
```

testbud cannot tell the two apart, and a line that only prints the words `exit 2`
gets the question too. If you meant to stop something, move the hook to an event
that can: `PreToolUse`, `UserPromptSubmit`, `Stop`, `SubagentStop` or
`PreCompact`. If you did not, leave it.

> **`PostToolUse` is deliberately NOT flagged.** There, `exit 2` feeds stderr
> back to the model — a legitimate **feedback** channel (a nudge/lint hook), not
> a failed block. A hook that exits 2 on `PostToolUse` _intending_ to block is
> misguided, but that intent isn't deterministically distinguishable from
> feedback, so flagging it would cry wolf on every nudge hook. The don't-cry-wolf line: flag only events where
> a block does **nothing at all**.

### wrong-field: an answer the agent drops

A hook on an event that can block writes a refusal the agent does not act on.
The call runs. Two common ones on Claude Code:

```sh
echo '{"decision":"deny","reason":"why"}'
echo '{"hookSpecificOutput":{"permissionDecision":"deny"}}'
```

The first puts `"deny"` in the field that knows only `"block"`. The second has no
`hookEventName`. The finding quotes the answer, says why the agent drops it, and
gives one that works. Each of these blocks:

```sh
echo '{"decision":"block","reason":"why"}'
echo '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"why"}}'
echo 'why' >&2; exit 2
```

Agents differ. Codex also drops a block with no `reason`, an `exit 2` that writes
nothing to stderr, and an answer with a field it does not know.

`wrong-field` is checked for Claude Code and Codex. `wrong-event` is checked for
Claude Code alone: which events Codex lets a hook block is not measured yet
([#1639](https://github.com/zernie/testbud/issues/1639)).

What each agent does was measured on the real program: Claude Code 2.1.187 and
2.1.358, Codex 0.153.0 and 0.180.0. A test runs the answers again on every change.
`runHook` reads a hook's answer by the same rules.

## FP-safety

The detector is **conservative by design** — default severity is `warn`, never
`error` out of the box:

- **`exit 2`** is matched with a shell-context regex that requires a separator
  before `exit` and a word boundary after `2` — so `exit 200` and
  `--exit-code 2` as an argument are NOT matched.
- **Only JSON written out whole and printed right there** is judged (`echo`,
  `printf`, `cat <<EOF`, `print`, `console.log`). An answer the script builds,
  keeps in a variable or pipes to another program is left alone.
- A hook with any other refusal in it (`exit 2`, a second answer, one testbud
  cannot read) is never flagged as `wrong-field`: one of them may work.
- Only events in the dialect's **no-effect set** (`SessionStart` / `SessionEnd` /
  `Notification` / `Interrupt` / `PostModelSwitch`) are flagged for `wrong-event`; everything else —
  including `PostToolUse` (feedback) and the genuinely-blocking events — is left
  alone.
- The **no-effect event set is injected** from the dialect (`noEffectHookEvents`,
  never hard-coded): a Codex adapter injects its own, so the detector is
  harness-neutral (same `core ⊄ adapter` pattern as `verifyHookEvents`). Absent ⇒
  the check doesn't run for that harness.

Same detector used by `testbud audit` (`scan`) and the `hook-block-ineffective`
lint rule — one detector, two callers, no drift.

## Configuration

```json
{ "rules": { "hook-block-ineffective": "warn" } }
```

### Severity

| Value              | Behavior                                                                  |
| ------------------ | ------------------------------------------------------------------------- |
| `"error"`          | `testbud lint` exits 2 on a `wrong-field`; `wrong-event` still only warns |
| `"warn"` (default) | Prints a warning, exits 0                                                 |
| `false`            | Skip the check                                                            |

## Scope

Hook commands in `.claude/settings.json`, `.claude-plugin/plugin.json`, and
`hooks/hooks.json`. testbud reads the text of the command itself, and the files of
a hook it compiled. It does **not** open a script a hand-written command runs: the
same mistake is caught inline and missed inside `sh my-guard.sh`. To check a
script, [run it in a test](../harness-testing.md).

## The durable fix

Patching the field or the event assignment removes the immediate finding. But
the **root cause** is that hand-written shell hooks require the author to
correctly choose the exit code, the JSON field, and the event — each a
footgun the compiled-hooks design makes **unrepresentable**:

- You never write the exit code or the field (the compiler emits them from a
  closed vocabulary).
- The role (`experimental_defineHook` / `experimental_definePromptGate` / `experimental_defineStopGate`) constrains
  which events can carry a block decision — a category mistake is a `tsc` error.

Rewriting the hook as a **compiled hook** (`testbud/hook`) is the durable
solution. See [docs/compiled-hooks.md](../compiled-hooks.md).

## See also

- [hook-script-exists](hook-script-exists.md) — a hook whose script file doesn't exist on disk.
- [hook-events](hook-events.md) — a hook registered under a typo'd event name (silently never fires).
- [hook-matcher](hook-matcher.md) — a hook matcher that silently never matches.
- [docs/compiled-hooks.md](../compiled-hooks.md) — make this class of bug unrepresentable.
