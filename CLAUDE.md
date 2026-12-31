<!-- testbud:sha256:e4e3e0ee28161ba5 compiled from CLAUDE.md.spec.ts -->

# CLAUDE.md

## Positioning

testbud verifies the rule references in agent instruction files — that each linter rule exists AND is enabled, that file paths and scripts are real. ⚠️ ADOPTION DIRECTION (committed 2026-07-15): audit-FIRST, not spec-first. For a hand-written file, the markdown the user hand-edits is the SOURCE OF TRUTH and audit only suggests; enforcement of code-quality rules lands in the repo's NATIVE linter config (ruff/eslint), not the spec; the typed `.spec.ts` is an OPTIONAL authoring layer for harness-STRUCTURE rules only (subagent contracts, purity, railway, composition — what no linter can express). `init` is the GRADUATION to a spec, not the front door (`audit` is — see below); `adopt`/`strengthen` are skills, not verbs. The first pass writes nothing and asserts nothing false (ref-verification is advisory, never written into the file). `eject` always reverses. The rule: the spec AUTHORS, the native linter RUNS (same architecture as `@testbud/rule-enforcer`) — Rule of Least Power applied to enforcement homes. Audit-first is the ORDER of adoption, not a ban on specs: a compiled spec (`init`/`adopt-spec` → `.spec.ts` → the instruction file and skills) is the graduation path and the only place a reference is wrong by construction rather than caught later — references, structure presets, contracts. Whether hand-typed inline marks stay is undecided (#1241). See `docs/lint.md` and `docs/spec-format.md`.

Positioned in the harness engineering frame coined early 2026: Agent = Model + Harness. The harness has two enforcement modes — probabilistic compliance (prompts, instructions) and deterministic constraints (linters, types, hooks). testbud is the deterministic-constraints layer for instruction files.

The sharper, structural form of "deterministic constraints" is the CATEGORY line: markdown is inert prose, but a typed `.spec.ts` is a PROGRAM, so the whole PL/formal-methods toolbox applies to the harness — and none of it can apply to a markdown file. testbud is a COMPILER/VERIFIER for agent harnesses. What that buys, concretely: UNSAFE HARNESSES DON'T COMPILE — a config that leaks, exceeds its declared effect floor, hands off mismatched data, or mutates out of order is a TYPE error at edit time, not a runtime surprise a linter notices after the fact (SHIPPED: typed purity — `purity:'pure'+'Bash'` won't tsc — and typed composition); the keystone is TYPE-SAFE PIPELINING — `pipe(producer, pipeStep(agent, needs({…})))` cross-references at compile time that step N's ok SUPPLIES step N+1's needs, so a multi-agent pipeline DOESN'T COMPILE IF THE HANDOFFS DON'T LINE UP. The enforcement is GRADUATED/OPT-IN, never all-or-nothing — the Level 0/1/2 ladder, the plain `agent()` vs the opt-in typed `testbud/harness/claude-code` import, the `purity:'dangerously-unrestricted'` escape hatch — progressive like TypeScript's `strict`, not a wall.

