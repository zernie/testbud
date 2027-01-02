import eslint from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";
import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import sonarjs from "eslint-plugin-sonarjs";
import todoPlz from "eslint-plugin-todo-plz";
import jsdoc from "eslint-plugin-jsdoc";
import nodePlugin from "eslint-plugin-n";
import globals from "globals";

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import experimentalName from "./eslint-rules/experimental-name.mjs";
import frameMint from "./eslint-rules/frame-mint.mjs";
import noLinterNames from "./eslint-rules/no-linter-names.mjs";
import noHarnessNames from "./eslint-rules/no-harness-names.mjs";
import harnessScope from "./eslint-rules/harness-scope.mjs";
import noGroupNames from "./eslint-rules/no-group-names.mjs";
import noRuleIds from "./eslint-rules/no-rule-ids.mjs";
import ruleOwnFile from "./eslint-rules/rule-own-file.mjs";
import noKitNames from "./eslint-rules/no-kit-names.mjs";
import noSkillFormat from "./eslint-rules/no-skill-format.mjs";
import noHandRolledResult from "./eslint-rules/no-hand-rolled-result.mjs";
import noFirstHarness from "./eslint-rules/no-first-harness.mjs";
import noHandRolledGuard from "./eslint-rules/no-hand-rolled-guard.mjs";
import oneGitDoor from "./eslint-rules/one-git-door.mjs";
import growthPromise from "./eslint-rules/growth-promise.mjs";
import {
  GROUP_NAMES,
  GROUP_SET_NAMES,
  LINTER_NAMES,
  RULE_IDS,
  RULE_IDS_IN_IDENTIFIERS,
  RULE_IDS_NOT_IN_STRINGS,
} from "./eslint-rules/fence-names.mjs";
import { ZOD_GRANDFATHERED } from "./eslint-rules/zod-grandfathered.mjs";
import { ASYNC_SPAWN_GRANDFATHERED } from "./eslint-rules/async-spawn-grandfathered.mjs";
import {
  APP_LIBRARIES,
  AS_UNKNOWN_AS,
  ONE_COLLECTION_LIBRARY,
  PURE_LIBRARIES,
  SIZE_LIMITS,
  functionalCode,
  ioGlobals,
  layers,
  strictTypeScript,
  testSizes,
} from "./packages/eslint-config/index.mjs";

/** The barrel entry points no internal module may import (see the block that uses it). */
// THE APP LAYER RUNS ON THE ADAPTER IT IS HANDED, NEVER ON THE DEFAULT ONE.
// `scan-behavioral.ts` fell back to the default harness's layout whenever a
// caller passed only `{ adapter }`, so the audit's trigger tier read a Codex
// repository under the Claude Code layout, found no skill, and printed an empty
// result as if it had measured one. The default is chosen once, by a
// composition root (`src/cli{,-main}.ts`, `src/entries/**`); everything else
// takes the adapter as an argument. Existing uses are bulk-suppressed and only shrink.
// Turn off is-immutable-type's process-wide cache. It keys a type's immutability
// by type identity alone, so `functional/prefer-immutable-types` returns a value
// computed for another file's call and a file's findings depend on which files
// the same process linted first (upstream is-immutable-type#625). With the cache
// on, a full run missed 6 real findings and a `--concurrency` run disagreed with
// a single-process one; with it off they are finding for finding identical.
// eslint-plugin-functional reads this variable on every call and offers no other
// switch; elsewhere in the lint stack it only silences a deprecation warning in
// typescript-estree. Set here, not in an npm script, so every entry point (CLI,
// editor, `npm run check`, each concurrency worker) gets the same verdicts.
// TODO(#1143): remove once the cache no longer depends on order.
process.env.NODE_ENV = "test";

const NO_DEFAULT_ADAPTER = {
  group: ["**/adapter-registry.js"],
  importNames: ["defaultAdapter", "defaultHarnessTestAdapter"],
  message:
    "Take the adapter as an argument; only a composition root (src/cli-main.ts, src/entries/**) picks the default.",
};

const KIT_BARREL = "**/entries/harness/kit.js";
const NO_BARREL_IMPORTS = {
  group: [
    "**/linting.js",
    "**/entries/index.js",
    "**/entries/eval.js",
    "**/entries/fixtures.js",
    "**/entries/hook.js",
    "**/entries/hook/testing.js",
    "**/entries/harness/claude-code.js",
    "**/entries/harness/codex.js",
    KIT_BARREL,
  ],
  message:
    "No barrel imports: import the leaf module that defines this symbol (e.g. ./core/spec.js, ./run-hook.js), not the public barrel entry point (testbud/<x>). Barrels pull their whole re-export graph and re-leak internal seams. The barrels themselves and tests are exempt; a harness adapter imports the kit and nothing else (#993).",
};
/** The barrel rule for a harness adapter: the kit is its one door, so it is not refused there. */
const NO_BARREL_IMPORTS_BUT_KIT = {
  ...NO_BARREL_IMPORTS,
  group: NO_BARREL_IMPORTS.group.filter((g) => g !== KIT_BARREL),
};

/**
 * CORE → KIT → ADAPTER (#993). A third-party adapter can import only
 * `testbud/harness/kit`, so a built-in one may import nothing else from testbud
 * either: not the domain, not app code, not another entry. `import type` is no
 * exception: a type the kit re-exports costs nothing to import from the kit
 * (it is erased), and a type it does not re-export is exactly the gap the
 * ratchet counts. Today's other imports are grandfathered in
 * eslint-suppressions.json and only shrink; each closes by adding the symbol to
 * the kit. Tests are exempt: they wire an adapter to the app under test.
 *
 * ⚠️ A VALUE import of the kit loads its whole graph (the conformance kit, the
 * host confiner), which the hook runtime's react role must not pay: that role
 * loads every adapter's `adapter.ts`, and `src/hook-runtime-graph.test.ts`
 * refuses `adapter-conformance` on it. So a module on that path keeps its value
 * imports suppressed until the kit is cheap to load.
 */
const HARNESS_ADAPTER_SOURCES = "src/adapters/*/!(*.test|*.test-support).ts";
const HARNESS_ADAPTER_FILES = "src/adapters/**";
const ADAPTER_KIT = "src/entries/harness/kit.ts";
const adapterKitPolicies = [
  {
    from: { file: { path: HARNESS_ADAPTER_SOURCES } },
    disallow: {
      to: [
        { element: { types: { anyOf: ["domain", "port"] } } },
        { file: { categories: { anyOf: ["app", "root"] } } },
      ],
    },
    message:
      "A harness adapter imports testbud only through src/entries/harness/kit.ts, the door a third-party adapter gets (#993). Import the symbol from the kit; if the kit lacks it, add it there.",
  },
  {
    from: { file: { path: HARNESS_ADAPTER_SOURCES } },
    allow: { to: { file: { path: ADAPTER_KIT } } },
  },
  {
    from: { file: { path: ADAPTER_KIT } },
    disallow: { to: { file: { path: HARNESS_ADAPTER_FILES } } },
    message:
      "The adapter kit never imports a harness adapter: adapters import the kit, so this would be a cycle (#993).",
  },
];

/** Why the hook-line readers may not import the shell parser (CLAUDE.md: never-parse-hook-lines). */
const NEVER_PARSE_HOOK_LINES =
  "Never parse a hook command line: a line is compiled only by exact identity with what `compile` would write (src/core/hook-command.ts hookLinePlan); everything else is hand-written. Shell parsing was tried in #359/#361 and removed in #362.";

/**
 * `typescript` is a 9 MB CommonJS file; a value import of it from an ES module
 * costs every CLI start ~380 ms, `--help` included (#603). Product code reads it
 * through `ts` from src/core/typescript-lazy.ts, which loads it on first use.
 * `import type` is erased at build and stays allowed. Tests are exempt.
 */
const NO_EAGER_TYPESCRIPT = {
  name: "typescript",
  allowTypeImports: true,
  message:
    "Import `ts` from src/core/typescript-lazy.ts instead: a value import of typescript loads it on every CLI start (~380 ms). `import type` is fine.",
};

/** The shell parser and the modules that wrap it — out of reach outside PARSES_SHELL. */
const NO_SHELL_PARSER = {
  paths: [
    { name: "sh-syntax", message: NEVER_PARSE_HOOK_LINES },
    { name: "sh-syntax/sync", message: NEVER_PARSE_HOOK_LINES },
  ],
  patterns: [
    {
      group: [
        "**/shell-syntax.js",
        "**/bash-effects.js",
        "**/command-files.js",
        "**/shell-vars.js",
      ],
      message: NEVER_PARSE_HOOK_LINES,
    },
  ],
};

