# Dogfood corpus: slices of real plugins

Slices of real, third-party plugins, each pinned to a commit. The loader, the audit and the rules are tested against them offline, with no model, in every CI run.

- **The list.** Every slice is named in [`test/real-repos/repos.json`](../real-repos/repos.json), under its repository, with the commit and the licence. `src/real-repos.test.ts` fails when a folder here is not in the list, and when `audit` charges a slice for something that has no checked answer in `test/real-repos/answers.json`.
- **Whole repositories** are not stored. `npm run test:real-repos` downloads each one of the same list at its commit and holds its charges to the same answers.
- **Other readers**: `src/adapters/claude-code/vendor.test.ts` (what the loader finds), `src/scan-vendor.test.ts` (what each rule says) and the hook, sandbox and agent tests.

## The policy

1. **Pinned and never modified.** The folder's name carries the commit (`name@sha`), so an upstream fix never changes a test.
2. **A slice, not a mirror.** Only the files a check needs: frontmatter, manifests, hook scripts. A repository that is only worth its breadth goes into the list with no slice.
3. **Only what the licence allows.** Permissive licences, each slice with its `LICENSE` and a `SOURCE`. A repository with no licence is never copied here; the list may still name it, because a run only reads it.

To add a slice: copy the smallest set of files into `test/dogfood/<name>@<sha>/` with `LICENSE` and `SOURCE`, add it under its repository in `test/real-repos/repos.json`, run `npm run real-repos:update`, answer what it added to `answers.json`, and add a row to a table below.

## Conformance / loader slices (clean, well-formed)

| Slice (`dir@sha`)                | Upstream                                          | Purpose                                   |
| -------------------------------- | ------------------------------------------------- | ----------------------------------------- |
| `superpowers@6fd4507`            | github.com/obra/superpowers                       | loader invariants; the known dangling ref |
| `oh-my-claudecode@deee3a4`       | oh-my-claudecode                                  | loader + coverage rungs                   |
| `wshobson-accessibility@cf6059d` | github.com/wshobson/agents (accessibility plugin) | loader + coverage rungs                   |

These carry their own `*.COVERAGE.md`. They double as **FP-guards**: every
high-precision rule (including the five newest) must stay at **zero** on them, or
`scan-vendor.test.ts` fails (the don't-cry-wolf regression).

## MCP server slices

Only the files that declare MCP servers, unmodified. Which file each harness
starts each server from is in `src/adapters/*/mcp-repositories.test-support.ts`,
held to testbud's reading, to the grade of the built `testbud audit`, and to the
real Claude Code and Codex (which get every server's command replaced). All MIT.
The OpenCode and Cursor adapters are not released, so there only the reading is
tested; both were compared with the real program by hand on 2026-12-28.

| Slice (`dir@sha`)            | Upstream                                | Shape                                                              |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| `octagon-mcp-server@4b0db52` | github.com/OctagonAI/octagon-mcp-server | the Claude Code manifest names a file in its own folder            |
| `gds-agent@bef2f3b`          | github.com/neo4j-contrib/gds-agent      | the Claude Code manifest names a root `mcp.json`                   |
| `ida-pro-mcp@127f4da`        | github.com/mrexodia/ida-pro-mcp         | servers in one manifest, a file named by the other                 |
| `kraken-cli@981418e`         | github.com/krakenfx/kraken-cli          | servers in both manifests, and again in `.mcp.json`                |
| `deja-vu@b6f4ff5`            | github.com/vshulcz/deja-vu              | the Codex manifest names a file in a sub-folder                    |
| `vsync@033ca4e`              | github.com/nicepkg/vsync                | no plugin: the same servers once for each of four harnesses          |
| `shopmon@b10e93c`            | github.com/FriendsOfShopware/shopmon    | no plugin, `.mcp.json` alone: Codex starts nothing                 |

## Rule fixtures (real-bug true-positives + calibration guards)

Kept **because** they pin a detector against reality — either a real defect it
must keep catching (true-positive) or a real-but-benign shape it must NOT flag
(calibration FP-guard). Samples for testing, **not** an endorsement; frozen at
their SHA.

| Slice (`dir@sha`)             | Upstream                                                                                                         | License                                            | Reproduces (verified)                                                                                                                                                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `madappgang-frontend@6097ad4` | github.com/MadAppGang/claude-code (`plugins/frontend/agents/tester.md`)                                          | MIT — Copyright (c) 2024 MadAppGang - Jack Rudenko | **True-positive (×3):** `subagent-tool-contract` (`AskUserQuestion` never available to a subagent), `frontmatter-valid` (the one-line `description:` isn't valid YAML), **and** a hard `lethal-trifecta` (Read/Bash + WebFetch/WebSearch + Bash/WebFetch = read-private ∧ ingest-untrusted ∧ exfiltrate) |
| `claude-octopus@5a9cab8`      | github.com/nyldn/claude-octopus (`skills/flow-define/SKILL.md` + `.claude/skills/flow-define/SKILL.md`, both from the same commit)                        | MIT — Copyright (c) 2026 nyldn                     | **True-positive** for the **surface-scope shadowing** bug (2026-08-18). Upstream ships each skill TWICE — 61 under `skills/`, 57 under `.claude/skills/`, **50 names in both, and all 50 pairs differ**. testbud read one discovery level and materialized it under the OTHER one's canonical key, so 71 files that exist on disk were never opened and the report named files it had not read. This slice is one such pair: the `skills/` copy is well-formed, the `.claude/skills/` copy has a multi-line unquoted `description:` that strict YAML rejects. Locks (a) both copies load as separate surfaces and (b) `frontmatter-valid` is attributed to the copy that is actually broken. Manifest deliberately NOT vendored — it lists 60+ skills the slice doesn't carry. |
| `davila7-perf-guard@869640b`  | github.com/davila7/claude-code-templates (`cli-tool/components/hooks/performance/performance-budget-guard.json`) | MIT — Copyright (c) 2025 Daniel (San) Ávila        | **Calibration FP-guard** for `hook-block-ineffective`. Its description says it "blocks deployments" but it's a `PostToolUse` hook that `exit 2`s — which on PostToolUse FEEDS stderr back to the model (a legitimate channel), not a failed block. Since block-vs-feedback intent isn't deterministically separable, the detector must **NOT** flag it (else it cries wolf on every nudge/lint hook). Locks the don't-cry-wolf calibration. Vendored as `.claude/settings.json`. |
| `trailofbits-skills-curated@6d05be4` | github.com/trailofbits/skills-curated (whole marketplace — 29 plugins, minimal slice: every `SKILL.md`/`agents/*.md`/`plugin.json`/`LICENSE`) | CC BY-SA 4.0 (repo); some plugins MIT | **True-positive, breadth (×29, not a bug-fixture single):** every plugin flagged `lethal-trifecta` (advisory) and `untested surface` (advisory); 28 of 31 skills applicable to the trifecta check have `fence: "none"` — 0 use `disallowed-tools:` despite 38 real `allowed-tools:` declarations in the same repo. A real security company's own reviewed marketplace, own contribution guide telling authors to write `allowed-tools:`. See `./trailofbits-skills-curated@6d05be4/SOURCE` for the full measurement. |
