/**
 * The dispatch of `checkLinterRule`: which reference is answered by which step,
 * and in what words. The words count: `doc-refs.ts` reads "Unknown linter" and
 * "not found on PATH" as "cannot check here", and anything else as a broken
 * reference. Every row is a whole result, never a substring.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type {
  ConfigEnabledStatus,
  LinterRegistry,
  PluginRuleAnswer,
} from "./linter-adapter.js";
import { checkLinterRule } from "./linter-check.js";
import { LINTER_REGISTRY } from "../linters/registry.io.js";
import {
  cleanupTmpDir,
  makeEslintProject,
  makeTmpDir,
  REPO_ROOT,
} from "./test-utils.js";

type Options = Omit<Parameters<typeof checkLinterRule>[2], "linterRegistry">;

const check = (
  ref: string,
  dir: string,
  options: Options = {},
): ReturnType<typeof checkLinterRule> =>
  checkLinterRule(ref, dir, { ...options, linterRegistry: LINTER_REGISTRY });

/** The built modules, for a check that needs a process of its own. */
const dist = (...path: readonly string[]): string =>
  pathToFileURL(join(REPO_ROOT, "dist", ...path)).href;

const write = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const RULE = 'meta: { type: "problem" }, create() { return {}; }';
const ESLINT_CONFIG = `
const kb = { rules: { "real-rule": { ${RULE} } } };
export default [
  { files: ["**/*.js"], plugins: { kb }, rules: { "kb/real-rule": "error", "no-console": "error", "no-debugger": "off" } },
];
`;
const POLICY = '@id("deny-prod")\nforbid(principal, action, resource);\n';

/** A project with ESLint, an inline plugin, two plugin packages and a policy. */
function fullProject(): string {
  const dir = makeEslintProject(ESLINT_CONFIG);
  const plugin = (name: string, rule: string): void => {
    write(
      join(dir, "node_modules", name, "index.js"),
      `module.exports = { rules: { "${rule}": {} } };\n`,
    );
  };
  plugin("eslint-plugin-ruff", "from-plugin");
  plugin("@my/eslint-plugin", "no-foo");
  write(join(dir, "cedar", "a.cedar"), POLICY);
  write(join(dir, "rules-a", "check-foo.js"), "");
  write(join(dir, "rules-b", "check-bar.js"), "");
  return dir;
}

/**
 * A PATH that holds `node`, the system's own tools and a stand-in `ruff` that
 * knows E501 (on) and F401 (off), so no row depends on the machine's linters.
 */
function toolsOnly(): string {
  const bin = makeTmpDir("linter-check-bin");
  symlinkSync(process.execPath, join(bin, "node"));
  writeFileSync(
    join(bin, "ruff"),
    `#!/bin/sh
if [ "$1" = rule ]; then [ "$2" = E501 ] || [ "$2" = F401 ]; exit; fi
echo 'linter.rules.enabled = ['
echo '  line-too-long (E501),'
echo ']'
`,
  );
  chmodSync(join(bin, "ruff"), 0o755);
  return bin;
}

type Expected = ConfigEnabledStatus | { readonly error: string };
type Row = readonly [ref: string, expected: Expected, options?: Options];

/** `linter/rule` as the result spells it: split at the first separator. */
const parts = (ref: string): { linter: string; rule: string } => {
  const [linter = "", rule = ""] = ref.split(/\/(.*)/s);
  return { linter, rule };
};

const resultOf = (ref: string, expected: Expected): object =>
  typeof expected === "string"
    ? { exists: true, enabled: expected, ...parts(ref), error: undefined }
    : { exists: false, enabled: "unknown", ...parts(ref), ...expected };

const rulesDir = (
  linter: string,
  dirs: string | string[],
): Pick<Options, "linters"> => ({ linters: { [linter]: { rulesDir: dirs } } });

/** One test per row, titled by what it asks. */
const cases = (
  rows: readonly Row[],
): readonly { ref: string; expected: Expected; options?: Options }[] =>
  rows.map(([ref, expected, options]) => ({ ref, expected, options }));