/**
 * The modules that legitimately parse shell. None reads a hook LINE to decide
 * what the hook is; each parses a command for a reason of its own.
 */
const PARSES_SHELL = [
  // The classifier itself: the AGENT's Bash command, for effects and gates.
  "src/core/bash-effects.ts",
  // Which env vars a command reads, so the safety battery runs a hook as the harness would.
  "src/core/shell-vars.ts",
  // Which files a command hands a program, so the battery does not score a missing guard.
  "src/core/command-files.ts",
  // The disaster battery's equivalent spellings of each disaster command.
  "src/core/bash-equivalents.ts",
  // The disaster battery's harmless look-alikes: the same text carried as data.
  "src/core/bash-lookalikes.ts",
  // A subagent's tool contract: is a granted Bash read-only?
  "src/core/effects.ts",
  // The commands an instruction file's code tells the agent to run (a prose model, not a hook line).
  "src/core/documented-commands.ts",
  // Compiled hooks evaluate the agent's tool-input command, never their own line.
  "src/core/hook-program.ts",
  "src/core/hook-providers.ts",
  // The public `testbud/hook` barrel re-exports the gate vocabulary.
  "src/entries/hook.ts",
  // Claude Code's `if` condition is matched against the tool-input command.
  "src/adapters/claude-code/hook-condition.ts",
  // Attributes a command a harness EXECUTED to the script it ran (a run, not a config).
  "src/coverage-probe.ts",
  // A command Codex EXECUTED: the command out of its wrapper, and which SKILL.md it read.
  "src/adapters/codex/command-facts.ts",
  // The safety battery runs a hook, so it must know what that line needs.
  "src/verify-plugin-guards.ts",
];

/**
 * The harness names `local/no-harness-names` forbids, READ FROM THE ADAPTER
 * DIRECTORY rather than written out here.
 *
 * 🔴 THE LIST USED TO LIVE IN THE RULE, as `DEFAULT_NAMES = ["claude-code",
 * "codex", "opencode"]`, and a hand-written list of what exists is exactly the
 * defect the port redesign is removing everywhere else: a new adapter would have
 * left the rule silent for its name until somebody remembered this file. Reading
 * the directory makes registering an adapter turn the rule on for it.
 *
 * ⚠️ THE ASSUMPTION IS THAT A DIRECTORY IS NAMED AFTER ITS ADAPTER, and it is
 * checked — but by `adapter-contract.test.ts` ("every implementation's directory
 * is named after it"), which runs under vitest and not under eslint. So a
 * mis-named directory leaves the rule silent for that name until the test runs.
 * Named rather than hidden; the alternative (importing the registry into the
 * eslint config) would make linting depend on a TypeScript build.
 */