THE ADOPTION FRONT DOOR is `testbud audit` — "Lighthouse for your harness": one zero-config command → SIX DETERMINISTIC category RINGS (`src/audit-score.ts` `CategoryKey`): FOUR are GRADED and sum into the A–F headline — Truthfulness/Triggering/Structure/SAFETY — and two are ADVISORY, printed and never summed (Tested, Evaluated; `advisory: true`), because a repo with no tests must read as unmeasured rather than as failing + each finding's fix inline + a shareable HTML report. A plain `audit` is a DETERMINISTIC READ — safe to run anywhere (even a prod-wired repo), IDENTICAL on every OS, none of the scanned repo's code executes (it asks the user's own git/npm/claude for versions, and `lint`, unlike audit, loads the linter configs: #1153). It is a LOCAL report (like Lighthouse), NOT a CI step — CI uses `testbud lint`. The TWO executing checks — live MCP resolution (do referenced tools resolve on the real server?) + trigger-rate (do your skills FIRE?) — sit behind ONE CONSENT (the read-vs-run axis, `src/scan-trigger-suggest.ts` `decideExecute`): at a TTY `audit` ASKS on every run (a bundled prompt that DISCLOSES confinement + cost) and REMEMBERS only a no in `.testbudrc.json` (`audit.measure: false`; a stale `true` is ignored with a warning); headless (`--json`/CI/non-interactive/agent) it stays a read + a one-line nudge (never hangs, never silently executes). It runs the executing checks only when a human can consent; AUTOMATION tests the harness via the `testbud` testing API + skills, never the report verb. THE SAFETY BATTERY (do your hooks actually block?) is DELIBERATELY NOT an audit ring (narrowed 2026-06-27, founder "no half-made shit pre-release"): running ARBITRARY hooks safely needs cross-platform confinement and that's parked: that confinement now exists on both OSes (srt), but making the battery an audit ring is a separate decision not yet taken — so rather than ship a Linux-confined/Mac-unconfined ring, the battery lives in the `testbud/hook/testing` testing API (`guardrail-check`/`runGuardrail`) where you opt in EXPLICITLY (a test you wrote, no zero-config-safety promise to break). ⚠️ THE BATTERY IS NOT THE SAFETY RING, and conflating them cost this file an untrue sentence for months: the Safety ring SHIPS TODAY, fed by the STATIC lethal-trifecta capability check (`lethalTrifectaIssues` → `report.trifectaFindings`), which reads a tool-SET and executes nothing, so no confinement gates it; its findings are warnings that cost 0 points until they are proven (#1696). What confinement gates is adding a RUN-BACKED input to that ring — do your hooks actually block? — and that is what stays parked. Everything renders FROM the versioned `AuditReport` JSON (`src/audit-report.ts`, `schemaVersion`), never from the HTML: the local React/shadcn single-file report and `audit --json` for CI. The report UI is a real Vite + React + shadcn app (`report/`) built to ONE self-contained file the CLI fills with the JSON (React runs in the reader's browser; the CLI ships only the built template + stays runtime-dep-light), and its components are presentational so any other renderer works off the same JSON contract.

The cross-referencing engine is what the tool is built on: `enforce("@typescript-eslint/no-floating-promises")` verifies the rule exists AND is enabled in your linter config. Same for ESLint, Ruff, Clippy, Pylint, RuboCop, Stylelint, Cedar policies (for AWS Bedrock AgentCore and other Cedar-using runtimes), and the JVM/Go ecosystem — detekt, ktlint, Checkstyle, golangci-lint. The rule name is resolved against each linter's own catalog rather than matched as a string, and the enabled state is read from the project's config.

Authoring-time feedback comes two ways: `generate-types` emits a `.d.ts` so the TS compiler PROVES `.spec.ts` references at edit time, and `generate-schema` emits a JSON Schema so a YAML LSP autocompletes and squiggles `testbud:` frontmatter rule names — same guarantee, no TypeScript required. Both scan all 11 catalog APIs, package.json, and project files.

Second layer — TESTING the harness (`docs/harness-testing.md` is the guide; do not restate it here). Three tiers, cheapest first: `runHook` pipes a synthesized event to a hook process (no model, no key, reaches every event); `runHarnessTest` drives the real agent binary against a scripted mock model; `testbud eval` drives a real model across arms x trials. THE DISCIPLINE, which constrains what you build rather than describing it: push every question that can be answered deterministically DOWN a tier, and let only the two irreducibly-real-model questions — does a description FIRE, does behaviour MOVE — touch a real model. The real-model tier runs on the user's own Claude subscription (testbud drives their own `claude` CLI), which is why a team can afford harness evals at all; CI runs only the free deterministic tiers. Never claim the mock-model tier is itself distinctive — every code-defined SDK ships a fake model. What no SDK does is test the harness loaded AS IT SHIPS, enforce a subagent's tool contract deterministically, and put a real-model tier on the sub.

Third layer — COMPILED HOOKS, the GATE instrument (`testbud/hook`, src/core/hook-program.ts; `docs/compiled-hooks.md` is the guide and `docs/experimental.md` holds the exit criteria — do not restate either here). A hook is authored as a PURE typed `(event) => Decision` over a CLOSED vocabulary and compiled to the harness protocol, so whole classes of hook bug become unrepresentable: the author never writes the exit code or JSON field, the matcher is AST-backed rather than a glob over the command string, an import outside `testbud/hook` does not compile, the artifact is SHA-stamped and a hand-edit is refused fail-closed by a tool-call gate and warned about and skipped by any other hook, and a category mistake is a tsc error. THREE THINGS TO KEEP SAYING, because each is a claim someone will overstate: the entry points are exported `experimental_*` and renaming one is not a breaking change; compile and verify fix AUTHORING and LOGIC, never the harness's DELIVERY; and a model can route around a tool entirely (#45427/#32376), so a gate is a STRONG DEFAULT and never an unbypassable wall. The old subagent-bypass limit (#34692) is FIXED as of CC 2.1.241 and pinned by src/subagent-delivery.real-agent.test.ts — prose cannot notice that someone else's product moved, a test can.

Multi-harness by design (a hard requirement). testbud targets Claude Code today but the core is harness-agnostic: every Claude-Code-specific fact lives behind one of five injectable ports — `HarnessDialect`/`PluginLayout`/`HarnessRuntime`/`HookProtocol`/`ModelMock` — bundled per harness as a `HarnessAdapter`. Adding a harness is writing one adapter object and registering it; the boundary rule (core ⊄ adapter) keeps the core untouched. Third-party adapters are a first-class, supported extension point: `testbud/harness/kit` exports the five ports plus a conformance kit, documented in `docs/authoring-an-adapter.md`. Backwards compatibility is non-negotiable, so an existing call keeps its Claude Code default (the CLI reads the declared harnesses; the library selects by import) and adding adapters never breaks existing consumers. Claude Code is the MAIN harness because it is the most used one, never a privileged one: a new capability takes its adapter as an argument, and a built-in adapter gets nothing a third-party adapter cannot have. A PORT IS DESIGNED AGAINST FOUR AGENTS: Claude Code, Codex, GitHub Copilot and Cursor, the ones over 20% in the 2026 Stack Overflow survey. The first two have adapters; the other two are test adapters written on the public kit alone (`src/testing/{copilot,cursor}-prototype.test-support.ts`), so a dialect, layout or hook port that does not fit them fails in CI, before a fix would break someone (the runtime and model-mock ports have only the two adapters so far). A new or changed port is tried on all four; any other agent is welcome and never a reason to hold a port back. See `docs/harnesses.md`.

Cross-platform by requirement (macOS + Linux, as equals). Most devs are on a Mac, so nothing may be Linux-only. Confinement is ONE backend on both OSes behind the `Confiner` port (`src/core/confine.ts`): srt (`@anthropic-ai/sandbox-runtime`, `src/host/srt-confiner.io.ts`), which drives Seatbelt on macOS and bubblewrap on Linux, with our own egress proxy so per-host egress works on both; no usable sandbox means refuse. Two ORTHOGONAL protections, not one switch: HOST protection (can the code read my secrets / escape?) confines every hook test, script, harness test and local eval (bar an `inherit: "all"` eval), your own code included; with no usable sandbox they are refused unless the author names the opt-out (`sandbox: { dangerouslyUnsandboxed }`), and only an inline harness test of your own project runs unconfined, saying so on stderr; STATE protection (does RUNNING a model-driven skill mutate my world?) is UNCONDITIONAL — a fresh ephemeral run environment (throwaway CWD+HOME, scrubbed env), because the model, not the author, chooses the actions. The one honest gap: macOS has no process namespace, so a background process a confined command starts can outlive the run. Parity is held by CI, not prose — see the test-both-platforms rule. See `docs/safety.md`.

testbud does NOT do architectural linting. Use ast-grep, Dependency Cruiser, Steiger, or eslint-plugin-boundaries for that. testbud can reference their rules via `enforce()`.

## Direction

testbud is ONE LOOP, not a bag of features: DECLARE what the harness should do (the typed spec) → CHECK reality against that declaration. Four instruments are FACETS of the same loop, never a menu — VERIFY (lint/cross-ref/compile, author-time, free), GATE (compiled hooks, loop-time, free), MEASURE (evals on your subscription), OBSERVE (a local record of what the instruments saw). A feature belongs here only if it is a facet of declare→check.

DECIDABILITY DECIDES WHICH INSTRUMENT FITS WHICH SURFACE. On deterministic surfaces (a hook decision, a subagent's tool contract, a file/rule reference, a declared effect) the "supposed to" is DECLARED by the spec, so "did reality match?" is a deterministic check — precise, free, no model. On behavioural surfaces (does a skill FIRE here?) that question is undecidable statically, so it needs an authored expectation measured on a real model (`triggerRate`) — never claim a passive record catches a MISS. Prose like "write clean code" is neither and stays prose. The rule underneath: you can check a DECISION, you cannot check "does this fire" without running it.

## Architecture

Three rule types in specs:

- `enforce()` — delegated to external tool (linter, ast-grep, dependency-cruiser). testbud verifies the rule exists and is enabled.
- `guard()` — a path→command guard (e.g. `*.spec.ts` → `npx testbud compile`), compiles to `**Guard:**` and wires spec-driven automation into hook engines.
- `guidance()` — prose only, compiles to `**Guidance only**` in markdown.

Architectural linting (file pairing, import boundaries, AST patterns) belongs in external tools — reference them via `enforce()`.

Template literal types ensure linter names (`eslint/`, `ruff/`, etc.) are type-safe. Branded types (`VerifiedPath`, `VerifiedCmd`, `VerifiedRef`) distinguish verified references from raw strings.

Compilation: spec.ts → compiler reads spec, validates references (file paths via existsSync, npm scripts via package.json, linter rules via linter APIs), generates markdown with SHA-256 integrity hash.

Core modules: `src/core/spec.ts` (types + builders), `src/core/compile.ts` (compiler), `src/core/linter-check.ts` (checks a rule reference against the linters it is handed; the 11 catalogs are in `src/linters/`), `src/core/effects.ts` (static effect-surface / purity ladder), `src/core/bash-effects.ts` (deterministic Bash-effect classifier), `src/core/generate-types.ts` (type generator), `src/core/proofs.ts` (proof algorithms for self-evolving specs), `src/core/evolve.ts` (evolution engine).

Harness-adapter layout (hexagonal — see `docs/harnesses.md`). The tree is split so another harness sits beside Claude Code without touching the core:

- `src/core/` — the harness-agnostic reference-verification DOMAIN (spec, compile, linters, proofs, …). Knows nothing about how an agent runs.
- `src/adapters/claude-code/` — the Claude Code ADAPTER: the swappable ports + bundle + harness glue (the `HarnessDialect`/`PluginLayout`/`HarnessRuntime`/`HookProtocol`/`ModelMock` port impls, the `HarnessAdapter` bundle, agent/skill runtime, run-scripts, and a thin plugin-loader wrapper that defaults the CC layout). A future `src/adapters/<other-harness>/` mirrors it.
- `src/rules/` — the RULE layer, outer like the adapters: one module per lint rule (`src/rules/<id>.ts`, implementing core's `RuleSpec` port in `src/core/rule.ts`), the group record (`groups.ts`) and the set (`index.ts`). Only a composition root imports the set and hands it to core (`configFor`, `applyRules`); core and app never import a rule, spell a rule id or name a group.
- `src/` root — the application/composition layer AND the harness-testing LIBRARY: cli, scan, the harness-agnostic `plugin-loader` (layout-injected; the CC wrapper + every other adapter delegate to it, so no adapter imports a sibling), the deterministic runners (`harness-test`/`run-hook`/`eval` + `mock-model`/`sandbox`/`egress`/`judge`) that default to Claude Code via an injected `{ adapter }`, and the `testing`/`unit`/`integration`/`e2e` barrels that route through the runners and NEVER import an adapter directly.

The layers are enforced in `eslint.config.mjs` and dogfooded via `enforce("boundaries/dependencies")`: every file belongs to a layer (`src/core` domain, `src/adapters/<h>/` one adapter each, `src/cli{,-main}.ts` root, rest of `src/` app) and imports point inward only — no adapter→adapter, and only the root wires an adapter in. `local/no-harness-names` stops any file, tests included, from spelling a harness other than its own adapter's (name, directory, env vars). The rule layer is fenced the same way: a `boundaries` slot (core, app and adapters ✗→ a rule or the set; a rule → core only; only the root → the set), `local/no-rule-ids` (a rule id only in its own module) and `local/no-group-names`. Old violations are grandfathered. The architecture invariant is a verified reference, not a convention. Consumers select a harness by import (`testbud/harness/claude-code` beside the agnostic `testbud`/`testbud/eval`), not a runtime config key; the CLI selects per repo — a `--harness=` override or a `harnesses` key in `.testbudrc.json` written by `init` (the project-level declaration, distinct from the library's import-time selection) always wins. Without one, `lint` refuses, while `audit` reads each harness that has its own files (`PluginLayout.owns`: every path has one named owner or none). That key is an OBJECT keyed by harness name — `{"claude-code": {"roots": [".ai"]}, "codex": {}}` — and it REPLACED the flat `harness` + `surfaceRoots` pair outright, no alias: the old harness ARRAY's order silently decided which single layout everything was read under, so a repo declaring both got its skills OR its instruction file depending on which name it listed first, and no order gave it both (#240). Scoping each extra surface ROOT inside the harness that reads it removes the order, and a root under a harness whose layout reads nothing there is a hard error rather than a line that changes nothing. A repo declaring several harnesses still drives a byte-identical `CLAUDE.md`⇄`AGENTS.md` mirror when no sync tool fans it out. The config's SHAPE, its defaults and its error messages are ONE Zod schema, built by `configFor` (`src/core/config-schema.ts`) from the rule set the root hands in, and the config type is derived from the same declarations, so a key cannot exist in the type and be absent from the validator.

ARCHITECTURE TARGET, not shipped yet (each rung's status is in `src/CLAUDE.md`): DISCOVER once → PARSE once → DERIVE one model → CHECK (rules, pure over the model) → FIX (an edit, proven by relinting). DISCOVER, PARSE and DERIVE are adapter ports; CHECK is the rule layer. New code moves toward it; code that does not meet it is grandfathered and shrinks.

## Layout

What each ROOT directory is — the per-dir index; what one file does is in that file's own header. This repo is FIVE things at once — a TS library, a shipped Claude Code plugin, two auxiliary packages, a benchmark suite, and its own dogfood harness — so the root has a dir per concern, grouped here by concern.

THE LIBRARY (the one compiled thing):

- `src/` — all TypeScript source, compiled to `dist/`. The ONLY thing `eslint src/` lints, vitest sweeps (`src/**/*.test.ts`), and the 100% coverage gate covers. Hexagonal: `src/core/` (domain) · `src/adapters/<harness>/` (ports) · `src/host/` (the adapter for the machine itself — files and processes no harness owns; not a harness, so harness lists skip it) · `src/linters/` (the adapters for the linters testbud asks, handed to core as a `LinterRegistry`) · `src/entries/` (every package entry module, mirroring its export path — `testbud/hook/testing` is `src/entries/hook/testing.ts`; they are COMPOSITION ROOTS that only re-export, each wiring core + an adapter for one `exports` subpath; rules in `src/entries/CLAUDE.md`) · `src/*.ts` (composition root + library). Also `src/schemas/` = DEPRECATED mdschema presets, parked (see `src/schemas/DEPRECATED.md`). A module's test sits BESIDE it as `<module>.test.ts` — found by name, and what it proves is in its own header.
- `dist/` — compiled JS output (gitignored; the published artifact + the audit-report template).

THE SHIPPED PLUGIN (root-level by Claude Code plugin convention — these MUST sit at the repo root beside the manifest; they are markdown/shell consumed verbatim by the harness, never compiled):

- `plugin.json` (repo ROOT) — the AGENT PLUGINS 1.0.0 manifest (the vendor-neutral packaging standard, agent-plugins.org). Pins `$schema` to the 1.0.0 identifier; carries metadata only, since skills are discovered at the spec's fixed `skills/<name>/SKILL.md` path and the 1.0.0 schema has NO home for hooks/subagents. So the CC manifest below is NOT redundant — the two coexist by design (neutral = portability, CC = what only CC understands), and `src/agent-plugins-manifest.test.ts` fails CI if their name/version/description/license drift.
- `.claude-plugin/` — the CLAUDE CODE plugin manifest (`plugin.json`, the `hooks` block) + `marketplace.json`. The repo root IS the plugin root.
- `skills/` — the SHIPPED consumer skills (published; both manifests point here — the CC one explicitly, the neutral one by the standard's fixed path).
- `hooks/` — the SHIPPED plugin's hook scripts (pre-edit/post-edit/refs-nudge/eval-lock-nudge/session-start; published, referenced by `plugin.json`).

THIS REPO'S OWN HARNESS (how Claude Code behaves when a CONTRIBUTOR works in-repo — NOT shipped; `.claude/` is not published):

- `.claude/` — `settings.json` + `hooks/` + `skills/`. `.claude/skills/` holds the CONTRIBUTOR-only dev skills (add-a-linter, audience-check, audit-feedback-loop, code-quality, dogfood-cli, enforce-rules-format, generate-logo, hexagonal-architecture, landing-site, pr-to-lint-rule, screenshot, ship-a-feature, verify-docs-findable) + vendored deep-research + review-docs.

AUXILIARY PACKAGES (separate npm packages with their OWN `package.json`, NOT part of `src/`):

- `rule-enforcer/` — `@testbud/rule-enforcer`, the opt-in rule-SYNTHESIS engine + its two-stage blind-gold TRUST GATE (`gate.js`). Folded in from a former standalone repo; CI runs its gate (dogfood). The `pr-to-lint-rule` skill's engine.
- `report/` — `@testbud/report`, the Vite + Tailwind audit-report app that CONSUMES `@testbud/report-view` and builds it to one self-contained HTML template the CLI fills. Kept out of the CLI's runtime deps.
- `packages/report-view/` — `@testbud/report-view`, the SHARED source-only report view (presentational components + AuditReport schema + band tokens + theme.css) rendered by `report/` (and later `site/` + the in-browser demo) from the same AuditReport JSON. Wired as npm WORKSPACES (`packages/*`, `report`, `site`) — deps hoist to root, the published package's CI stays green.

DOCS (see the doc-tiers rule):

- `docs/` — PUBLIC user docs (what a user needs to act).

TESTS + FIXTURES + BENCHMARKS:

- `test/` — test DATA + tier config, NOT the unit tests (those are `src/**/*.test.ts`). Holds `test/dogfood/` (SHA-pinned vendored real plugins — see the dogfood-vendoring-policy rule), `test/real-repos/` (the one list of real repositories, and a checked answer for every charge `audit` makes on them), `test/fixtures/` (the E2E example-project), `test/{e2e,runners,types}/`.
- `examples/` — user-facing copy-paste `*.harness.ts`/`*.eval.ts` demos + compiled example specs; the CLI-fallback on-ramp.
- `bench/` — the real-model A/B benchmark corpus, deliberately OUTSIDE the vitest sweep (run by node, on your sub). Its free `corpus/verify*.mjs` self-checks are CI-gated.

BUILD + TOOLING + GENERATED:

- `scripts/` — the BUILD pipeline only (`api-extractor.mjs`, `build-report.mjs`), invoked by `npm run build`/CI.
- `tools/` — HUMAN-run maintenance scripts, never in CI. Each documented in `tools/README.md` (what + WHEN-run + live/dead status): live corpus-maintenance (`refresh-vendor.sh`, `update-real-repos.ts`), and the demo-asset tooling (`demo.sh`, `make-demo-gif.py`) for the demo assets.
- `api-surface/` — the committed public-API surface snapshots (`*.api.md`), one per exported entry point. A generated CONTRACT (lockfile-class), reviewed as a diff, never hand-edited: CI diffs the live `.d.ts` surface against these (the API surface gate) and fails a PR that changes a public export until `npm run api:report` regenerates + commits it. Distinct from the human API REFERENCE (TypeDoc → GitHub Pages).
- `.github/` — CI workflows (`ci.yml` is the gate). `.testbud/` — testbud's own output: runtime state is gitignored (hook observations, the runs ledger, caches); `generated.d.ts`, the compiled hooks and the eval locks are committed.

## Commands

- `npm run build` — Compile TypeScript to dist/
- `npm test` — Build and run all tests
- `npm run fmt` — Format with prettier
- `npm run fmt:check` — Check formatting
- `npm run lint` — Run ESLint on src/
- `npm run test:harness` — Build + run the deterministic harness tests (`*.harness.*`) on the in-repo CLI — needs the claude CLI, no API key
- `npm run test:eval` — Build + run the real-model harness evals (`*.eval.*`) on the in-repo CLI — needs claude + model auth
- `npm run test:real-repos` — Build + hold every charge `audit` makes on the repositories of `test/real-repos/` to its checked answer — downloads about 800 MB the first time; `npm run real-repos:update` rewrites the two data files
- `npm run test:vitest` — Build + run the cross-runner matcher constraints under vitest (`test/runners/*.vitest.mjs`)
- `npm run test:jest` — Build + run the cross-runner matcher constraints under jest (`test/runners/*.jest.cjs`)
- `npm run test:node-runner` — Build + run the shared `check.*` cases under node:test (`test/runners/checks.node-test.mjs`)
- `npm run test:types` — Build + type-check the vitest/jest matcher augmentation (tsc --noEmit on test/types/)
- `npm run setup:linters` — Install the pinned ruff, pylint and rubocop the linter tests call (CI runs it too); without them those tests skip by name

## Rules

### No Non Null Assertion

**Enforced by:** `@typescript-eslint/no-non-null-assertion`
**Why:** Use proper narrowing instead of ! assertions.

### No Floating Promises

**Enforced by:** `@typescript-eslint/no-floating-promises`
**Why:** Always await or return promises.

### Cognitive Complexity

**Enforced by:** `sonarjs/cognitive-complexity`
**Why:** Keep functions at or below 5 cognitive complexity (the shared limit in packages/eslint-config).

### Core Not Adapter

**Enforced by:** `boundaries/dependencies`
**Why:** Hexagonal boundary: every file in src/ belongs to a layer, and imports point inward only.

### Adapters Use Only The Kit

**Enforced by:** `boundaries/dependencies`
**Why:** core → kit → adapter: a built-in adapter imports testbud only through testbud/harness/kit (src/entries/harness/kit.ts), the API a third-party adapter gets, and the kit never imports an adapter.

### Never Parse Hook Lines

**Enforced by:** `eslint/no-restricted-imports`
**Why:** Never parse a hook command line, or anything else testbud writes: it is recognised by its stamp and judged by identity (a self-hash for compiled files, string equality with the plan for hook lines). [Details](docs/contributing/rules.md#never-parse-hook-lines)

### Export Naming

**Enforced by:** `local/experimental-name`
**Why:** Unstable exports carry an `experimental_` name, `@experimental` and `@beta`, each implying the others (this lint), and stable ones `@public`; a name has one entry bar a `@deprecated` copy (scripts/export-gates.test.ts); `paid_` marks the last name before money is spent (scripts/check-export-prefixes.mjs); verb, noun, combinator and `define…` naming is guidance only. [Details](docs/contributing/api-stability.md#naming)

### Never Skip Tests

**Guidance only** — All tests must pass. [Details](docs/contributing/rules.md#never-skip-tests)

### No Silent Skips

**Guidance only** — A skip must be LOUD, never a silent green. [Details](docs/contributing/rules.md#no-silent-skips)

### Zero Config By Default

**Guidance only** — `testbud compile` should work with just a .spec.ts file. [Details](docs/contributing/rules.md#zero-config-by-default)

### Dont Reimplement Linters

**Guidance only** — Architectural linting belongs in ast-grep/Dependency Cruiser/Steiger. [Details](docs/contributing/rules.md#dont-reimplement-linters)

### Parse Structured Input With A Real Parser

**Guidance only** — Parse a structured language with its real parser, never a hand-rolled regex or line scanner; SKILL.md and subagent frontmatter go through `src/core/frontmatter-read.ts`. [Details](docs/contributing/rules.md#parse-structured-input-with-a-real-parser)

### Never Close A Half Fixed Issue

**Guidance only** — An issue closes when the thing it REPORTS stops happening — not when a PR that mentions it merges. [Details](docs/contributing/rules.md#never-close-a-half-fixed-issue)

### Make The Distinction A Type

**Enforced by:** `@typescript-eslint/switch-exhaustiveness-check`
**Why:** When a value can be absent for MORE THAN ONE REASON, the reasons are separate facts and the TYPE must name them — a tagged union, not `T | null` / a boolean / a sentinel.

### Public Exports Are Opt In

**Guidance only** — Public exports are opt-in and gated: a new export lives in ONE entry (`package.json` `exports`), carries a release tag, fits `api-surface/budget.json`, and a new entry gets a row in the `docs/api/README.md` entry table; `testbud/hook` stays effect-free. [Details](docs/contributing/rules.md#public-exports-are-opt-in)

### Dogfood Vendoring Policy

**Guidance only** — The dogfood corpus follows one policy: SHA-pinned, MIT-only, vendored under `test/dogfood/<name>@<sha>/`. [Details](docs/contributing/rules.md#dogfood-vendoring-policy)

### One Detector No Drift

**Guidance only** — A harness fact has one home (one walk, one typed parse, one derived model) read by lint, audit and every renderer; a new check adds no walk or parse of its own. The hook hot path is exempt. [Details](docs/contributing/rules.md#one-detector-no-drift)

### Model The Harness Not The Disk

**Guidance only** — Model what the harness does, as its adapter declares: which files it loads, in what order and scope, which fields it honours or ignores; a file it does not load gets a reason, never a silent drop. A harness fact says in its adapter's `facts.test-support.ts` where it comes from; one nobody measured is unknown and never costs points. [Details](docs/contributing/rules.md#model-the-harness-not-the-disk)

### A Fix Is Proven By Relinting

**Guidance only** — A suggested fix is an edit; its test applies the edit and lints again: the finding is gone and nothing new appears. [Details](docs/contributing/rules.md#a-fix-is-proven-by-relinting)

### Compiled Output Lints Clean

**Guidance only** — Compiled output draws no `lint` or `audit` finding: refuse it at compile or opt out in the spec. [Details](docs/contributing/rules.md#compiled-output-lints-clean)

### The Dialect Is The Schema

**Guidance only** — Where a harness publishes no schema for a field testbud checks, the adapter's dialect is the schema (honoured, ignored, rejected); a field outside it is reported by its effect. [Details](docs/contributing/rules.md#the-dialect-is-the-schema)

### Lint Rule Calibration

**Guidance only** — Every deterministic check sits at the strongest enforcement its decidability allows, and no further. A new check names its three places: what finds the problem, what keeps it from coming back, and what makes it impossible to write, or why nothing can. [Details](docs/contributing/rules.md#lint-rule-calibration)

### Measured Before It Counts

**Guidance only** — A new rule enters a graded group only with a measured false-positive rate on a held-out labelled sample: none for `structural`, precision ≥ 90% for others; else it stays `experimental`. A finding costs points only once the agent's own program shows it true; until then, or if it guesses intent, it is `UNSURE`: free. [Details](docs/contributing/rules.md#measured-before-it-counts)

### Harness Parity And Extensibility

**Guidance only** — Design a new capability for all four agents (Claude Code, Codex, Copilot, Cursor) up front; an unmeasured fact is an issue in `STATED_FACTS`. [Details](docs/contributing/rules.md#harness-parity-and-extensibility)

### Adapter Aware Lint Rules

**Guidance only** — A lint/scan rule is scoped to the surface it checks, never to a harness: name it by the harness-neutral concept, thread the resolved adapter, and never hard-code a Claude Code literal in core. [Details](docs/contributing/rules.md#adapter-aware-lint-rules)

### Test Both Harnesses

**Guidance only** — A test of a harness-facing capability covers all four agents through `agentSuite`; an open cell names its issue. [Details](docs/contributing/rules.md#test-both-harnesses)

### Test Both Platforms

**Guidance only** — testbud runs on macOS AND Linux as equals: every test runs on both CI platforms, and a test that cannot run on one is listed in `test/platform-skips/` with its reason. [Details](docs/contributing/rules.md#test-both-platforms)

### Compose With Sync Tools

**Guidance only** — testbud is the author+verify layer, not the fan-out layer. [Details](docs/contributing/rules.md#compose-with-sync-tools)

### Smooth Adoption

**Guidance only** — `npx testbud init` works on the first run with zero config, sets up both layers (lint and test) on a new repo, and never hangs on a prompt in agent, CI or piped runs; zero config means a person at a terminal or a harness's own files, and headless with neither it refuses with the fix rather than guess a harness; it records the harnesses, which `lint` needs. [Details](docs/contributing/rules.md#smooth-adoption)

### Great Agent Flow

**Guidance only** — An agent handed 'install testbud and test my skills' must succeed by following the README's first screen to the one agent doc it links (`docs/for-agents.md`), without friction. [Details](docs/contributing/rules.md#great-agent-flow)

### Install Enforcement Model

**Guidance only** — `testbud init` enforces through rule groups keyed by confidence, not a menu of strictness presets. [Details](docs/contributing/rules.md#install-enforcement-model)

### Gate First Adoption

**Guidance only** — The adoption north star: `audit` (local, zero setup: it reads each harness's own files, and with only shared files asks at a terminal or refuses headless) and `lint` (CI, needs `harnesses` or `--harness=`, and never guesses) must be useful and safe for every repo; everything richer is invited, never forced, and the 'not evil' contract binds every adoption surface. [Details](docs/contributing/rules.md#gate-first-adoption)

### Hooks Are Safe To Adopt

**Guidance only** — A hook testbud compiles or ships never locks a user out of their own session: only its own `deny` exits 2; its own failure exits 1 with one stderr line naming the fix, and the wiring's failure policy blocks on it only for a gate on a tool call the agent can repair in the same loop. [Details](docs/contributing/rules.md#hooks-are-safe-to-adopt)

### Format Before Commit

**Guidance only** — Run `npm run fmt:check` before committing. [Details](docs/contributing/rules.md#format-before-commit)

### Run The Gates

**Guidance only** — The gate set is ONE COMMAND — `npm run check` — never a list you retype. [Details](docs/contributing/rules.md#run-the-gates)

### Pick The Test Tier

**Guidance only** — A new check goes in the cheapest tier that can decide it: unit, then harness, then eval; the full map is in `CONTRIBUTING.md`. [Details](docs/contributing/rules.md#pick-the-test-tier)

### Test Time Goal

**Guidance only** — CI time is a goal we track: every required check of a push aims at 5 minutes wall-clock, and `timeout-minutes: 8` kills any job past 8; a change to the workflows, the ESLint or vitest config, or a test's cost updates `docs/contributing/ci-speed.md` in the same pull request. [Details](docs/contributing/rules.md#test-time-goal)

### Conventional Commits

**Guidance only** — Commit subjects AND PR titles are Conventional Commits — they drive the release version via `@semantic-release/commit-analyzer` off `main` (`feat` → minor, `fix` → patch, everything else no bump). [Details](docs/contributing/rules.md#conventional-commits)

### Before You Open A Pull Request

**Guidance only** — Before changing what a rule, file kind, command or config key means, or when opening a pull request, read "Before you open a pull request" in CONTRIBUTING.md. Before undrafting a PR that adds or changes an export, command, config key or report field (fixes too), run the `ship-a-feature` skill and answer: will this shape force a breaking change later? [Details](docs/contributing/rules.md#before-you-open-a-pull-request)

### Lead With Easy Adoption

**Guidance only** — Public docs — and the README's FIRST SCREEN especially — must make CLEAR and UP-FRONT that adopting testbud is LOW-FRICTION: SKILLS + HOOKS do the mechanical work. [Details](docs/contributing/rules.md#lead-with-easy-adoption)

### Progressive Adoption

**Guidance only** — testbud must be adoptable incrementally, like TypeScript — but progressive about ENFORCEMENT DEPTH, NOT about whether obvious breakage fails. [Details](docs/contributing/rules.md#progressive-adoption)

### No Session Links

**Guidance only** — This repo is public: never put a Claude Code session URL in a commit or a PR. [Details](docs/contributing/rules.md#no-session-links)

### No Product Strategy Here

**Guidance only** — This repo is public: never commit roadmap, competitive analysis, go-to-market or design documents for capabilities that are not yet shipped — the line is built vs unbuilt. One exception: the architecture target for testbud's own internals, in `src/CLAUDE.md`. [Details](docs/contributing/rules.md#no-product-strategy-here)

### Hook Startup Cost Is Watched

**Guidance only** — A compiled hook runs on EVERY matching tool call, so what it LOADS is a user-visible cost paid per call, not per session. [Details](docs/contributing/rules.md#hook-startup-cost-is-watched)

### Subagent Model Note

**Guidance only** — When you launch a subagent, tell the user in one short line which model you chose and why. [Details](docs/contributing/rules.md#subagent-model-note)

### Surface Architecture Decisions

**Guidance only** — Tell the user WHERE you put a file, whether a thing is CORE, an ADAPTER or a PORT, and whether you extended something or created a sibling: they cannot see it. [Details](docs/contributing/rules.md#surface-architecture-decisions)

### Doc Per Rule

**Guidance only** — Every validation rule in .testbudrc.json must have a corresponding doc in docs/rules/<rule-name>.md. [Details](docs/contributing/rules.md#doc-per-rule)

### Rules Are An Outer Layer

**Guidance only** — A lint rule is a module in `src/rules/<id>.ts` implementing core's `RuleSpec`; `src/rules/index.ts` is the set, and only a composition root hands it to core — generic code never imports a rule, spells a rule id or names a group. [Details](docs/contributing/rules.md#rules-are-an-outer-layer)

### Rules Docs In Sync

**Guidance only** — `RULES` in `src/rules/index.ts` is the rule set; `docs/rules/README.md` must list every rule, and `docs/rules/` must hold a page for each. [Details](docs/contributing/rules.md#rules-docs-in-sync)

### Readme Brevity

**Guidance only** — README.md is the FRONT DOOR, read at a glance: a human decides in one screen, so it holds the tagline, one picture of real `audit` output, short sections and links, and every detail lives in docs/. [Details](docs/contributing/rules.md#readme-brevity)

### Docs Quality

**Guidance only** — The docs/ reference docs are the HOW the README defers to — they are NOT held to README brevity (depth is their job; a long reference doc is correct, a wall of undifferentiated prose is not). [Details](docs/contributing/rules.md#docs-quality)

### Prose Clarity

**Guidance only** — Public prose (README + docs/) must be CLEAR and SCANNABLE for a human skimming on a screen — not dense, jargon-packed, or wall-of-text. [Details](docs/contributing/rules.md#prose-clarity)

### Tidy Output

**Guidance only** — Output is tidy: one line per finding, the why in the rule doc, no repeats. [Details](docs/contributing/rules.md#tidy-output)

### Public Vs Internal Docs

**Guidance only** — Match the detail to the AUDIENCE — don't overload public readers. [Details](docs/contributing/rules.md#public-vs-internal-docs)

### No Internal Links In Public Docs

**Guidance only** — PUBLIC docs (`README.md` + `docs/*.md`) must NEVER link to or name-drop an INTERNAL doc (any internal-only file). [Details](docs/contributing/rules.md#no-internal-links-in-public-docs)

### Doc Consistency

**Guidance only** — Docs MUST stay consistent with the code. [Details](docs/contributing/rules.md#doc-consistency)

### Document The Why

**Guidance only** — Docs must give every user-facing DECISION and CONCEPT a discoverable home that answers WHY / WHAT, not only a command-or-API reference for HOW. [Details](docs/contributing/rules.md#document-the-why)

### Ts Essentials

**Guidance only** — USE `ts-essentials`, a RUNTIME dependency: import what it ships instead of hand-rolling an equivalent. [Details](docs/contributing/rules.md#ts-essentials)

### Jsdoc Is The Api Reference

**Enforced by:** `jsdoc/check-param-names`
**Why:** A JSDoc on an export says what it is for and when to reach for it, not how it works: TypeDoc renders it as the API site, `typedoc.json` fails a top-level export without one, and every `@param` names a real parameter.

### Prefer Immutable Updates

**Guidance only** — Build a new value, don't edit an existing one — and where the value crosses a function boundary, make the edit IMPOSSIBLE rather than merely absent. [Details](docs/contributing/rules.md#prefer-immutable-updates)

### Prod Grade Gha Cli

**Guidance only** — The CLI and the GitHub Action are production-grade, first-class surfaces — for most users CI is how testbud actually runs — and must be kept that way. The Action holds no logic: its bash maps inputs to CLI flags and posts what the CLI printed. [Details](docs/contributing/rules.md#prod-grade-gha-cli)

### Cohesive Cli Surface

**Guidance only** — testbud is ONE cohesive organism, not a pile of stray commands — the CLI, the GitHub Action, and the agentic-coding flow are three FACES of the same capability set and must stay coherent. [Details](docs/contributing/rules.md#cohesive-cli-surface)

### Cohesive Feature Delivery

**Guidance only** — A capability is ONE organism with MANY surfaces — and 'done' means coherent across ALL of them, not just the one you started with. [Details](docs/contributing/rules.md#cohesive-feature-delivery)

### Dual Language Tests

**Guidance only** — Harness/eval test SCRIPTS must run whether authored in JavaScript (`.mjs` / `.cjs` / `.js`) or TypeScript (`.ts` / `.mts` / `.cts`). [Details](docs/contributing/rules.md#dual-language-tests)

### One Schema Not Two Guards

**Enforced by:** `local/no-hand-rolled-guard`
**Why:** Supporting JavaScript callers does not mean re-writing the TypeScript types as hand-written runtime guards: a public input that must be checked at run time is described ONCE, as an Effect Schema, and the type is derived from it or bound to it by a compile-time test; a hand-written type predicate over unknown input is refused (grandfathered files only shrink); Zod is deprecated, and the files that still use it only shrink. [Details](docs/contributing/rules.md#one-schema-not-two-guards)

### Public Api Wraps Cleanly

**Guidance only** — A public function returns its outcome as data (a tagged union), throws only a tagged error class for a mistake in its input, takes callbacks that may return a Promise, and names no framework type (Effect, RxJS) in its signature, so a wrapper for any framework is a new entry, never a breaking change. [Details](docs/contributing/rules.md#public-api-wraps-cleanly)

### Analogical Transfer

**Guidance only** — Find non-obvious checks by analogical transfer: map a mature CS principle onto the harness, even when it looks crazy at first. [Details](docs/contributing/rules.md#analogical-transfer)

### Doc Tiers

**Guidance only** — This repo is public, with two documentation audiences: users (`README.md`, `docs/`) and contributors (`CLAUDE.md`, code comments); neither carries product strategy. [Details](docs/contributing/rules.md#doc-tiers)

### Secure By Default

**Guidance only** — Assume a stranger runs testbud on a private repo: take the least access that works, refuse when a protection is missing, and give every public safety claim a test or a command that proves it. [Details](docs/contributing/rules.md#secure-by-default)

### Audit Side Effect Free

**Guidance only** — `testbud audit` and every default lint/report path is safe to run anywhere: it never mutates the user's world or runs a stranger's code unconfined, and every executing check — live MCP, trigger-rate, and the ESLint rule catalog (`src/linters/rule-catalogs.io.ts`, which loads the repo's ESLint config) — sits behind the one consent. [Details](docs/contributing/rules.md#audit-side-effect-free)

### No Orphan Docs

**Enforced by:** `testbud/orphan-docs`
**Why:** Every `.md` in an opted-in directory (testbud scans `docs/`, declared via the `.testbudrc.json` `orphans` block) must be referenced from at least one other markdown file — README, a compiled instruction file, or another doc.

### Recompile On Spec Change

**Guard:** `*.spec.ts` → `npx testbud compile`
**Why:** Recompile instruction files when any spec changes.

### Regen Types On Config Change

**Guard:** `eslint.config.*`, `package.json`, `pyproject.toml` → `npx testbud generate types`
**Why:** Regenerate type definitions when linter configs or package.json change.

### Format Check

**Guard:** `**/*.ts` → `npm run fmt:check`
**Why:** Verify formatting on TypeScript file changes.
