# hook-matcher

Cross-reference each hook's **matcher string** against the harness tool catalog
and MCP server declarations. A matcher that can't select the tool name the
harness emits silently **never fires** — the hook runs zero times with no error,
and the gate it was meant to provide is simply absent.

Same detector `testbud audit` uses (`hookMatcherIssues` in
`src/core/hook-matcher.ts`); one detector, two callers, no drift.

## A matcher is a pattern, not a tool name

This is the fact the rule is built on, and it was **measured** against the real
`claude` CLI (2.1.226) driven by the scripted mock model — one hook per run, a
marker file the hook writes as the oracle:

| matcher             | tool called                                 | fired  |
| ------------------- | ------------------------------------------- | ------ |
| `Write`             | `Write`                                     | yes    |
| `Writ` / `rit`      | `Write`                                     | **no** |
| `rit.`              | `Write`                                     | yes    |
| `W(rit)e`           | `Write`                                     | yes    |
| `mcp__.*`           | `mcp__some_server__list_events`             | yes    |
| `mcp__.*__.*`       | `mcp__some_server__list_events`             | yes    |
| `mcp__[^_]+__[^_]+` | `mcp__some_server__list_events`             | **no** |
| `mcp__[^_]+__[^_]+` | `mcp__4f54037d-…-6130f3da1ef8__list_events` | yes    |
| `mcp__\w+__\w+`     | `mcp__some_server__list_events`             | yes    |
| `mcp__\w+__\w+`     | `mcp__4f54037d-…-6130f3da1ef8__list_events` | **no** |

Two rules follow, and the detector models exactly these:

1. a matcher with **no regex metacharacter** is compared by string **equality**
   (`rit` does not fire on `Write`, even though it is a substring);
2. a matcher **with** metacharacters is an **unanchored regex** (`rit.` fires on
   `Write`; `mcp__[^_]+__[^_]+` fires on the hyphenated server because `[^_]+`
   only has to reach _into_ the tool segment).