const FULL: readonly Row[] = [
  // node-api: the installed package, then a plugin the config or npm names
  ["eslint/no-console", "enabled"],
  ["eslint/no-debugger", "disabled"],
  ["eslint/no-var", "unconfigured"],
  ["eslint/no-console", "unknown", { catalogOnly: true }],
  [
    "eslint/no-fallthroug",
    {
      error:
        'Rule "no-fallthroug" not found in eslint. Did you mean: "eslint/no-fallthrough"?',
    },
  ],
  ["eslint/kb/real-rule", "enabled"],
  ["eslint/kb/fake", { error: 'Rule "kb/fake" not found in eslint.' }],
  ["eslint/ruff/from-plugin", "unconfigured"],
  // a plugin namespace on its own
  ["kb/real-rule", "enabled"],
  ["kb/real-rule", "unknown", { catalogOnly: true }],
  [
    "kb/fake",
    {
      error:
        'Rule "fake" not found in kb (the plugin your ESLint config registers under that name)',
    },
  ],
  ["@my/no-foo", "unconfigured"],
  ["@my/fake", { error: 'Rule "fake" not found in @my' }],
  // a linter's name that is also a plugin package: the package answers first
  ["ruff/from-plugin", "unconfigured"],
  ["ruff/E501", { error: 'Rule "E501" not found in ruff' }],
  // policies in files
  ["cedar/deny-prod", "enabled"],
  [
    "cedar/deny-prd",
    {
      error:
        'Cedar policy "deny-prd" not found. Did you mean: "cedar/deny-prod"?',
    },
  ],
  [
    "cedar/x",
    { error: "No Cedar policies found in configured rulesDir." },
    rulesDir("cedar", "rules-a"),
  ],
  // rule files of a tool testbud does not know
  ["my-tool/check-foo", "unknown", rulesDir("my-tool", "rules-a")],
  ["my-tool/check-bar", "unknown", rulesDir("my-tool", ["rules-a", "rules-b"])],
  [
    "my-tool/check-baz",
    { error: 'Rule file for "check-baz" not found in my-tool rulesDir' },
    rulesDir("my-tool", "rules-a"),
  ],
  [
    "my-tool/check-foo",
    { error: 'Rule file for "check-foo" not found in my-tool rulesDir' },
    rulesDir("my-tool", "absent"),
  ],
  // a known linter never reaches its rulesDir once it has answered
  [
    "eslint/check-foo",
    { error: 'Rule "check-foo" not found in eslint.' },
    rulesDir("eslint", "rules-a"),
  ],
  ["nobody/x", { error: 'Unknown linter: "nobody"' }],
];

const BARE: readonly Row[] = [
  ["ruff/E501", "enabled"],
  ["ruff/F401", "disabled"],
  ["ruff/F401", "unknown", { catalogOnly: true }],
  [
    "ruff/E50",
    { error: 'Rule "E50" not found in ruff. Did you mean: "ruff/E501"?' },
  ],
  [
    "ruff/completely-other",
    { error: 'Rule "completely-other" not found in ruff.' },
  ],
  ["pylint/C0301", { error: 'pylint CLI tool "pylint" not found on PATH' }],
  [
    "detekt/MagicNumber",
    { error: 'detekt CLI tool "detekt" not found on PATH' },
    rulesDir("detekt", "rules-a"),
  ],
  [
    "cedar/x",
    {
      error:
        "No Cedar policies found. Add .cedar files under .cedar/ or cedar/, or set linters.cedar.rulesDir.",
    },
  ],
];

describe("checkLinterRule: reference -> answer", () => {
  const userPath = process.env.PATH;
  const full = fullProject();
  const bare = makeTmpDir("linter-check-bare");
  const bin = toolsOnly();

  beforeAll(() => {
    process.env.PATH = [bin, "/usr/bin", "/bin"].join(delimiter);
  });
  afterAll(() => {
    process.env.PATH = userPath;
    [full, bare, bin].forEach(cleanupTmpDir);
  });

  it.each(cases(FULL))(
    "in a full project: $ref -> $expected",
    ({ ref, expected, options }) => {
      expect(check(ref, full, options)).toEqual(resultOf(ref, expected));
    },
  );

  it.each(cases(BARE))(
    "in an empty one: $ref -> $expected",
    ({ ref, expected, options }) => {
      expect(check(ref, bare, options)).toEqual(resultOf(ref, expected));
    },
  );

  // Guards: testbud's own namespace, whose ids this file may not spell.
  it("accepts the ids it lists for its own namespace, and hints at them", () => {
    const miss = check("testbud/nothing-like-it", full).error ?? "";
    const id = /known catalog \((\S+)\)\.$/.exec(miss)?.[1] ?? "";
    expect(check(`testbud/${id}`, full)).toEqual(
      resultOf(`testbud/${id}`, "enabled"),
    );
    const typo = id.slice(0, -1);
    expect(check(`testbud/${typo}`, full)).toEqual(
      resultOf(`testbud/${typo}`, {
        error: `Testbud-internal rule "${typo}" not in known catalog (${id}). Did you mean: "testbud/${id}"?`,
      }),
    );
  });

  // Guards: a crash when the name before the slash is a key every object has.
  it.each(Object.getOwnPropertyNames(Object.prototype))(
    "%s/x is an unknown linter",
    (name) => {
      expect(check(`${name}/x`, full)).toEqual(
        resultOf(`${name}/x`, { error: `Unknown linter: "${name}"` }),
      );
    },
  );
});

