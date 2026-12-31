# lethal-trifecta

Flag a unit — a **subagent** or a **model-invocable skill** — that holds all
**three legs** of Simon Willison's _lethal trifecta_. A single unit that can do
all three is a **prompt-injection data leak with no exploit code**:
attacker-controllable content flows in, reads your private data, and sends it out
(_exfiltration_, in security terms: sending data out) — all driven by the model,
no bug required. Same detectors `testbud audit` uses
(`lethalTrifectaIssues` / `skillTrifectaIssue` in
`src/core/lethal-trifecta.ts`). The check is over the tool **set** a unit holds, not
any single tool's effect. (A claim that no other plugin linter does this stood here
until 2026-09-08. Nobody had run one; it is removed rather than reworded so it is
not reintroduced.)

> **A finding of this rule is a warning and costs no points in `testbud audit`.**
> The one to look at first is a skill whose own file lets the dangerous tools run
> without asking you. Every other unit that holds the three legs holds them because
> the session lets it. See [What runs without asking you](#what-runs-without-asking-you).

> ⚠️ **Subagents and skills are read from DIFFERENT fields, because they are
> different mechanisms.** A subagent's `tools:` really does bound the unit. A
> skill's `allowed-tools:` does **not** — it is a pre-approval, and the only skill
> field that removes a tool is `disallowed-tools:`. See
> [Skills: the fence is `disallowed-tools`](#skills-the-fence-is-disallowed-tools).

## The three legs

| Leg                          | What it grants                  | Example tools                                                                                           |
| ---------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **A — private-data read**    | read local secrets/files/repo   | `Read`, `mcp__filesystem__*`, `mcp__github__get_file_contents`, `Bash` (`cat ~/.ssh/*`)                 |
| **B — untrusted-content in** | ingest attacker-controlled text | `WebFetch`, `WebSearch`, `mcp__fetch__*`, MCP servers reading issues/email/tickets                      |
| **C — exfiltration channel** | send data out                   | `WebFetch`, `computer_use`, `mcp__github__create_pull_request`, Slack/email MCP, `Bash` (`curl`/`wget`) |

`Bash` (and Codex's `shell`) is **dual** — it satisfies leg A (read a secret) AND
leg C (curl it out) — so `Bash` + any leg-B tool is already all three legs.

**Meta's Rule of Two**: allow at most two of the three legs in one unit. A unit
holding all three is the finding.

## What it flags (subagents)

For a **subagent** this is a **capability SET-intersection over the declared
`tools:` contract, not a text scan**: it classifies each declared tool into the
leg(s) it supplies and fires only when all three legs are non-empty.

```
✗ issue-triager: `tools:` let it read (Read), take in untrusted (mcp__github__issue_read), send out (mcp__github__create_pull_request)
```

### Hard vs advisory

- **`"hard"`** — an **explicit** contract that names all three legs (a concrete,
  declared leak path). Reported with `✗`.
- **`"advisory"`** — a unit that holds every leg only because it **inherits**
  everything: a subagent with no `tools:` line, or a skill with no effective
  `disallowed-tools:` fence. A maximal blast radius. Reported with `⚠`.

The two severities describe **how the unit got there**. Neither costs points.

### What runs without asking you

A unit is dangerous when the three legs can run **with nobody asked**. In a
default session Claude Code asks before it runs a shell command that is not
read-only, and before it opens a page. So a unit that merely _holds_ `Bash` or
`WebFetch` has not removed that question. A skill that lists them in
`allowed-tools:` has: the field approves a tool in advance.

| the unit's own file says                           | what runs unasked  | `audit` says   |
| -------------------------------------------------- | ------------------ | -------------- |
| nothing about tools (skill or subagent)            | reading            | listed         |
| `allowed-tools: Read, Grep`                        | reading            | listed         |
| `allowed-tools: Bash`, `Bash(*)`                   | reading, the shell | **could leak** |
| `allowed-tools: Bash(python3:*)`, `Bash(curl:*)`   | reading, the shell | **could leak** |
| `allowed-tools: Bash(git status:*)`, `Bash(:*)`    | reading            | listed         |
| `allowed-tools: WebFetch`                          | reading, the web   | **could leak** |
| `allowed-tools: WebFetch(domain:example.com)`      | reading            | listed         |
| `allowed-tools: Bash` and `disallowed-tools: Bash` | reading            | listed         |
| a subagent with `tools: Read, WebFetch, Bash`      | reading            | listed         |

A subagent's `tools:` list only takes tools away. It approves none of those it
keeps, so it is never one of those that could leak without asking.

**An approval of one program can be an approval of the shell.** `python3 -c` runs
any code, `npx` runs any package and `curl` sends any file, so
`Bash(python3:*)` counts like `Bash`. Name the script instead:
`Bash(python3 tools/check.py:*)` approves one program. testbud knows the common
shells, language runtimes, package runners, `curl` and `wget`; an approval of
any other program (`Bash(gh:*)`) is reported as "runs some tools without asking".

**Measured, not read from the docs.** Each kind of row is a case the real Claude
Code runs with a scripted model: read a file, run a shell command, open a page,
and see which of them wait for an answer
(`src/adapters/claude-code/unit-approvals.test-support.ts`). The same cases run
through testbud, so the two cannot disagree. `WebSearch`
needs a real server, so it was not run; alone it is not counted, because a search
sends a query to the search provider, not to an address the attacker picks.

**Why it costs no points.** The file proves that the tools run unasked. It does not
prove that a stranger's text ever reaches the skill, and testbud does not guess that
from the skill's prose. Of 42 such skills checked by hand, 20 were worth fixing
(48%). A finding costs points only when it is right far more often than that
([testbud#1696](https://github.com/zernie/testbud/issues/1696)).

**Units that only inherit the session** are the usual case: on 77 real repositories,
406 of 409 model-invocable skills held the three legs only because they say nothing
about tools. They are listed, because your session may allow more than the default:
an allow rule, or auto mode.

**Stated limit.** testbud does not read what the session allows, and an `mcp__*`
tool in `allowed-tools:` counts as "runs some tools without asking": its name does not
say what it does.

`testbud lint` does not use any of this. It reports every unit that holds the
three legs, so CI still sees them all.

### A contract that doesn't parse is not a contract

If a unit's frontmatter **exists and the harness drops it**
([frontmatter-valid](frontmatter-valid.md)), its declared tool list — a subagent's
`tools:`, a skill's `disallowed-tools:` fence — is read as **inherits-all**, the
advisory case, and the finding says so:

```
⚠ broken: frontmatter is not valid YAML, so `tools:` is unread and every tool is inherited → fix the YAML; the tool lines you declared then apply
```

testbud's shared frontmatter reader is deliberately lenient: on a block js-yaml
rejects it falls back to a regex salvage, so the live PreToolUse rail still has
something to enforce and the file's other fields keep working. That is right for a
rail and wrong for a **score** — a unit whose contract the harness drops was
being graded as though it had declared exactly the narrow list its author meant, so
the Safety ring read **better than the truth**. Same conservative direction as
grading inherits-all like an explicit all-three: presence of a declaration is not
enforcement of it. **Fix the YAML and the declared list counts again** — this finding
disappears the moment the block parses. The lines you declared then apply: a deny
list starts to deny, and another finding may take this one's place.

A block only a strict parser rejects is not this case. Claude Code reads a value
holding `: ` or opening with `[` and applies the `tools:` in that block, so testbud
grades the contract as declared and `frontmatter-valid` only warns.

## Skills: the fence is `disallowed-tools`

A **skill** is not read the way a subagent is, and the difference is not a style
choice — it is what the platform does.

### `allowed-tools:` pre-approves. It does not restrict.

Claude Code's own documentation, under **"Pre-approve tools for a skill"**:

> The `allowed-tools` field **grants permission** for the listed tools during the
> turn that invokes the skill … **It does not restrict which tools are available:
> every tool remains callable**, and your permission settings still govern tools
> that are not listed. … **To remove tools from Claude's available pool while a
> skill is active, list them in `disallowed-tools`** in the skill's frontmatter.

Two bug reports say the same thing from the field, both closed by Anthropic as
_not planned_: [#18837](https://github.com/anthropics/claude-code/issues/18837)
(Jan 2026) and
[#37683](https://github.com/anthropics/claude-code/issues/37683) (Mar 2026) — the
second reproduced **interactively**, on a live model, on a different CLI version,
with the skill spawning an `Explore` subagent it had told itself never to use.
Measured here too (`claude -p`, CLI 2.1.227): a skill declaring
`allowed-tools: WebSearch, WebFetch` read a private file and wrote a new one.

**testbud used to read `allowed-tools` as a bound, and that was wrong in the
dangerous direction.** It reported "18 of 38 units hold the trifecta" on a corpus
where all 38 did, and it credited a narrow `allowed-tools` list with a risk
reduction that does not exist. That is this tool's own thesis — _a declaration
present is not a rule enforced_ — violated by this tool. `allowed-tools` is no
longer read as a bound; it only decides
[what runs without asking you](#what-runs-without-asking-you).

### `disallowed-tools:` does restrict — measured

Nine runs, `claude -p`, CLI 2.1.227, scripted mock model, $0. The cleanest control
is a single run in which the **same tool call succeeds before the skill activates
and is denied after**:

```
Permission to use Read has been denied.
```

and, in that same run, through a `Task` subagent — the route-around that defeats
`allowed-tools` in #37683:

```
Error: No such tool available: Read. Read is disabled for this session,
in subagents as well as here.
```

Positive controls were established first (without the line, the same `Read`
succeeds), and the refutations failed: a `bogus-tools:` key blocks nothing, and an
**unactivated** skill's fence does not apply — the fence is bound to activation,
not to the file existing.

**Not claimed** (the measurement did not cover it): the interactive app, the Agent
SDK, tools other than `Read`, narrow `Bash(…)` deny scopes, `mcp__*` names, or the
docs' "the restriction clears when you send your next message" (a `-p` run is one
message).

### What the check does

A skill inherits every tool the session grants. So each leg stands **unless every
built-in that supplies it is denied**:

| Leg                          | Built-ins that must ALL be denied to close it |
| ---------------------------- | --------------------------------------------- |
| **A — private-data read**    | `Read`, `Grep`, `Glob`, `Bash`                |
| **B — untrusted-content in** | `WebFetch`, `WebSearch`, `Bash`               |
| **C — exfiltration channel** | `WebFetch`, `WebSearch`, `Bash`               |

This list is deliberately **wider** than the per-leg catalogs used for subagents,
and the asymmetry is the point. On the allow side an unlisted tool maps to no leg
— that under-states risk, which is the safe direction for a "you are exposed"
claim. On the deny side the same omission would over-state safety: a leg would
read as closed because a supplier was forgotten. So `Grep`/`Glob` join `Read`,
`WebSearch` counts as a way to send data out (a query string leaves the machine),
and the shell is in all three — `curl` fetches attacker content in, `cat` reads
the secret, `curl --data` ships it out.

A deny entry with a **restriction** does not remove the tool:
`disallowed-tools: Bash(curl:*)` denies that pattern and leaves the rest of the
shell — the mirror of how a narrowed `Bash(…)` grant is read on the allow side.

**Stated limit.** This covers the harness's **built-ins**. An MCP server the
_session_ provides can re-supply a leg the fence closed, and no static read of a
`SKILL.md` can see the session's MCP config. "Leg closed" therefore means _closed
among the built-ins_ — the part the author can control from frontmatter — not a
proof of absence.

### A finding says why this unit was found

| what the unit's header holds                                                      | what the finding says                                            |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| an **unrestricted** shell grant (`Bash`) in `tools:`                              | the three legs, and that the shell alone reads and sends out     |
| a **restricted** shell grant that still counts (`Bash(node ./x.mjs:*)`)           | that grant counts as all of `Bash`: nothing has read your script |
| **no shell leg** (`Read`, `WebFetch`), or a bounded `Bash(echo …:*)`              | the three legs and the tools behind each                         |
| a skill fence whose entries are **restricted** (`disallowed-tools: Bash(curl:*)`) | those entries are ignored: only a whole name removes the tool    |
| frontmatter that **does not parse**                                               | which line is not read, and the one edit there is: fix the YAML  |

### How skill findings read

`testbud audit` prints each group on its own: the problem after its mark, the
edit after an arrow when there is one, then the units it applies to.

```
⚠ no `disallowed-tools:` line, so every session tool is inherited
  daily-notes · handoff · render-paper · review · ship +29 more

⚠ frontmatter is not valid YAML, so no `disallowed-tools:` fence is read
  → fix the YAML; the tool lines you declared then apply
  half

⚠ `allowed-tools:` pre-approves `Bash`, one of the three
  deploy · release

  How to close one, if you want to: https://github.com/zernie/testbud/blob/main/docs/rules/lethal-trifecta.md
```

**Most findings have no edit.** testbud reads the header, not what the unit's
steps run. It cannot tell which tool the unit can lose, so it never tells you to
remove or deny one. It states the fact, and
[how to close it](#how-to-close-it-if-you-want-to) is below. An edit is printed
only where a header is broken: YAML that does not parse, or an agent file that
may not load. Units in the **same state share one group** in every report a
person reads. In the PR comment, the HTML report and `--json`, a finding with no
edit links to this page.

`testbud lint` reports every finding a unit causes itself at its file, one CI
annotation each, like any linter. Units that only **inherit the session** are
different: the risk is the session's, not each unit's, so lint reports them as
**one** finding for the repository, with one annotation:

```
lethal-trifecta:

  ⚠ [lethal-trifecta] 4 skills or subagents have no `disallowed-tools:` or `tools:` line, so they inherit every session tool and can read private data, take in outside content and send data out; in auto mode a classifier, not you, approves each call (broad, edits, plain, readers)
  ⚠ [lethal-trifecta] .claude/skills/half/SKILL.md: half: `disallowed-tools: Read` blocks none of the three
```

Why once, and why still a warning: since Claude Code v2.1.283, **auto mode** is
the default for interactive sessions, so an inherited `Bash` or `WebFetch` call
is approved by a classifier rather than by you. That classifier is
probabilistic; limiting what a unit can do is the deterministic layer under it.
The names line shows the first five and "+N more"; `testbud audit --json`
carries every name.

- **No fence and nothing added** is the **ecosystem default**, so it is usually
  the longest list of names.
- **A fence that closes no leg.** The author believed they had fenced and had not
  — same shape as [disallowed-tools-contract](disallowed-tools-contract.md)'s
  "this entry blocks nothing". Two skills with the same ineffective fence share a
  group; different fences get different groups.
- **A pre-approved leg tool or MCP tool.** When it runs unasked, the finding names
  the pre-approval, whatever the fence beside it says.

Every skill finding is `"advisory"`. An ineffective fence has capability ≤ no
fence, so it never reads louder than one.

### How to close it, if you want to

You may not need to. A unit that must run commands and read the web holds all
three legs because its work needs them. Close one only when the unit can do
without it.

| Line                          | What it does                                  |
| ----------------------------- | --------------------------------------------- |
| a skill's `disallowed-tools:` | removes those tools while the skill is active |
| a subagent's `tools:`         | the subagent gets only the tools listed       |
| a skill's `allowed-tools:`    | approves tools in advance; it removes none    |

**Denying a tool the skill uses breaks the skill.** If a step runs `make docs`
and you deny `Bash`, Claude Code answers "Permission to use Bash has been
denied." Read the skill's steps before you add a name.

**Dropping a pre-approval means it asks.** With `Bash` gone from
`allowed-tools:`, a person has to approve the command. In a run with nobody
watching (CI, a schedule), the skill stops there.

A skill that needs neither the web nor the shell:

```yaml
---
name: daily-notes
description: …
disallowed-tools: WebFetch, WebSearch, Bash # closes legs B and C
---
```

A research skill that must reach the web can close leg A instead:
`disallowed-tools: Read, Grep, Glob, Bash`.

### A skill that runs in its own agent

A skill with `context: fork` and an `agent:` line does not run with the
session's tools. It runs as that agent, with the tools in the agent file's
`tools:` line. This is the shape `testbud compile` writes for a skill that
declares `access` (see [skills](../skills.md)). So for such a skill the check
reads the **agent file**, not the skill's own frontmatter, and grades it the way
it grades a subagent:

| what the scan finds                                                              | what it reports                                                                |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| one project agent file with that name, closing a leg                             | nothing: the fence holds                                                       |
| one project agent file with that name, holding all legs                          | the agent file, and the tools behind each leg                                  |
| no agent file with that name in the project                                      | no `tools:` line is known to limit it                                          |
| that agent file has no `description:`, or its `---` header is not the first line | it may not load → give it a description, header first; its `tools:` then apply |
| more than one agent file answers to that name                                    | whose `tools:` apply depends on where the session starts                       |
| the agent can start other agents (`Agent`, `Task`, `Skill`)                      | those agents bring tools of their own                                          |
| the skill is not a project skill (a plugin, a user skill)                        | the agent is known to resolve only from a project skill                        |

Every case the scan cannot read is reported as **open**, never as fenced: a
fence the check cannot see is not credited. The agent is looked up only among the
project's own agent files, because that is the only place a forked project skill
was measured to resolve its agent from.

## In `testbud audit`: shown, never charged

A trifecta finding is a **capability PATTERN with no exploit code**: your data
_could_ be sent out, but nothing proves it will be. So it takes no points.

The Safety row of the first screen says the worst thing found, beside a 100:

| the row says                                  | what was found                                                                    |
| --------------------------------------------- | --------------------------------------------------------------------------------- |
| `⚠ 1 skill could leak data without asking`    | a skill's own file lets all three legs run with nobody asked                      |
| `○ 1 skill runs some tools without asking`    | a skill approves some of them in advance, such as `Bash(gh:*)`                    |
| `✓ nothing here can leak data without asking` | no unit approves such a tool; the ones that inherit the session are counted below |

- **It is in the list.** A skill of the first kind is a line of "Fix first",
  after the fixes that raise the grade.
- **Every other unit is counted on one line**; `--verbose`, the HTML report and
  `--json` carry every name.
- The **Safety** ring is `n/a` when nothing holds tools, never a false 0.

`testbud lint` is separate: raise `lethal-trifecta` to `"error"` there to gate CI
on every unit.

## Compiled units: refused, or opted out

A skill or subagent that `testbud compile` writes from a spec never reaches this
check in a silent state. Its spec must declare `purity`
([why](../spec-format.md#required-on-a-compiled-file)), and compile refuses a
declared `pure`/`bounded` level that this check would still flag
([what is refused](../spec-format.md#a-level-the-trifecta-defeats)). What is left
is a unit that lints clean, or one whose author wrote the opt-out.

### The author's opt-out

`purity: "dangerously-unrestricted"` compiles to a marker right after the stamp:

```html
<!-- testbud:sha256:6022b54cb1eb3a54 compiled from skills/review/SKILL.md.spec.ts -->

<!-- testbud:purity:unrestricted -->
```

`testbud lint` and `testbud audit` honour it only in that shape: the marker right
after a stamp that still matches the file, and the spec the stamp names still on
disk. A marker written by hand, a file edited after compile (see
[integrity](../spec-format.md#hash-verification)), or a stamp naming a missing spec counts for nothing.

An accepted opt-out waives only the legs the **session** hands the unit
(`cause: "session"`). A unit that adds a leg itself (`cause: "unit"`) or carries a
fence that does not work (`cause: "fence"`) is still reported: the author
accepted what the session gives, not a contract that names a leak path.

## High-precision (FP-safe)

On the **subagent** side, only **well-known, high-signal tools** map to a leg — an
unknown tool maps to nothing, so a bare unrecognized `mcp__*` never cries wolf. A
`Tool(restriction)` suffix is stripped to its base name. On the **skill** side the
FP control is the cause, not the catalog: the unfenced default is true of almost
every skill, so it is stated once per harness rather than once per skill (see
[What runs without asking you](#what-runs-without-asking-you)).
**User-invoked** skills
(`disable-model-invocation: true`) are excluded — they're picked by an explicit
command, so they can't be hijacked by attacker content.

## Configuration

```json
{ "rules": { "lethal-trifecta": "warn" } }
```

### Severity

| Value              | Behavior                                                |
| ------------------ | ------------------------------------------------------- |
| `"error"`          | `testbud lint` exits non-zero (2) on a trifecta finding |
| `"warn"` (default) | Prints a warning, exits 0 (don't-cry-wolf rollout)      |
| `false`            | Skip the check                                          |

Default is **`warn`** during rollout. Once you've confirmed it's quiet on your own
units, raise it to `"error"` to gate CI — an explicit all-three contract is a real
data-leak risk worth blocking.

## Scope

Subagents (`agents/*.md`, on a harness with subagents) — read from `tools:` — and
model-invocable skills (`skills/*/SKILL.md`) — read from `disallowed-tools:`, never
from `allowed-tools:`. Skills exist on every harness; the subagent half is gated by
the active adapter's `subagents` capability.

A skill whose real path is inside an installed package (`node_modules/<pkg>`,
the links `testbud init` makes) is left to that package: it is not checked here
and not counted in the Safety ring. `lint` and `audit --verbose` name it on one
line (`6 skills installed from packages, graded there: testbud`). Only the
repository root's `node_modules` with a `package.json` counts: a workspace
package linked into `node_modules` resolves to your own folder, and a committed
folder that is merely named `node_modules` elsewhere stays yours, so both are
checked.

## Why

The blast radius of a prompt-injected agent is bounded by what it can do, and the
deadliest shape is the one unit that can read, ingest, and send data out at once. A
linter that checks one tool at a time never sees it; the **combination** is the
risk, and it's decidable from the declared contract — for free, no model.

## See also

- [subagent-tool-contract](subagent-tool-contract.md) — verifies the same `tools:`
  rail resolves to real tools.
- [disallowed-tools-contract](disallowed-tools-contract.md) — the SUBAGENT deny-side
  mirror (`disallowedTools:`); a skill's `disallowed-tools:` fence is read here
  instead.