**Why patterns are the correct authoring form for MCP.** The server segment is
not stable: the same Google Calendar server appears as
`mcp__Google_Calendar__list_events` in one session and
`mcp__4f54037d-…__list_events` in another. A hook keyed to one literal id dies
silently when the id changes — so a pattern is the _robust_ choice, not a sloppy
one. Accordingly a pattern is validated by **compiling it and running it against
synthetic probes**, never by checking it against the literal `mcp__server__tool`
shape (see [#131](https://github.com/zernie/testbud/issues/131) — shape-checking
inverted the verdict on both contested forms).

### Each agent reads it its own way

The same text was run on five agents on 2026-12-27, one hook per matcher on a
shell call. `T` stands for the shell tool's name in that agent's hooks. testbud
checks Claude Code and Codex. The other three are here because a hook is often
copied between them.

| matcher                      | Claude Code 2.1.358 | Codex 0.153.0 | Gemini CLI 0.74.1 | Copilot CLI 1.0.129 | Cursor CLI 2026.12.23 |
| ---------------------------- | ------------------- | ------------- | ----------------- | ------------------- | --------------------- |
| `T`                          | yes                 | yes           | yes               | yes                 | yes                   |
| `T(echo hi*)`                | **no**              | **no**        | **no**            | **no**              | **no**                |
| `Other, T`                   | yes (a list)        | **no**        | **no**            | **no**              | **no**                |
| `T` with spaces around it    | yes                 | **no**        | yes               | **no**              | **no**                |
| `T` without its first letter | **no**              | **no**        | yes               | **no**              | yes                   |
| `T\>`                        | **no**              | yes (Rust)    | **no**            | **no**              | **no**                |

The Copilot column is its own `preToolUse` event. Claude Code 2.1.187 splits a
list on `|` only, so `Other, T` does not fire there. testbud says nothing about
that form on Claude Code, since current releases run it.

## What it flags

### permission-syntax: a permission rule in place of a tool name

```jsonc
{ "matcher": "Bash(git commit*)" } // no Bash call is ever selected
```

`Bash(git commit*)` is how a permission is written. A matcher is compared with
the tool's name alone, so this one reads as a pattern that needs a space, and no
tool name has one. Name the tool, and put the command where the agent looks for
it. On Claude Code that is the hook's own `if` field:

```json
{
  "matcher": "Bash",
  "hooks": [
    { "type": "command", "command": "./check.sh", "if": "Bash(git commit*)" }
  ]
}
```

Codex has no such field, so check the command inside the hook.

### no-tool-name: the matcher needs a character no tool name has

```jsonc
{ "matcher": "Edit, Write" } // on Codex: a comma is not a separator there
{ "matcher": "Write Bash" }  // on both
{ "matcher": "Bash;|Write" } // the first part is dead, the second still fires
```

→ Did you mean `"Edit|Write"`? A tool name holds letters, digits, `_` and `-`.
An MCP tool with any other character in its name reaches a hook with `_` in its
place (measured on both agents). When only one part of the matcher is dead, the
message names that part.

### tool-typo — close casing / spelling error

A **literal** bare token that is a close typo (edit distance ≤ 2) of a real
built-in tool name:

```jsonc
{ "matcher": "bash" } // never equals the tool name "Bash"
```

→ Did you mean `"Bash"`? Reuses the same `closestTool` helper as
`subagent-tool-contract` (one algorithm, no drift).

### invalid-regex — the matcher doesn't compile

```jsonc
{ "matcher": "mcp__[a-" } // unterminated character class
```

A matcher the regex engine rejects can never match anything. It gets its own
finding rather than being silently treated as valid. The engine in question is
the agent's, not the Node you run testbud on: `(?i:bash)` works on Claude Code,
and Codex reads Rust's regex syntax, so a matcher in Rust's own syntax is left
alone there.

### mcp-form: a name that is no MCP tool's

```jsonc
{ "matcher": "mcp_memory_search" }  // single underscores → not a tool name
{ "matcher": "mcp-memory-search" }  // hyphens → not a tool name
{ "matcher": "mcp__memory" }        // a server with no tool
```

Claude Code compares such a matcher with the tool's name as a whole, so it can
never be equal to one, and the hook is dead. When the server can be recovered, the
corrected `mcp__<server>__.*` form is suggested.

Older versions differ: 2.1.187 read a matcher with a hyphen as a pattern, so
`mcp__my-server` fired there. It does not on 2.1.358, which is what testbud goes by.

### mcp-unlikely: a pattern that looks like a slip

```jsonc
{ "matcher": "mcp_memory_.*" }             // single underscores
{ "matcher": "^mcp__srv$" }                // stops before the tool
{ "matcher": "mcp__my[-_]server__run" }    // fires, if you have a server "my-server"
```

testbud tries a dozen made-up tool names on the pattern, and none matched. That does
not prove that nothing can: the third one works. So it is said as "may match no MCP
tool", **costs no points**, and is [at most a warning](#severity). Only a pattern that
[needs a character no tool name holds](#no-tool-name-the-matcher-needs-a-character-no-tool-name-has) is called dead.

The names tried include a server segment containing an underscore
(`mcp__Google_Calendar__list_events`) and one containing hyphens
(`mcp__4f54037d-…__update_event`), plus probes **derived from the matcher's own
literal segments** — so a correctly scoped `mcp__memory__.*` or
`mcp__memory__search.*` draws no finding.

### mcp-narrow — it fires, but not on real server names

```jsonc
{ "matcher": "mcp__[^_]+__[^_]+" } // can't cross the `_` in `Google_Calendar`
{ "matcher": "mcp__\\w+__\\w+" }   // `\w` can't cross the `-` in the uuid form
```

This is **not** "never fires", and the message says so: it names the probes the
matcher actually misses and suggests `mcp__.*__.*`. Only a matcher that pins **no
literal server** and does match the simplest MCP name is judged here — a matcher
deliberately scoped to one server or a few tools is narrow on purpose and is
never flagged.

Asked only where the repository declares no MCP server, and it costs no points:
nobody can see from here which servers your sessions have.

### mcp-misses-declared: it skips a server declared here

```jsonc
// `.mcp.json` declares "my-server"
{ "matcher": "mcp__\\w+__\\w+" } // `\w` can't cross the `-`
```

→ use `mcp__.*__.*` if the hook is for every server. Where servers are declared,
their names are tried instead of made-up ones: a pattern that reaches all of them
is fine.

testbud cannot know which servers you meant, so this **costs no points** and is
[at most a warning](#severity). A pattern with an exception in it says that it is
not for every server, and is never a finding:

```jsonc
{ "matcher": "mcp__(?!internal__).*" } // every server but "internal"
```

### mcp-other-name: a declared server, by a name its tools do not carry

```jsonc
// in the plugin "acme", which declares the server "github"
{ "matcher": "mcp__github__.*" } // its tools are called mcp__plugin_acme_github__…
```

→ use `mcp__plugin_acme_github__.*`. The name a tool carries is the harness's own
fact, measured on the real program: Claude Code (2.1.187, 2.1.358) puts the plugin in
front of its servers, and Codex (0.153.0, 0.180.0) writes `my-dash` as `my_dash`. A
plugin kept in a repository that declares a server of the short name is left alone:
its hook does fire there.

### mcp-undeclared: a server declared nowhere here

```jsonc
{ "matcher": "mcp__ghost__search" } // server "ghost" not declared
```

The hook fires only for people who have that server, and testbud cannot see who
does. So it is said, **costs no points**, and is [at most a warning](#severity). It is said only when the repository
declares some server.

### not-a-source: a lifecycle matcher that names no source of its event

A matcher is not always a tool name. On `SessionStart` it is compared with how
the session started, on `Setup` with the flag that ran setup:

| event                       | sources (Claude Code)                                     |
| --------------------------- | --------------------------------------------------------- |
| `SessionStart`              | `startup`, `resume`, `clear`, `compact`, `fork`           |
| `Setup`                     | `init`, `maintenance`                                     |
| `SessionEnd`                | `clear`, `resume`, `logout`, `prompt_input_exit`, `other` |
| `PreCompact`, `PostCompact` | `manual`, `auto`                                          |
| `Interrupt`                 | `user`, `session`, `system`                               |

```jsonc
{ "SessionStart": [{ "matcher": "init" }] } // `init` is a Setup source
```

→ `` `init` is a `Setup` source, not a `SessionStart` one — the hook never
fires; move the hook to `Setup`. `` A name that belongs to no event lists the
event's sources instead. The kinds above run only on an event whose matcher
is a tool name, so a source matcher never gets a tool did-you-mean.

The table is the harness's own: each adapter's dialect records which events
match a tool name and which match a source
(`HarnessDialect.experimental_hookMatcherSubjects`). An event it leaves out
(an agent type, a file name, a notification type) is not judged. Only one name
is judged. A list or a pattern is left alone, and a name inside a source
(`start` in `startup`) is not called dead, since a harness that reads every
matcher as a regex would fire it.

## FP-safety (high-precision — won't cry wolf)

| Guard                      | What it skips                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Match-all**              | `*`, `.*`, `**`, and the empty matcher are the documented match-everything forms — skipped entirely.                                                     |
| **Alternation**            | `Edit\|Write`, `mcp__a__b\|Bash` — a mixed set is legitimate, so the typo and MCP checks skip it. Only a part that can match no tool at all is reported. |
| **Non-MCP patterns**       | `Bash.*`, `(Read)`, `^Edit$` — a pattern over built-in tool names, not a name; only a literal bare token is typo-checked.                                |
| **Could be a tool**        | `Bash(git*)` matches `Bashgi`. No such tool exists today, but one could, so it is not reported. This is a known miss.                                    |
| **Far unknowns**           | A bare token with no close built-in match (edit distance > 2) is **not** flagged — likely a plugin/MCP tool testbud doesn't know about.                  |
| **Deliberate scope**       | A matcher pinning a literal server (`mcp__memory__.*`) is never flagged as "too narrow" — narrowness is judged only for matchers meant to be generic.    |
| **No declared MCP set**    | If the repository declares no MCP servers, no server name is judged at all: it may exist at the user level (the same guard as `mcp-tool-resolves`).      |
| **Built-in MCP servers**   | `mcp__ide__…` and other servers in `dialect.knownMcpServers` are allowlisted even when not declared.                                                     |
| **Plugin-namespaced form** | `mcp__plugin_<name>_<server>__…` is skipped — the join is ambiguous.                                                                                     |

De-duplicates repeated findings (the same matcher on two tool events → one
finding).

**The suggestion converges.** Every `Did you mean` this rule emits is fed back
through the rule by a property test (`src/core/hook-matcher.test.ts`): applying
the advice must produce a clean matcher in one step. That test exists because the
rule once suggested `mcp__.*__.*` for `mcp__.*` and then rejected its own
suggestion, proposing `mcp__.*__.*__.*`, and so on forever.

## Configuration

```json
{ "rules": { "hook-matcher": "warn" } }
```

### Severity

| Value              | Behavior                                                |
| ------------------ | ------------------------------------------------------- |
| `"error"`          | `testbud lint` exits non-zero (2) on a bad hook matcher |
| `"warn"` (default) | Prints a warning, exits 0                               |
| `false`            | Skip the check                                          |

**`mcp-narrow`, `mcp-misses-declared` and `mcp-undeclared`** stay warnings even at
`"error"`: `testbud lint` prints ⚠ and does not fail on them. That holds for an `"error"` you wrote yourself too, because by the time
a rule runs testbud cannot tell yours from the one the `testbud:recommended` preset
sets. `false` still hides it.

## Scope

Reads each hook entry's `matcher` field from `.claude/settings.json` and the
plugin manifest (`.claude-plugin/plugin.json` / `hooks/hooks.json`). Runs
against the resolved harness dialect — a Codex repo's tool catalog and MCP
server list are injected via the Codex adapter.

## Why

A hook that never matches is enforcement that silently does nothing — exactly
the "false confidence" failure class testbud exists to eliminate (the same class
as a guard that `exit 1`s where `2` is required — see
[compiled-hooks.md](../compiled-hooks.md)). But a checker that reports a _working_ matcher
as dead is the same failure with the sign flipped: a user who obeys it ends up
with a hook that lints clean and never runs. That is why the pattern half of this
rule is decided by compiling and probing rather than by how the string looks.

## See also

- [hook-events](hook-events.md) — a hook on a typo'd event name (silently never fires).
- [hook-block-ineffective](hook-block-ineffective.md) — a hook that appears to block but silently doesn't.
- [hook-script-exists](hook-script-exists.md) — a hook whose referenced script is missing.
- [mcp-tool-resolves](mcp-tool-resolves.md) — the same MCP-server guard applied to a subagent's tool contract.
- [docs/compiled-hooks.md](../compiled-hooks.md) — make the whole class of matcher bugs unrepresentable.