describe("checkLinterRule: not a reference", () => {
  it.each(["eslint", "eslint/", "eslint/a b", "eslint/$(id)"])(
    "refuses %s before any linter is asked",
    (ref) => {
      expect(check(ref, REPO_ROOT).error).toBe(
        `Invalid rule reference: "${ref}"`,
      );
    },
  );
});

describe("checkLinterRule: ESLint cannot be resolved", () => {
  const dir = makeTmpDir("linter-check-no-eslint");
  afterAll(() => {
    cleanupTmpDir(dir);
  });

  /** In a process of its own: Node reads NODE_PATH, which may hold an ESLint, once. */
  function checkAlone(ref: string, options: Options): unknown {
    const script = `
      const { checkLinterRule } = await import(process.argv[1]);
      const { LINTER_REGISTRY: linterRegistry } = await import(process.argv[2]);
      const [ref, dir, options] = JSON.parse(process.argv[3]);
      console.log(JSON.stringify(checkLinterRule(ref, dir, { ...options, linterRegistry })));`;
    const args = [
      "--input-type=module",
      "-e",
      script,
      dist("core", "linter-check.js"),
      dist("linters", "registry.io.js"),
      JSON.stringify([ref, dir, options]),
    ];
    const out = execFileSync(process.execPath, args, {
      cwd: dir,
      encoding: "utf-8",
      env: { ...process.env, NODE_PATH: "" },
    });
    return JSON.parse(out);
  }

  it("goes on to the rulesDir, and is an unknown linter without one", () => {
    write(join(dir, "rules", "mine.js"), "");
    const found = { exists: true, enabled: "unknown", ...parts("eslint/mine") };
    const configured = rulesDir("eslint", "rules");
    expect(checkAlone("eslint/mine", configured)).toEqual(found);
    expect(checkAlone("eslint/no-console", configured)).toEqual(
      resultOf("eslint/no-console", {
        error: 'Rule file for "no-console" not found in eslint rulesDir',
      }),
    );
    expect(checkAlone("eslint/no-console", {})).toEqual(
      resultOf("eslint/no-console", { error: 'Unknown linter: "eslint"' }),
    );
  });
});

describe("checkLinterRule: two linters with plugins", () => {
  const { adapters } = LINTER_REGISTRY;
  /** A registry where these two linters, and no other, know the namespace. */
  const registry = (
    first: PluginRuleAnswer,
    second: PluginRuleAnswer,
  ): LinterRegistry => ({
    ...LINTER_REGISTRY,
    adapters: {
      ...adapters,
      eslint: { ...adapters.eslint, pluginRule: () => first },
      stylelint: {
        ...adapters.stylelint,
        pluginRule: () => second,
        configEnabled: () => "disabled",
      },
    },
  });
  const has = { exists: true, where: "" };
  const lacks = (where: string): PluginRuleAnswer => ({ exists: false, where });

  // Guards: one linter's "not in my plugin" never hides that the other has it.
  it("takes the rule from the linter that has it, and its state too", () => {
    const linterRegistry = registry(lacks(" (first)"), has);
    expect(checkLinterRule("kb/x", REPO_ROOT, { linterRegistry })).toEqual({
      exists: true,
      enabled: "disabled",
      ...parts("kb/x"),
    });
  });

  it("reports the first refusal when none has it", () => {
    const linterRegistry = registry(lacks(" (first)"), lacks(" (second)"));
    const { error } = checkLinterRule("kb/x", REPO_ROOT, { linterRegistry });
    expect(error).toBe('Rule "x" not found in kb (first)');
  });
});

describe("checkLinterRule: an options object with more keys than it asks for", () => {
  it("never lets one replace what the reference says", () => {
    const wide = {
      linterRegistry: LINTER_REGISTRY,
      linterName: "eslint",
      ruleName: "no-console",
      basePath: "/nowhere",
    };
    expect(checkLinterRule("nope/x", REPO_ROOT, wide)).toEqual(
      resultOf("nope/x", { error: 'Unknown linter: "nope"' }),
    );
  });
});