const HARNESS_NAMES = readdirSync("src/adapters", { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

// The repo's own rules; each one's header says why it is a rule. `no-harness-names`
// is the harness fence: no file may spell a harness that is not its own, by name,
// directory or environment variable, in a value, a type or an identifier.
/**
 * Every alias the add-only API gate lets grow, in any report: the list
 * `local/growth-promise` holds a "may be added in a minor release" promise to.
 */
const OPEN_UNIONS = Object.values(
  JSON.parse(
    readFileSync(new URL("./api-surface/open.json", import.meta.url), "utf8"),
  ).open,
).flat();

const local = {
  rules: {
    "experimental-name": experimentalName,
    "frame-mint": frameMint,
    "no-harness-names": noHarnessNames,
    "harness-scope": harnessScope,
    "no-rule-ids": noRuleIds,
    "rule-own-file": ruleOwnFile,
    "no-group-names": noGroupNames,
    "no-kit-names": noKitNames,
    "no-linter-names": noLinterNames,
    "no-skill-format": noSkillFormat,
    "no-hand-rolled-result": noHandRolledResult,
    "no-hand-rolled-guard": noHandRolledGuard,
    "one-git-door": oneGitDoor,
    "no-first-harness": noFirstHarness,
    "growth-promise": growthPromise,
  },
};

/**
 * What else spells each harness. A string holding its name as a word is caught
 * without an entry (`.codex/`, `CODEX_HOME`), so `literals` are the strings that
 * do not, and `aliases` are other names for it, matched as the whole string.
 */
const HARNESS_SPELLINGS = {
  "claude-code": {
    literals: ["CLAUDE_PLUGIN_ROOT", ".claude", "ANTHROPIC_"],
    aliases: ["claude"],
  },
  codex: { literals: ["OPENAI_"], aliases: [] },
  opencode: { literals: [], aliases: [] },
};

// A new adapter has to say how else it is spelled, or nothing is linted.
const UNSPELLED = HARNESS_NAMES.filter((name) => !(name in HARNESS_SPELLINGS));
if (UNSPELLED.length > 0)
  throw new Error(
    `eslint.config.mjs: add ${UNSPELLED.join(", ")} to HARNESS_SPELLINGS`,
  );

/** One half of {@link HARNESS_SPELLINGS}, for the harnesses in `names`. */
const spellings = (half, names) =>
  Object.fromEntries(
    names.map((name) => [name, HARNESS_SPELLINGS[name][half]]),
  );

/**
 * The composition roots: the only non-test places that wire a real adapter in.
 * The CLI, and each package entry in `src/entries/` — an entry is where a
 * library user's import is assembled, which is the same job. Plus the real
 * confiner (`src/host/real-confiner.io.ts`): every confined run takes its
 * confiner from it, and it denies the login files of every REGISTERED harness,
 * so it reads the adapter registry, which only a root may.
 */
const CLI_ROOT =
  "src/{cli,cli-main,eval-program,hook-entry,entries/*,entries/*/*,host/real-confiner.io}.ts";
/**
 * The roots whose only job is to wire an adapter in, so they may name one.
 * `cli-main.ts` is not here: it holds every verb's logic as well, and exempting
 * it let `init` compare harness names. Its old hits are grandfathered.
 */
const ADAPTER_WIRING =
  "src/{cli,eval-program,hook-entry,entries/*,entries/*/*,host/real-confiner.io}.ts";
/**
 * The bins: the only non-io files that may touch `process` and `console`. Narrower
 * than CLI_ROOT on purpose: `cli-main.ts` wires adapters (a root's job) but also
 * holds every verb's logic, and exempting it left its machine calls unchecked
 * (#607). Its existing ones are grandfathered in `eslint-suppressions.json`.
 */
const MACHINE_ROOT = "src/{cli,eval-program,hook-entry}.ts";
const HOST_AND_HARNESS_ADAPTERS = "src/{adapters/*,host,linters}";
const IO_FILES = "src/{adapters/*,host,linters}/*.io.ts";
/**
 * Test files, and the `*.test-support.ts` modules only tests import (a shared
 * gate or fixture that imports vitest, spawns, or reads `process.env`). Every
 * block that exempts or relaxes tests names this, so a support module is linted
 * as the test code it is.
 */
const TEST_FILES = "src/**/*.{test,test-support}.ts";

/** Zod is deprecated: the option set of its import rule. */
const NO_ZOD = {
  paths: [
    {
      name: "zod",
      message:
        'Zod is deprecated in testbud: write the schema with Effect Schema (`import * as Schema from "effect/Schema"`). See docs/contributing/rules.md#one-schema-not-two-guards.',
    },
  ],
  patterns: [
    {
      group: ["zod/*"],
      message:
        "Zod is deprecated in testbud: write the schema with Effect Schema. See docs/contributing/rules.md#one-schema-not-two-guards.",
    },
  ],
};

/**
 * `effect` is ES-module only. The CommonJS copy Jest loads inlines each
 * `effect/<subpath>` a module imports statically (`scripts/build-cjs.mjs`),
 * but keeps the bare `effect` external, so a static value import of it breaks
 * every Jest user's `require("testbud")`. Node's own check cannot see it:
 * Node requires an ES module, Jest's loader does not.
 */
const NO_EFFECT_ROOT = [
  {
    name: "effect",
    allowTypeImports: true,
    message:
      'Import the module from its subpath (`import * as Schema from "effect/Schema"`), or load `effect` by `runEffect` (src/core/effect-run.ts): a static `effect` import breaks the CommonJS bundle Jest loads.',
  },
];

/** The async child-process starters, under both module names, and why each is refused. */
const NO_ASYNC_SPAWN = ["node:child_process", "child_process"].map((name) => ({
  name,
  importNames: ["spawn", "exec", "execFile", "fork", "default"],
  message:
    "Start an async child process with `runChild` (src/host/child-run.io.ts, `WorldHost.runChild`): it kills the whole group and cuts a grandchild's pipes, so the run ends at its deadline or abort (testbud#1285). The sync forms are allowed.",
}));

/**
 * A test that probes a binary itself (`<bin> --version`, `claudeAvailable()`)
 * hand-rolls the skip testbud#984 removed: in CI a missing or broken binary
 * became a silent skip. The gates are `testOnAgent` for an
 * agent and `testWithBinary` for any other program.
 */
const BINARY_GATE_MESSAGE =
  "Gate a test of a real agent with testOnAgent(runtime), in <name>.real-agent.test.ts, and of any other program with testWithBinary(bin), both from src/testing/binaries.test-support.ts (probeBinary(bin) gives the version): where CI sets TESTBUD_REQUIRE_BINARIES, a missing or broken binary must fail the test, not skip it (testbud#984).";
const BINARY_PROBE_SELECTORS = [
  ...["callee.name", "callee.property.name"].flatMap((callee) => [
    {
      selector: `CallExpression[${callee}=/^(spawnSync|execFileSync|execSync)$/] Literal[value=/(^|\\s)--version(\\s|$)/]`,
      message: BINARY_GATE_MESSAGE,
    },
    {
      selector: `CallExpression[${callee}=/^(spawnSync|execFileSync|execSync)$/] TemplateElement[value.raw=/(^|\\s)--version(\\s|$)/]`,
      message: BINARY_GATE_MESSAGE,
    },
  ]),
  {
    selector: 'CallExpression[callee.name="claudeAvailable"]',
    message: BINARY_GATE_MESSAGE,
  },
];

/**
 * Each adapter may spell its own harness and no other; everything else outside
 * the root may spell none. Tests included: a test of generic code that names
 * Claude Code is testing Claude Code. `src/unsupported-tools.ts` is data about
 * tools with no registered adapter, and a prototype's tool is one of them.
 */
const harnessFences = [
  {
    files: ["src/**/*.ts"],
    ignores: ["src/adapters/**", "src/unsupported-tools.ts", ADAPTER_WIRING],
    plugins: { local },
    rules: {
      "local/no-harness-names": [
        "error",
        {
          names: HARNESS_NAMES,
          identifiers: true,
          literals: spellings("literals", HARNESS_NAMES),
          aliases: spellings("aliases", HARNESS_NAMES),
          // A harness suite's cells are keyed by harness name, typed against
          // the registry (src/testing/harnesses.test-support.ts).
          cellKeysOf: ["suite", "agentSuite"],
        },
      ],
    },
  },
  ...HARNESS_NAMES.map((own) => {
    const others = HARNESS_NAMES.filter((name) => name !== own);
    return {
      files: [`src/adapters/${own}/**/*.ts`],
      plugins: { local },
      rules: {
        "local/no-harness-names": [
          "error",
          {
            names: others,
            identifiers: true,
            literals: spellings("literals", others),
            aliases: spellings("aliases", others),
          },
        ],
      },
    };
  }),
];

/**
 * A test reaches a harness only through the registry-bound suite
 * (`src/testing/harnesses.test-support.ts`, testbud#991): the default adapter,
 * an index or search into `ADAPTERS`, or a concrete adapter imported outside
 * its own directory is refused, one finding per site. The adapter object names
 * are derived from the adapter directories (`<camel name>Adapter`, the export
 * each `src/adapters/<h>/adapter.ts` makes).
 */
const HARNESS_SUITE_BINDING = "src/testing/harnesses.test-support.ts";
const adapterObject = (harness) =>
  `${harness.replace(/-(\w)/g, (_, c) => c.toUpperCase())}Adapter`;
const harnessScopeOptions = (own) => ({
  defaults: ["defaultAdapter", "defaultHarnessTestAdapter"],
  registry: "ADAPTERS",
  adapters: HARNESS_NAMES.filter((name) => name !== own).map(adapterObject),
});
const harnessScopeFences = [
  {
    files: [TEST_FILES],
    ignores: ["src/adapters/**", HARNESS_SUITE_BINDING],
    plugins: { local },
    rules: { "local/harness-scope": ["error", harnessScopeOptions(null)] },
  },
  ...HARNESS_NAMES.map((own) => ({
    files: [`src/adapters/${own}/**/*.{test,test-support}.ts`],
    plugins: { local },
    rules: { "local/harness-scope": ["error", harnessScopeOptions(own)] },
  })),
];

/**
 * THE RULE LAYER (`src/rules/`): a rule is a module `src/rules/<id>.ts`
 * implementing core's `RuleSpec`; `index.ts` + `groups.ts` assemble the set,
 * which only the composition roots import and hand to core. Four fences hold
 * it, each with planted violations in `eslint-rules/fences.corpus.test.ts` and
 * `packages/eslint-config/index.test.ts`:
 *
 *   I1/I2  `local/no-rule-ids`   no file outside a rule's own module spells its
 *                                id — strings and types everywhere (tests and
 *                                roots included), identifiers in the generic
 *                                contract files below
 *   I3     `boundaries`          core/app ✗→ rule, rule → core only, only the
 *                                root → the ruleset (`layers()`'s rules slot)
 *   I4     `local/no-group-names` generic code never names a rule group
 *   I11    `local/rule-own-file`  a rule is defined in its own module only, and
 *                                the set lists imported names
 *
 * Today's sites are grandfathered in eslint-suppressions.json; zero is #390.
 */
/** The rule port: what a rule declares, and the scan as a rule sees it. */
const RULE_PORT_FILES = ["src/core/rule.ts", "src/core/scan-input.ts"];
/**
 * The core modules whose types the rule port may carry: MODELS, facts about the
 * loaded harness that any rule may judge. A detector's finding type is not one
 * (see the rule-port block below).
 */
const RULE_PORT_MODELS = [
  // The port's own vocabulary: what a finding is, what one costs and weighs, a
  // list that is never empty.
  "finding",
  "price",
  "weight-by-kind",
  "harness-evidence",
  "scan-input",
  "repo-facts",
  // Facts of the loaded harness: where a matcher is written, what a harness
  // makes of a name, and why it leaves a skill out.
  "matcher-location",
  "vocabulary",
  "skill-load",
  "allowed-tools",
  "held",
  "surface-discovery",
  "documented-commands",
  "hook-status",
  "project-facts",
];
/** Verdict types the port carried before the fence; testbud#390 removes them. */
const RULE_PORT_GRANDFATHERED = [
  "skill-resources",
  "instruction-imports",
  "instruction-references",
];

const RULES_DIR = "src/rules";
const RULE_SET_FILES = `${RULES_DIR}/{index,groups,prices}.ts`;

/** The ids the string half forbids: every id but the two English words. */
const RULE_STRING_IDS = RULE_IDS.filter(
  (id) => !RULE_IDS_NOT_IN_STRINGS.includes(id),
);

/** `no-rule-ids` options with `own` allowed, the identifier half on or off. */
const ruleIdOptions = (own, identifiers) => ({
  names: RULE_STRING_IDS.filter((id) => id !== own),
  identifiers: identifiers
    ? RULE_IDS_IN_IDENTIFIERS.filter((id) => id !== own)
    : false,
  // The table of proofs: its keys are typed from the rules' own tables.
  cellKeysOf: ["eachChargedKind"],
});

/**
 * The generic CONTRACT files, where an identifier named after a rule
 * (`skillResourceIssues` as a report field, `isHandWrittenHook`) is a field or
 * function of the contract that knows one implementation. Elsewhere the
 * identifier half stays off: a detector in core is legitimately named after
 * what it detects.
 */
const RULE_CONTRACT_FILES = [
  "src/scan*.ts",
  "src/score-core.ts",
  "src/audit-score.ts",
  "src/audit-verdict.ts",
  "src/audit-report.ts",
  "src/setup-plan.ts",
  "src/overrides.ts",
  "src/core/rule.ts",
  CLI_ROOT,
];

const ruleIdFences = [
  {
    files: ["src/**/*.ts"],
    ignores: [`${RULES_DIR}/**`],
    plugins: { local },
    rules: { "local/no-rule-ids": ["error", ruleIdOptions(null, false)] },
  },
  {
    files: RULE_CONTRACT_FILES,
    ignores: [TEST_FILES],
    plugins: { local },
    rules: { "local/no-rule-ids": ["error", ruleIdOptions(null, true)] },
  },
  // Inside the rule layer: the set (`index.ts`) still holds the unmigrated
  // rules as rows and may spell every id; every other file spells none but its
  // own (`<id>.ts` and its colocated `<id>.test.ts`).
  {
    files: [`${RULES_DIR}/**/*.ts`],
    ignores: [`${RULES_DIR}/index.ts`],
    plugins: { local },
    rules: { "local/no-rule-ids": ["error", ruleIdOptions(null, true)] },
  },
  ...RULE_IDS.map((own) => ({
    files: [`${RULES_DIR}/${own}.ts`, `${RULES_DIR}/${own}.test.ts`],
    plugins: { local },
    rules: { "local/no-rule-ids": ["error", ruleIdOptions(own, true)] },
  })),
];

/** Where a rule is defined; each block gives its files their `role`. */
const ruleHomeFences = [
  { role: "elsewhere", files: ["src/**/*.ts"] },
  { role: "module", files: [`${RULES_DIR}/*.ts`] },
  { role: "set", files: [`${RULES_DIR}/index.ts`] },
  { role: "elsewhere", files: [`${RULES_DIR}/{groups,prices}.ts`] },
].map(({ role, files }) => ({
  files,
  // Core declares `defineRule`; tests define fixture rules.
  ignores: [TEST_FILES, "src/core/rule.ts"],
  plugins: { local },
  rules: { "local/rule-own-file": ["error", { role }] },
}));

/** No generic file names a rule group; the rule layer and tests may. */
/**
 * Rule-proof's generic files spell no linter kit; the kits directory is the
 * list, so a new kit is fenced the day its module lands.
 */
const KIT_NAMES = readdirSync("src/core/rule-proof/kits")
  .filter(
    (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "index.ts",
  )
  .map((f) => f.slice(0, -".ts".length))
  .sort();

/**
 * What a skill file is (its name, its format) is the adapter's knowledge
 * (testbud#999): generic code outside `src/adapters/` may not spell it. Old
 * sites are grandfathered in eslint-suppressions.json and only shrink.
 * `src/unsupported-tools.ts` is data about tools that have no adapter yet; the
 * adapter that replaces a row takes the name with it.
 */
const skillFormatFence = {
  files: ["src/**/*.ts"],
  ignores: ["src/adapters/**", "src/unsupported-tools.ts", TEST_FILES],
  plugins: { local },
  rules: {
    "local/no-skill-format": ["error", { names: ["SKILL.md"] }],
  },
};

/** The one module that starts git, for `local/one-git-door` and the fence below. */
const GIT_DOOR = "src/host/git.io.ts";

/**
 * A repository's own config can name programs git starts, and the door sets
 * them aside (#681). Tests start git in repositories they made.
 */
const gitDoorFence = {
  files: ["src/**/*.ts"],
  ignores: [TEST_FILES, GIT_DOOR],
  plugins: { local },
  rules: { "local/one-git-door": "error" },
};

const READLINE_BAN = {
  name: ["node:readline", "node:readline/promises"].flatMap((m) => [
    m,
    m.replace("node:", ""),
  ]),
  message:
    "Ask through a `Decision` (src/core/decision.ts): `attended` is handed `ask`, and `unattended` says what happens with nobody there.",
};

/** The files that know who is at the keyboard. */
const AUDIENCE_BAN = {
  name: ["src/core/audience.ts", "src/host/keyboard.io.ts"].map((file) =>
    fileURLToPath(new URL(file, import.meta.url)),
  ),
  message:
    "Return a `Decision` (src/core/decision.ts) instead of looking at who is there: only src/cli-main.ts settles it.",
};

/** The one file outside core that opens a compile result: core has no disk. */
const COMPILED_FILE_WRITER = "src/host/compiled-file.io.ts";
const SEALED_TEXT_BAN = {
  name: [fileURLToPath(new URL("src/core/sealed-text.ts", import.meta.url))],
  message:
    "A compile result is written by src/host/compiled-file.io.ts alone, which keeps the text a person had there (#1763). Ask about it through src/core/compiled-text.ts.",
};

/**
 * One module asks the person at the keyboard, and only the composition root
 * knows whether there is one (#1712): a deciding function returns a `Decision`.
 * `n/no-restricted-import`, because ESLint's own import ban does not see
 * `import("node:readline")`, which is how the CLI used to load it. One block
 * per set of bans, because flat config replaces a rule's options instead of merging them.
 */
const KNOWS_THE_AUDIENCE = ["src/cli-main.ts", "src/host/**"];
const promptDoorFence = [
  {
    files: ["src/**/*.ts"],
    ignores: [TEST_FILES, "src/core/**", ...KNOWS_THE_AUDIENCE],
    plugins: { n: nodePlugin },
    rules: {
      "n/no-restricted-import": [
        "error",
        [READLINE_BAN, AUDIENCE_BAN, SEALED_TEXT_BAN],
      ],
    },
  },
  {
    files: ["src/core/**/*.ts"],
    ignores: [TEST_FILES, "src/core/audience.ts"],
    plugins: { n: nodePlugin },
    rules: {
      "n/no-restricted-import": ["error", [READLINE_BAN, AUDIENCE_BAN]],
    },
  },
  {
    files: KNOWS_THE_AUDIENCE,
    ignores: [TEST_FILES, "src/host/keyboard.io.ts", COMPILED_FILE_WRITER],
    plugins: { n: nodePlugin },
    rules: {
      "n/no-restricted-import": ["error", [READLINE_BAN, SEALED_TEXT_BAN]],
    },
  },
  {
    files: [COMPILED_FILE_WRITER],
    plugins: { n: nodePlugin },
    rules: { "n/no-restricted-import": ["error", [READLINE_BAN]] },
  },
];

const KEYBOARD_TO_A_CHILD =
  'This hands the keyboard to the program it starts, which may then ask with nobody there (#1712): use `stdinFor(audience)` (src/host/keyboard.io.ts), or "ignore" for stdin.';

/** `stdio` that gives a started program this process's stdin. */
const STDIO = 'Property:matches([key.name="stdio"], [key.value="stdio"])';
const INHERITED_STDIN = [
  `${STDIO} > Literal[value="inherit"]`,
  `${STDIO} > :not(ArrayExpression) Literal[value="inherit"]`,
  `${STDIO} > ArrayExpression > Literal:first-child:matches([value="inherit"], [value=0])`,
  `${STDIO} > ArrayExpression > :first-child Literal[value="inherit"]`,
  `${STDIO} > ArrayExpression > MemberExpression:first-child[property.name="stdin"]`,
].map((selector) => ({ selector, message: KEYBOARD_TO_A_CHILD }));

/**
 * A program started by bare name runs whatever `PATH` finds first, so shipped
 * code that starts one says where it looks. Old sites are grandfathered in
 * eslint-suppressions.json and only shrink. Tests start `git` and `node` in
 * fixtures of their own. The git door is left out: it runs the user's git, and
 * `PATH` is how they say which one that is (`audit` narrows it first, in
 * `src/host/tool-path.io.ts`).
 */
const toolLookupFence = {
  files: ["src/**/*.ts"],
  ignores: [TEST_FILES, GIT_DOOR],
  rules: { "sonarjs/no-os-command-from-path": "error" },
};

const kitNameFence = {
  files: ["src/core/rule-proof/*.ts"],
  ignores: [TEST_FILES],
  plugins: { local },
  rules: {
    "local/no-kit-names": ["error", { names: KIT_NAMES, identifiers: true }],
  },
};

/** `spec.ts` publishes the list (`BUILTIN_LINTERS`); rule-proof has its own fence, above. */
const linterNameFence = {
  files: ["src/core/**/*.ts"],
  ignores: ["src/core/spec.ts", "src/core/rule-proof/**", TEST_FILES],
  plugins: { local },
  rules: {
    "local/no-linter-names": [
      "error",
      { names: LINTER_NAMES, identifiers: true },
    ],
  },
};

const groupNameFence = {
  files: ["src/**/*.ts"],
  ignores: [`${RULES_DIR}/**`, TEST_FILES],
  plugins: { local },
  rules: {
    "local/no-group-names": [
      "error",
      { names: GROUP_NAMES, setNames: GROUP_SET_NAMES },
    ],
  },
};

/**
 * One Result type: a new hand-rolled success/failure union in `src/` is refused
 * and points to `effect/Result` (#738). Today's are grandfathered in
 * eslint-suppressions.json.
 */
const resultFence = {
  files: ["src/**/*.ts"],
  plugins: { local },
  rules: { "local/no-hand-rolled-result": "error" },
};

/**
 * One schema, not two guards: a new hand-written guard for a domain type over
 * an unchecked value, or a `Reflect.get` read off one, is refused and points
 * to Effect Schema (docs/contributing/rules.md#one-schema-not-two-guards).
 * Today's are grandfathered in eslint-suppressions.json and only shrink.
 * Tests are exempt: a test helper is not a boundary. A module on the compiled
 * hook's path must not load Effect, so a guard there disables its line with
 * that reason; no file list is kept here, because nothing derives the hook
 * path's files and a hand-kept one could exempt a file that is not on it.
 */
const guardFence = {
  files: ["src/**/*.ts"],
  ignores: [TEST_FILES],
  plugins: { local },
  rules: { "local/no-hand-rolled-guard": "error" },
};

/**
 * A repository can have files of several harnesses, so nothing takes one off a
 * selection's list by its place (#1438): a command goes over the list, or asks
 * `singleHarness`, the one function that may look at the first item and only to
 * refuse when there are more.
 */
const FIRST_HARNESS_OPTIONS = {
  elements: ["SelectedHarness", "DeclaredHarness"],
  property: "harnesses",
};
const firstHarnessFences = [
  {
    files: ["src/**/*.ts"],
    ignores: [TEST_FILES],
    plugins: { local },
    rules: { "local/no-first-harness": ["error", FIRST_HARNESS_OPTIONS] },
  },
  {
    files: ["src/single-harness.ts"],
    plugins: { local },
    rules: {
      "local/no-first-harness": [
        "error",
        { ...FIRST_HARNESS_OPTIONS, door: "singleHarness" },
      ],
    },
  },
];

/**
 * I8: the report VIEW (`packages/report-view`, rendered from the AuditReport
 * JSON) is generic too — it renders whatever ungraded groups the data carries,
 * under the label the data carries, so it may name no rule and no group. Only
 * the two name fences run there (it is not part of `src/`'s typed lint); the
 * parser is set so a `.tsx` file parses.
 */
const reportViewFences = {
  files: ["packages/report-view/src/**/*.{ts,tsx}"],
  languageOptions: {
    parser: tsparser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
  plugins: { local },
  rules: {
    // The view is linted for the fences only; eslint:recommended's scope rules
    // do not understand TypeScript types and are not this block's job.
    "no-undef": "off",
    "no-unused-vars": "off",
    "local/no-rule-ids": ["error", ruleIdOptions(null, false)],
    "local/no-group-names": [
      "error",
      { names: GROUP_NAMES, setNames: GROUP_SET_NAMES },
    ],
  },
};

/**
 * The same invariant over `src/cli-main.ts`, narrowed from "may not SPELL a
 * harness" to "may not DECIDE by one" — because in the composition root the
 * first is false (its `init` path installs testbud's plugin into a named
 * harness and prints that harness's name to a human) and the second is the
 * thing #263 removed.
 *
 * 🔴 THE NAMES ARE IN THE PATTERN, and that is what makes this usable at
 * `error`. The redesign measured a name-FREE version of this selector
 * (`.name === <any Literal>`) and rejected it: of its findings, two were
 * `harness === ""` — false positives at error level. A literal that must BE a
 * harness name cannot match `""`. It also drops the
 * `MemberExpression[property.name="name"]` receiver, closing the other hole the
 * redesign named (§8.4): a comparison made through a differently-named variable.
 *
 * Measured over all of `src/**` non-test on the finished tree: TWO findings,
 * both in `cli-main.ts`, each disabled at its line with its reason.
 */
const HARNESS_DECISION_SELECTOR = {
  selector: `BinaryExpression[operator=/^[!=]==$/] > Literal[value=/^(${HARNESS_NAMES.join("|")})$/]`,
  message:
    "Do not DECIDE by harness name in the CLI. Read the fact off the adapter — " +
    "a port method, a capability field, or a tagged union on one of its " +
    "drivers. If this really is the composition root's own UI (init " +
    "onboarding) or a measurement status with no port behind it yet, disable " +
    "this line and say which, in a comment.",
};

/** The discovery-boundary selectors (see the block that uses them, below). */
const DISCOVERY_SELECTORS = [
  {
    selector:
      'CallExpression[callee.name="globSync"]:not(:has(Property[key.name="ignore"]))',
    message:
      "globSync without an `ignore` walks the user's repo with no exclusion at all. " +
      "Pass the ExcludeSet from src/exclude.ts (`ignore: excludes.globIgnore`, correct " +
      "from any cwd; `withIgnored(floor, excludes.globIgnore)` from src/core/glob-ignore.ts " +
      "when the walk also has its own floor).",
  },
  {
    selector:
      'CallExpression[callee.name="globSync"] Property[key.name="ignore"] > ArrayExpression > Literal',
    message:
      "A hard-coded ignore list is the #192 bug shape — it silently drops " +
      ".testbudrc.json#exclude. Build the list from the ExcludeSet (src/exclude.ts).",
  },
];

/** Files that are separate processes with an exit protocol of their own. */
const OWN_EXIT_PROTOCOL = [
  "src/{cli,hook-entry,hook-runtime,eval-program,harness-assert}.ts",
  "src/entries/eval.ts",
  "src/host/egress-proxy-server.io.ts",
  "src/host/egress-proxy-plan.io.ts",
  "src/host/runner-script.io.ts",
];

const ONE_EXIT_DOOR = ["exit", "exitCode"].map((property) => ({
  object: "process",
  property,
  message:
    "End a CLI run with stopRun(reason) or failRun(reason) (src/core/exit-code.ts).",
}));

const ONE_LOSS_DOOR = [
  {
    property: "runError",
    message:
      "Ask classifyRun(out, driver) (src/core/run-loss.ts): a driver's runError only adds reasons, and a timeout kill or a non-zero exit is lost whatever it says.",
  },
  {
    property: "experimental_runLoss",
    message:
      "Ask classifyRun(out, driver) (src/core/run-loss.ts): it asks the driver's verdict only of a run that started, and reads a throw or a malformed answer as a lost run.",
  },
];

export default [
  {
    // `src/*.md.spec.ts` (nested instruction-file specs) are excluded from
    // tsconfig to avoid a dist-path collision with the root spec, so the
    // type-aware project service can't resolve them — eslint-ignore to match
    // (they're tsx-loaded build inputs, like the root CLAUDE.md.spec.ts, not
    // part of the typed source).
    ignores: ["dist/", "node_modules/", "test/dogfood/", "src/*.md.spec.ts"],
  },
  eslint.configs.recommended,
  // SonarJS's recommended set, before our own blocks so their settings win
  // (cognitive-complexity 5 from packages/eslint-config, not Sonar's 15). Only
  // its rules: the next block registers the plugin, and ESLint refuses a second
  // registration of the same name.
  //
  // Cost, measured 2026-12-10 (eslint-plugin-sonarjs 4.0.2, ESLint 10.1.0,
  // `TIMING=40 eslint --stats` over src/ + packages/report-view/src, 1,029
  // files, Linux, alongside a vitest run so absolute times are inflated):
  // 250 s total, 184 s in rules, 24 s parsing. By plugin: sonarjs 119.5 s
  // (48%), @typescript-eslint 34.9 s, core 8.4 s, local/* 8.2 s, functional
  // 6.3 s, boundaries 5.2 s. Slowest sonarjs rules: deprecation 20.7 s,
  // no-redundant-assignments 16.0 s, aws-restricted-ip-admin-access 14.5 s,
  // no-dead-store 13.2 s, no-commented-code 6.7 s, assertions-in-tests 6.1 s.
  // The first type-aware rule on a file pays for the type program, so part of
  // a typed rule's time may be that one-time cost. TODO(#438): tune this set.
  // Off for cost (#1133): deprecation repeats @typescript-eslint/no-deprecated,
  // and this repo has no AWS infrastructure code and no SQL for aws-*/sql-queries.
  {
    files: ["src/**/*.ts"],
    rules: {
      ...sonarjs.configs.recommended.rules,
      "sonarjs/deprecation": "off",
      "sonarjs/sql-queries": "off",
      // New in eslint-plugin-sonarjs 4.2: off so the upgrade changes no verdict.
      // TODO(#1134): adopt or reject each one.
      "sonarjs/prefer-specific-assertions": "off",
      "sonarjs/no-trivial-assertions": "off",
      "sonarjs/parameterized-tests": "off",
      "sonarjs/explicit-test-skip": "off",
      "sonarjs/no-floating-point-equality": "off",
      ...Object.fromEntries(
        Object.keys(sonarjs.configs.recommended.rules)
          .filter((rule) => rule.startsWith("sonarjs/aws-"))
          .map((rule) => [rule, "off"]),
      ),
      // Security hotspots, not defects: they flag every process spawn and every
      // temp directory. Running the user's linters and harness binaries in
      // scratch directories is this tool's job. The third one, a command looked
      // up on PATH, is on for shipped code (`toolLookupFence`).
      "sonarjs/os-command": "off",
      "sonarjs/no-os-command-from-path": "off",
      "sonarjs/publicly-writable-directories": "off",
      // A known gap is a TODO that names its issue, `TODO(#123)`; todo-tag
      // refuses every TODO, so a gap went unmarked or got another spelling.
      "sonarjs/todo-tag": "off",
    },
  },
  {
    files: ["src/**/*.ts"],
    plugins: { "todo-plz": todoPlz },
    rules: { "todo-plz/ticket-ref": ["error", { pattern: "#[0-9]+" }] },
  },
  {
    files: ["src/**/*.ts"],
    languageOptions: {
      parser: tsparser,
      globals: {
        ...globals.node,
      },
      parserOptions: {
        // One full program per process, not projectService's per-file one:
        // 234.7 -> 193.1 s on one process, same findings (#1133).
        project: ["./tsconfig.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
      sonarjs,
      local,
    },
    rules: {
      "local/experimental-name": "error",
      "local/growth-promise": ["error", { open: OPEN_UNIONS }],
      ...tseslint.configs["strict-type-checked"]?.rules,
      // TypeScript handles these better than ESLint
      "no-undef": "off",
      "no-unused-vars": "off",
      // Allow unused vars prefixed with _
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // We use createRequire legitimately for linter detection
      "@typescript-eslint/no-require-imports": "off",
      // Relax some strict rules that are too noisy for this codebase
      "@typescript-eslint/restrict-template-expressions": "off",
      "@typescript-eslint/no-unnecessary-condition": "off",
      // Ban non-null assertions — use proper narrowing instead
      "@typescript-eslint/no-non-null-assertion": "error",

      // Reassigning a parameter, or one of its properties, is invisible at the call
      // site. The functional rules cover the rest of mutation.
      "no-param-reassign": [
        "error",
        { props: true, ignorePropertyModificationsFor: ["acc"] },
      ],

      // --- SonarJS ---
      // "~unconstructible" is the key of the member that seals an output type
      // (src/core/future.ts): one per sealed interface, and a member key cannot
      // be a constant the API report still reads as that key.
      "sonarjs/no-duplicate-string": [
        "error",
        {
          threshold: 4,
          ignoreStrings: "application/json,~unconstructible",
        },
      ],
      "sonarjs/no-identical-functions": "error",
      "sonarjs/no-duplicated-branches": "error",
      "sonarjs/no-identical-conditions": "error",
      "sonarjs/no-identical-expressions": "error",
      "sonarjs/no-nested-conditional": "error",
      "sonarjs/nested-control-flow": ["error", { maximumNestingLevel: 3 }],
    },
  },
  // TODO(#1282): refuse a plain `throw new Error(...)` in eval code (the
  // public-api-wraps-cleanly rule), grandfathering today's throws.
  // A path-frame brand is minted in src/core/frame.ts and nowhere else (#281).
  // `RepoPath` makes a bundle-relative or absolute path fail to compile where a
  // repo-relative one is wanted; an `as RepoPath` would make it compile again with
  // the wrong frame inside. A rule id of its own rather than one more
  // `no-restricted-syntax` selector: flat config REPLACES that rule's options per
  // file group, so a selector added here would silently drop the others.
  // Measured 2026-09-23: zero findings on the tree as it stands.
  {
    files: ["src/**/*.ts"],
    ignores: ["src/core/frame.ts"],
    plugins: { local },
    rules: {
      "local/frame-mint": ["error", { types: ["RepoPath", "BundlePath"] }],
    },
  },
  // Same guard for the `FilteredScan` brand: minted by `applyRules` in
  // src/core/apply-rules.ts only, so a renderer handed a raw scan cannot be
  // made to compile by an `as FilteredScan`. A block of its own because each
  // block's options replace, not merge, and its mint file is a different one.
  {
    files: ["src/**/*.ts"],
    ignores: ["src/core/apply-rules.ts", "src/core/frame.ts"],
    plugins: { local },
    rules: {
      "local/frame-mint": [
        "error",
        { types: ["RepoPath", "BundlePath", "FilteredScan"] },
      ],
    },
  },
  // The `UnconfinedConsent` brand: minted by `callerConsent` in
  // src/core/script-options.ts only, from the caller's own `sandbox: { off }`,
  // so no library path can fabricate consent to run hook code unconfined.
  // A block of its own because each block's options replace, not merge.
  {
    files: ["src/**/*.ts"],
    ignores: [
      "src/core/script-options.ts",
      "src/core/apply-rules.ts",
      "src/core/frame.ts",
    ],
    plugins: { local },
    rules: {
      "local/frame-mint": [
        "error",
        {
          types: [
            "RepoPath",
            "BundlePath",
            "FilteredScan",
            "UnconfinedConsent",
          ],
        },
      ],
    },
  },
  // One collection library and no `as unknown as`, everywhere including tests. The
  // blocks below that set the same two rules for their own files restate these,
  // because flat config replaces a rule's options instead of merging them.
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: ONE_COLLECTION_LIBRARY }],
      "no-restricted-syntax": ["error", AS_UNKNOWN_AS, ...INHERITED_STDIN],
    },
  },
  // Zod is deprecated: a runtime schema is Effect Schema (rule
  // one-schema-not-two-guards). The typescript-eslint copy of the rule is used
  // so its options stay apart from the core no-restricted-imports blocks, which
  // replace each other's options. Files that used Zod before are grandfathered.
  {
    files: ["src/**/*.ts"],
    ignores: ZOD_GRANDFATHERED,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { ...NO_ZOD, paths: [...NO_ZOD.paths, ...NO_EFFECT_ROOT] },
      ],
    },
  },
  // A test is never in the CommonJS bundle, so it may import `effect` itself.
  {
    files: [TEST_FILES],
    ignores: ZOD_GRANDFATHERED,
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", NO_ZOD],
    },
  },
  // An async child process outside src/host/ is started through `runChild`
  // (src/host/child-run.io.ts), never `spawn`/`exec`/`execFile`/`fork`: only
  // it kills the child's whole group and cuts the pipes a grandchild holds, so
  // a run ends at its deadline or its abort (testbud#1190, testbud#1285). The
  // sync forms stay allowed: Node closes their pipes on the kill. Tests are
  // exempt; files that spawned before are grandfathered. Two blocks restate the
  // Zod rule above, because flat config replaces a rule's options.
  {
    files: ["src/**/*.ts"],
    ignores: [
      TEST_FILES,
      "src/host/**",
      ...ASYNC_SPAWN_GRANDFATHERED,
      ...ZOD_GRANDFATHERED,
    ],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [...NO_ZOD.paths, ...NO_EFFECT_ROOT, ...NO_ASYNC_SPAWN],
          patterns: NO_ZOD.patterns,
        },
      ],
    },
  },
  {
    files: ZOD_GRANDFATHERED,
    ignores: [TEST_FILES, "src/host/**", ...ASYNC_SPAWN_GRANDFATHERED],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { paths: [...NO_EFFECT_ROOT, ...NO_ASYNC_SPAWN] },
      ],
    },
  },
  // No barrel imports: internal modules must import the LEAF that defines a
  // symbol, never the package's own public barrel entry points (the
  // `testbud/<x>` surfaces — everything under src/entries/). Importing a barrel pulls its whole
  // re-export graph (slow in the test runner / any non-treeshaking consumer,
  // and a circular-import risk), and re-leaks the internal seams the curated
  // barrels deliberately drop. The canonical eslint-plugin-barrel-files is
  // unusable here — its `avoid-importing-barrel-files` calls the
  // ESLint-9-removed `context.getFilename()` and crashes on ESLint 10 — so we
  // express the same intent with the built-in rule (prefer-existing-solutions:
  // a working core rule over a broken dependency). The barrels themselves are
  // exempt below, and tests may exercise the public surface. (They used to be
  // exempt because they composed each other up the e2e→integration→unit tier
  // ladder; that ladder is gone — the two cost-split barrels are siblings and
  // neither imports the other.)
  //
  // `**/entries/<path>.js` matches the relative specifier at every depth
  // (`./entries/x.js`, `../entries/x.js`). Every entry module lives in
  // src/entries/ and mirrors its export path, so each barrel has a unique path
  // and the list below names them one by one (src/entries/CLAUDE.md).
  {
    files: ["src/**/*.ts"],
    ignores: [TEST_FILES, "src/entries/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...ONE_COLLECTION_LIBRARY, NO_EAGER_TYPESCRIPT],
          patterns: [NO_BARREL_IMPORTS],
        },
      ],
    },
  },
  // NEVER PARSE A HAND-WRITTEN HOOK COMMAND LINE (#361, #362). A hook line is
  // read by IDENTITY with what `compile` writes (the hook inventory,
  // src/scan-core.ts); everything else is hand-written. Two branches taught a
  // reader shell shapes and each shape exposed the next; then coverage grew a
  // regex over the raw manifest in a file the old five-file list did not name
  // (#283, #443). So the shell parser is out of reach for ALL of src/, and the
  // modules that legitimately parse shell are named below with their reason.
  // `require("sh-syntax/sync")` is not an import: the one module that loads it,
  // core/shell-syntax.ts, is itself a listed pattern, so nothing outside the
  // list can reach it.
  // Restates the option sets above: flat config replaces a rule's options.
  {
    files: ["src/**/*.ts"],
    ignores: [TEST_FILES, "src/entries/**/*.ts", ...PARSES_SHELL],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...ONE_COLLECTION_LIBRARY,
            NO_EAGER_TYPESCRIPT,
            ...NO_SHELL_PARSER.paths,
          ],
          patterns: [
            NO_BARREL_IMPORTS,
            ...NO_SHELL_PARSER.patterns,
            NO_DEFAULT_ADAPTER,
          ],
        },
      ],
    },
  },
  // A harness adapter's one door is the kit (#993, `adapterKitPolicies`): the
  // two blocks above, with the kit taken off the barrel list. Restated: flat
  // config replaces a rule's options.
  {
    files: ["src/adapters/**/*.ts"],
    ignores: [TEST_FILES, ...PARSES_SHELL],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...ONE_COLLECTION_LIBRARY,
            NO_EAGER_TYPESCRIPT,
            ...NO_SHELL_PARSER.paths,
          ],
          patterns: [
            NO_BARREL_IMPORTS_BUT_KIT,
            ...NO_SHELL_PARSER.patterns,
            NO_DEFAULT_ADAPTER,
          ],
        },
      ],
    },
  },
  {
    files: PARSES_SHELL.filter((f) => f.startsWith("src/adapters/")),
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...ONE_COLLECTION_LIBRARY, NO_EAGER_TYPESCRIPT],
          patterns: [NO_BARREL_IMPORTS_BUT_KIT],
        },
      ],
    },
  },
  // The composition roots pick the default adapter: everything above but that.
  {
    files: ["src/cli.ts", "src/cli-main.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...ONE_COLLECTION_LIBRARY,
            NO_EAGER_TYPESCRIPT,
            ...NO_SHELL_PARSER.paths,
          ],
          patterns: [NO_BARREL_IMPORTS, ...NO_SHELL_PARSER.patterns],
        },
      ],
    },
  },
  // The public barrels: exempt from the barrel rule, not from this one.
  // `entries/hook.ts` is in PARSES_SHELL, so the glob skips it.
  {
    files: ["src/entries/**/*.ts"],
    ignores: ["src/entries/hook.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...ONE_COLLECTION_LIBRARY,
            NO_EAGER_TYPESCRIPT,
            ...NO_SHELL_PARSER.paths,
          ],
          patterns: NO_SHELL_PARSER.patterns,
        },
      ],
    },
  },
  // THE RULE PORT CARRIES FACTS, NOT VERDICTS. `ScanInput` in src/core/rule.ts
  // is what a rule module reads off a scan. A field holding one rule's verdict
  // (a list of one check's typos) makes the port know an implementation, and the next
  // rule of the kind edits core again. So the port may import a type only from
  // a MODEL module (a fact about the loaded harness, judged by whatever rule
  // needs it); a detector's finding type is refused. The three grandfathered
  // verdict imports are named below and leave with testbud#390. Restates the
  // option sets above: flat config replaces a rule's options.
  {
    files: RULE_PORT_FILES,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...ONE_COLLECTION_LIBRARY,
            NO_EAGER_TYPESCRIPT,
            ...NO_SHELL_PARSER.paths,
          ],
          patterns: [
            NO_BARREL_IMPORTS,
            ...NO_SHELL_PARSER.patterns,
            NO_DEFAULT_ADAPTER,
            {
              group: [
                "./*",
                ...RULE_PORT_MODELS.map((m) => `!./${m}.js`),
                ...RULE_PORT_GRANDFATHERED.map((m) => `!./${m}.js`),
              ],
              message:
                "The rule port (ScanInput) carries facts about the loaded harness, never one rule's verdict. Carry the model this rule judges and call the detector from the rule module; a new model module joins RULE_PORT_MODELS in eslint.config.mjs.",
            },
          ],
        },
      ],
    },
  },
  // Discovery boundary (#192): every walk that polices the USER'S repo must
  // consume the parsed `.testbudrc.json#exclude` (src/exclude.ts), never a
  // private ignore list. `findSpecs` hard-coded its own for a year while the
  // config's `exclude` never reached it, and the two walks that DID honour it
  // used two dialects that disagreed on a bare directory name. Three shapes are
  // refused in the files that hold these walks:
  //   S1  `globSync(p, {...})` with no `ignore` at all;
  //   S2  an `ignore` array holding a string LITERAL (`[...X, "dist/**"]` — the
  //       original bug shape; `[...ignore]`, a spread of an injected list, is fine);
  //   S3  (cli-main.ts only) a raw `readdirSync` — the walks that legitimately keep
  //       one (init's shallow sweep, lint-config collection, eject's safety
  //       check, the nested-bundle walk that already consumes the ExcludeSet)
  //       carry an eslint-disable with the exception row from exclude.ts.
  {
    files: [
      "src/core/doc-refs.ts",
      "src/core/orphans.ts",
      "src/core/coverage.ts",
      "src/test-coverage.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        AS_UNKNOWN_AS,
        ...INHERITED_STDIN,
        ...DISCOVERY_SELECTORS,
      ],
    },
  },
  {
    files: ["src/cli-main.ts", "src/adapters/claude-code/run-scripts.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        AS_UNKNOWN_AS,
        ...INHERITED_STDIN,
        ...DISCOVERY_SELECTORS,
      ],
    },
  },
  {
    files: ["src/cli-main.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        AS_UNKNOWN_AS,
        ...INHERITED_STDIN,
        ...DISCOVERY_SELECTORS,
        // #263: the CLI reads harness facts off the adapter, never off its name.
        HARNESS_DECISION_SELECTOR,
        {
          selector: 'CallExpression[callee.name="readdirSync"]',
          message:
            "A raw readdirSync walk in cli-main.ts bypasses the ExcludeSet (src/exclude.ts). " +
            "Route discovery through it, or — if this walk is one of the named exceptions " +
            "in exclude.ts's header — add an eslint-disable naming that exception.",
        },
      ],
    },
  },
  // I5: an ungraded group's findings never reach a scorer. The type holds it
  // (a scorer takes `GradedView`, which has no `ungraded`); this is the belt,
  // over the files that score: none of them may read `.ungraded` at all.
  {
    files: [
      "src/audit-score.ts",
      "src/audit-verdict.ts",
      "src/optimize.ts",
      "src/score-core.ts",
      "src/score-report.ts",
      "src/leaderboard.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        AS_UNKNOWN_AS,
        ...INHERITED_STDIN,
        {
          selector: 'MemberExpression[property.name="ungraded"]',
          message:
            "Only a renderer reads `ungraded`; a scorer takes `GradedView` (src/core/apply-rules.ts), so an ungraded group's findings can never move a grade.",
        },
      ],
    },
  },
  // I10: the points come from what rules reported. `score-core.ts` is all the
  // arithmetic of the grade, and it may import only the results a rule produced
  // and the price of each, so a number the scan carries has no way in. By type a
  // scorer takes `Scored`; this keeps the scan's type out of its reach.
  {
    files: ["src/score-core.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...ONE_COLLECTION_LIBRARY,
            NO_EAGER_TYPESCRIPT,
            ...NO_SHELL_PARSER.paths,
          ],
          patterns: [
            NO_BARREL_IMPORTS,
            ...NO_SHELL_PARSER.patterns,
            NO_DEFAULT_ADAPTER,
            {
              regex: "^\\.{1,2}/(?!core/(?:apply-rules|price|finding)\\.js$)",
              message:
                "The grade reads rule results and their prices, never the scan. Report the problem from a rule in src/rules/, with a file and a price from src/rules/prices.ts.",
            },
          ],
        },
      ],
    },
  },
  // The strict rules shared with paperlint (packages/eslint-config). Old code is
  // grandfathered in eslint-suppressions.json (ESLint's own bulk suppressions),
  // which may only shrink: ESLint fails on a suppression nothing needs any more.
  strictTypeScript(["src/**/*.ts"]),
  // The other way around a limit: an inline `eslint-disable` for it. Disabling a
  // size or SonarJS rule in a comment is refused, so the only exception left is a
  // suppression, which may only shrink (scripts/check-suppressions-shrink.mjs).
  // A bare `eslint-disable` (every rule at once) is refused for the same reason.
  {
    files: ["src/**/*.ts"],
    plugins: { "@eslint-community/eslint-comments": eslintComments },
    rules: {
      "@eslint-community/eslint-comments/no-restricted-disable": [
        "error",
        ...Object.keys(SIZE_LIMITS),
        "sonarjs/*",
        // A comment must not define a rule outside its module.
        "local/rule-own-file",
      ],
      "@eslint-community/eslint-comments/no-unlimited-disable": "error",
    },
  },
  functionalCode({ files: ["src/**/*.ts"], ignores: [TEST_FILES] }),
  layers({
    files: ["src/**/*.ts"],
    root: import.meta.dirname,
    domain: "src/core",
    // `src/host` is the adapter for the machine itself — files and processes no
    // harness owns (rule-proof runs another repository's linter). It is not a
    // harness: HARNESS_NAMES and the adapter contract read `src/adapters` only.
    adapters: HOST_AND_HARNESS_ADAPTERS,
    cliRoot: CLI_ROOT,
    app: "src/*.ts",
    tests: TEST_FILES,
    io: IO_FILES,
    rules: `${RULES_DIR}/*.ts`,
    ruleset: RULE_SET_FILES,
    // Parsers the domain legitimately runs. None of them does I/O.
    domainLibraries: [
      ...PURE_LIBRARIES,
      "typescript",
      "js-yaml",
      "@iarna/toml",
      // Comment-keeping TOML edits (core/settings-codec.ts): text in, text out.
      "@decimalturn/toml-patch",
      // The same for JSON with comments: text in, text out.
      "jsonc-parser",
      // A regex as a syntax tree (core/matcher-language.ts).
      "@eslint-community/regexpp",
      "ignore",
      "minimatch",
      "zod",
      "effect",
      "@ast-grep/napi",
      // pure-JS gzip for NCD (core/ncd.ts): one compressor on every machine.
      "pako",
      // `createRequire`: how an ES module loads a library lazily. It opens no
      // hole: what the returned `require` loads is still checked by name.
      "node:module",
      // `AsyncLocalStorage`: the runner phase of the current async call chain
      // (core/eval-load-phase.ts). It reads no file and starts no process.
      "node:async_hooks",
    ],
    // Zod in the app layer: a public input that JavaScript callers reach (an
    // eval spec) is checked by ONE schema, the same way the domain checks the
    // config — never by hand-written guards restating the type.
    appLibraries: [...APP_LIBRARIES, "zod"],
    // A test may import a `*.test-support.ts` module (a shared gate such as
    // src/testing/binaries.test-support.ts): both are the test category.
    extraAllows: [
      {
        from: { file: { categories: "test" } },
        allow: { to: { file: { categories: "test" } } },
      },
      ...adapterKitPolicies,
    ],
  }),
  ioGlobals({
    files: ["src/**/*.ts"],
    ignores: [MACHINE_ROOT, IO_FILES, TEST_FILES],
  }),
  // The terminal is the machine too: `ioGlobals` bans `process` and `fetch`, and
  // `console.*` reaches the same stdout/stderr by another door (#607). Old hits
  // are grandfathered in `eslint-suppressions.json`, which fails the lint when
  // one stops occurring, so the list only shrinks.
  {
    files: ["src/**/*.ts"],
    ignores: [MACHINE_ROOT, IO_FILES, TEST_FILES],
    rules: { "no-console": "error" },
  },
  ...harnessFences,
  ...harnessScopeFences,
  ...ruleIdFences,
  ...ruleHomeFences,
  groupNameFence,
  kitNameFence,
  linterNameFence,
  gitDoorFence,
  ...promptDoorFence,
  toolLookupFence,
  skillFormatFence,
  resultFence,
  guardFence,
  ...firstHarnessFences,
  reportViewFences,
  // A JSDoc `@param` names a real parameter: TypeDoc renders the API site from
  // these comments, so a renamed parameter must not leave a stale name behind.
  {
    files: ["src/**/*.ts"],
    plugins: { jsdoc },
    rules: { "jsdoc/check-param-names": "error" },
  },
  // One exit door: a CLI run ends through `stopRun`/`failRun` with a named
  // reason (src/core/exit-code.ts), so a bare `2` cannot mean "lint error" in one
  // place and "hook deny" in another. The files ignored here are separate
  // processes with an exit protocol of their own (a hook's 2 is a block, a
  // harness skip is 77), not CLI verbs.
  //
  // One loss door: whether a run was lost is `classifyRun` (src/core/run-loss.ts),
  // which counts a timeout kill or a non-zero exit before a driver's `runError`
  // or `experimental_runLoss`, so no caller can let a driver call a crashed run
  // clean. Flat config replaces
  // the rule's options per block, so each block below restates what still holds
  // for its files.
  {
    files: ["src/**/*.ts"],
    ignores: [TEST_FILES, ...OWN_EXIT_PROTOCOL],
    rules: {
      "no-restricted-properties": ["error", ...ONE_EXIT_DOOR, ...ONE_LOSS_DOOR],
    },
  },
  {
    files: OWN_EXIT_PROTOCOL,
    rules: { "no-restricted-properties": ["error", ...ONE_LOSS_DOOR] },
  },
  {
    files: ["src/core/run-loss.ts"],
    rules: { "no-restricted-properties": ["error", ...ONE_EXIT_DOOR] },
  },
  // Test files: relax duplication rules. `no-floating-promises` stays on: a
  // generated test that is not awaited passes whatever it finds.
  {
    files: [TEST_FILES],
    rules: {
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
      // Tests repeat their fixtures on purpose
      "sonarjs/no-duplicate-string": "off",
      "sonarjs/no-identical-functions": "off",
    },
  },
  testSizes([TEST_FILES]),
  // An agent testbud does not ship an adapter for, written as a third party
  // would write one: from the public kit alone. A fact the kit cannot express
  // then fails here, not in a stranger's package. The last block for these
  // files, so nothing replaces its options.
  {
    files: [
      "src/testing/{copilot,cursor}-{prototype,load,manifest}.test-support.ts",
      "src/testing/prototype-load.test-support.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: String.raw`^(?!(node:path|\.\./entries/harness/kit\.js|\./(copilot|cursor|prototype)-(load|manifest)\.test-support\.js)$)`,
              message:
                "This adapter proves the public kit is enough: import testbud/harness/kit only. A fact it cannot express is a gap in the kit.",
            },
          ],
        },
      ],
    },
  },
  // These agents read the folders of other agents, and say so by name.
  {
    files: [
      "src/testing/{copilot,cursor}-{prototype,manifest,loaded-session}.test-support.ts",
    ],
    rules: { "local/no-harness-names": "off" },
  },
  // One real-binary gate (testbud#984). Tests only: the gate itself lives in a
  // `.test-support.ts` file and probes `--version` by design. Restates
  // AS_UNKNOWN_AS: flat config replaces a rule's options per block.
  {
    files: ["src/**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        AS_UNKNOWN_AS,
        ...BINARY_PROBE_SELECTORS,
      ],
    },
  },
];
