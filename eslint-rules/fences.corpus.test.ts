/**
 * The rule-layer fences, run through the REAL `eslint.config.mjs` over planted
 * files — the proof that the config wires each fence onto the paths it claims,
 * which a RuleTester case (the rule with options handed to it) cannot show.
 *
 * Each case plants one file at a path and asserts which fence fires. The
 * planted code never exists on disk: `lintText` with a `filePath` classifies it
 * by path, the type-aware parser service is switched off (no fence needs types)
 * and `ruleFilter` keeps only the fences, so the suite runs in seconds rather
 * than the full lint's minutes. The IMPORT fence (`boundaries`) needs the files
 * it resolves to exist, so its planted matrix lives with `layers()` in
 * `packages/eslint-config/index.test.ts`; the last case here checks that this
 * repo's config hands `layers()` the rule layer at all.
 */
import { ESLint } from "eslint";
import { minimatch } from "minimatch";
import { describe, expect, it } from "vitest";

const FENCES = new Set([
  "local/no-rule-ids",
  "local/no-group-names",
  "local/no-kit-names",
  "local/no-linter-names",
  "local/frame-mint",
  "local/harness-scope",
  "local/no-first-harness",
  "local/one-git-door",
  "local/rule-own-file",
  "@eslint-community/eslint-comments/no-restricted-disable",
  "n/no-restricted-import",
  "no-restricted-syntax",
  "no-restricted-imports",
]);

const eslint = new ESLint({
  overrideConfig: [
    {
      files: ["src/**/*.ts"],
      languageOptions: {
        parserOptions: { projectService: false, project: null },
      },
    },
  ],
  ruleFilter: ({ ruleId }) => FENCES.has(ruleId),
});

/** The fence findings a planted file at `path` gets, as `rule: name` lines. */
async function fired(path: string, code: string): Promise<readonly string[]> {
  const [result] = await eslint.lintText(code, { filePath: path });
  return (result?.messages ?? []).map(
    (m) => `${m.ruleId ?? "fatal"}: ${m.message.split('"')[1] ?? m.message}`,
  );
}

const SPELLS_ID = 'export const on = (id: string) => id === "hook-events";\n';
const OWN_ID = 'export const id = "skill-resource-resolves";\n';
const GROUP_TYPE =
  "export interface ExperimentalRuleResult { readonly n: number }\n";

describe("local/no-rule-ids — where an id may be spelled", () => {
  it.each([
    ["the domain", "src/core/planted.ts"],
    ["an app file", "src/planted.ts"],
    ["the composition root (roots are not exempt)", "src/cli-main.ts"],
    ["a test of generic code (tests are not exempt)", "src/planted.test.ts"],
    ["another rule's module", "src/rules/skill-resource-resolves.ts"],
    ["the group record", "src/rules/groups.ts"],
  ])("refused in %s", async (_where, path) => {
    expect(await fired(path, SPELLS_ID)).toContain(
      "local/no-rule-ids: hook-events",
    );
  });

  it.each([
    ["the rule's own module", "src/rules/skill-resource-resolves.ts"],
    [
      "the rule's own colocated test",
      "src/rules/skill-resource-resolves.test.ts",
    ],
    ["the set, which still holds the unmigrated rows", "src/rules/index.ts"],
  ])("allowed in %s", async (_where, path) => {
    expect(await fired(path, OWN_ID)).toEqual([]);
  });

  it("allowed as a key of the table of proofs, and nowhere beside it", async () => {
    const table = 'eachChargedKind({ "hook-events": {} });\n';
    expect(await fired("src/planted.test.ts", table)).toEqual([]);
    expect(
      await fired("src/planted.test.ts", 'other({ "hook-events": {} });\n'),
    ).toContain("local/no-rule-ids: hook-events");
  });

  it("an identifier named after a rule is refused in a contract file", async () => {
    expect(
      await fired("src/scan.ts", "export const skillResourceResolvesN = 1;\n"),
    ).toContain("local/no-rule-ids: skill-resource-resolves");
  });

  it("…and left to review in a domain detector, which is named after what it detects", async () => {
    expect(
      await fired(
        "src/core/planted.ts",
        "export const lethalTrifectaIssues = 1;\n",
      ),
    ).toEqual([]);
  });

  it("an English-word id is left out of the string half", async () => {
    expect(
      await fired("src/core/planted.ts", 'export const s = "coverage";\n'),
    ).toEqual([]);
  });
});

describe("local/rule-own-file — a rule is defined in its own module", () => {
  const define = (id: string, core = "../core"): string =>
    `import { defineRule as d } from "${core}/rule.js";\nexport const r = d({ id: "${id}" });\n`;
  const OWN = define("planted");
  const REFUSED = expect.stringMatching(/^local\/rule-own-file/);

  it.each([
    ["an app file", "src/planted.ts", define("planted", "./core")],
    ["the domain", "src/core/planted.ts", OWN],
    ["an adapter", "src/adapters/codex/planted.ts", OWN],
    ["the group record", "src/rules/groups.ts", define("groups")],
    ["a folder under the rule layer", "src/rules/x/planted.ts", OWN],
    ["a module with another file's id", "src/rules/planted.ts", define("x")],
    [
      "a module with two rules",
      "src/rules/planted.ts",
      `${OWN}export const s = d({ id: "planted" });\n`,
    ],
    ["a row of the set", "src/rules/index.ts", OWN],
    [
      "an object in the set",
      "src/rules/index.ts",
      'export const RULES = [{ id: "planted" }] as const;\n',
    ],
  ])("refused: %s", async (_where, path, code) => {
    expect(await fired(path, code)).toContainEqual(REFUSED);
  });

  it("cannot be silenced by a comment", async () => {
    const silenced = `/* eslint-disable local/rule-own-file -- planted */\n${OWN}`;
    expect(await fired("src/planted.ts", silenced)).toContainEqual(
      expect.stringMatching(/no-restricted-disable/),
    );
  });

  it.each([
    ["the rule's module", "src/rules/planted.ts", OWN],
    ["a test", "src/rules/planted.test.ts", OWN],
    [
      "core's declaration",
      "src/core/rule.ts",
      "export const defineRule = <S>(spec: S): S => spec;\n",
    ],
    [
      "the set listing a module",
      "src/rules/index.ts",
      'import { r } from "./planted.js";\nexport const RULES = [r] as const;\n',
    ],
  ])("allowed: %s", async (_where, path, code) => {
    expect(await fired(path, code)).toEqual([]);
  });
});

describe("local/no-group-names — generic code never names a group", () => {
  it.each([
    ["the domain", "src/core/planted.ts"],
    ["an app file (the PR #387 shape)", "src/audit-report.ts"],
    ["the composition root", "src/cli-main.ts"],
  ])("refused in %s", async (_where, path) => {
    expect(await fired(path, GROUP_TYPE)).toContain(
      "local/no-group-names: ExperimentalRuleResult",
    );
  });

  it.each([
    ["the rule layer, where groups are data", "src/rules/groups.ts"],
    ["a test", "src/planted.test.ts"],
  ])("allowed in %s", async (_where, path) => {
    expect(await fired(path, GROUP_TYPE)).toEqual([]);
  });
});

describe("local/no-linter-names — core never names a linter", () => {
  const BRANCH = 'export const on = (l: string) => l === "ruff";\n';

  it.each([
    ["the domain", "src/core/planted.ts", BRANCH, "ruff"],
    ["core's dispatch", "src/core/linter-check.ts", BRANCH, "ruff"],
    [
      "the domain, in an identifier",
      "src/core/planted.ts",
      "export const golangciLintConfig = 1;\n",
      "golangci-lint",
    ],
  ])("refused in %s", async (_where, path, code, name) => {
    expect(await fired(path, code)).toEqual([`local/no-linter-names: ${name}`]);
  });

  it.each([
    ["the linters' own layer", "src/linters/registry.io.ts"],
    ["the file that publishes the list", "src/core/spec.ts"],
    ["a rule-proof kit, which is one linter", "src/core/rule-proof/kits/x.ts"],
    ["a test", "src/core/planted.test.ts"],
  ])("allowed in %s", async (_where, path) => {
    expect(await fired(path, BRANCH)).toEqual([]);
  });
});

describe("local/no-first-harness — a selection's list is read whole", () => {
  const FIRST =
    "export const first = (s: Chosen) => { const [one] = s.harnesses; return one; };\n";
  const DOOR =
    "export function singleHarness(s: Chosen) { const [one] = s.harnesses; return one; }\n";

  it.each([
    ["the domain", "src/core/planted.ts", FIRST],
    ["an app file", "src/planted.ts", FIRST],
    ["the composition root", "src/cli-main.ts", FIRST],
    ["the door's file, outside the door", "src/single-harness.ts", FIRST],
    ["a namesake of the door in another file", "src/planted.ts", DOOR],
  ])("refused in %s", async (_where, path, code) => {
    expect((await fired(path, code)).join()).toContain(
      "local/no-first-harness",
    );
  });

  it("allowed in the door", async () => {
    expect(await fired("src/single-harness.ts", DOOR)).toEqual([]);
  });
});

describe("n/no-restricted-import — one module asks questions", () => {
  const ASKS = 'export const load = () => import("node:readline");\n';
  const refusal = expect.stringMatching(/^n\/no-restricted-import/) as string;

  it.each([
    "src/core/planted.ts",
    "src/host/planted.io.ts",
    "src/adapters/codex/planted.ts",
    "src/planted.ts",
    "src/cli-main.ts",
  ])("refused in %s", async (path) => {
    expect(await fired(path, ASKS)).toContainEqual(refusal);
  });

  it.each([
    'export { createInterface } from "node:readline";\n',
    'import * as rl from "readline/promises";\nexport const x = rl;\n',
    'export const load = () => import("readline");\n',
  ])("refused however it is loaded: %s", async (code) => {
    expect(await fired("src/cli-main.ts", code)).toContainEqual(refusal);
  });

  it("allowed in the door", async () => {
    expect(await fired("src/host/keyboard.io.ts", ASKS)).toEqual([]);
  });
});

describe("who is at the keyboard is known only to the root", () => {
  const KNOWS =
    'import type { Audience } from "./core/audience.js";\nexport type T = Audience;\n';

  it("refuses a deciding function that looks at the audience", async () => {
    // Guards: a command working out for itself whether it may ask (#1712).
    expect(await fired("src/planted.ts", KNOWS)).toEqual([
      expect.stringMatching(/^n\/no-restricted-import/),
    ]);
    expect(await fired("src/cli-main.ts", KNOWS)).toEqual([]);
  });

  const starts = (stdio: string) =>
    `import { spawnSync } from "node:child_process";\nexport const r = (argv: string[]) => spawnSync(process.execPath, argv, { stdio: ${stdio} });\n`;

  it.each([
    ["src/planted.ts", '"inherit"'],
    ["src/cli-main.ts", '["inherit", "pipe", "pipe"]'],
    ["src/host/planted.io.ts", "[0, 1, 2]"],
    ["src/planted.ts", 'argv.length > 0 ? "ignore" : "inherit"'],
    ["src/planted.ts", '"inherit" as const'],
    ["src/planted.ts", '[process.stdin, "pipe", "pipe"]'],
    ["src/planted.ts", '[argv.length > 0 ? "ignore" : "inherit", "pipe"]'],
  ])("refuses a literal keyboard in %s: %s", async (path, stdio) => {
    // Guards: a started program that waits for an answer nobody will give.
    expect(await fired(path, starts(stdio))).toEqual([
      expect.stringMatching(/^no-restricted-syntax/),
    ]);
  });

  it.each([
    '["ignore", "inherit", "inherit"]',
    '["pipe", argv.length > 0 ? "inherit" : "pipe", "pipe"]',
    '"ignore"',
  ])("allows %s", async (stdio) => {
    expect(await fired("src/planted.ts", starts(stdio))).toEqual([]);
  });
});

describe("a compile result is opened by its one writer", () => {
  const opens = (from: string) =>
    `import { openText } from "${from}";\nexport const o = openText;\n`;

  it.each([
    ["src/cli-main.ts", "./core/sealed-text.js"],
    ["src/planted.ts", "./core/sealed-text.js"],
    ["src/host/planted.io.ts", "../core/sealed-text.js"],
    ["src/adapters/codex/planted.ts", "../../core/sealed-text.js"],
  ])("refused in %s", async (path, from) => {
    // Guards: a compile written around the copy of a person's text (#1763).
    expect(await fired(path, opens(from))).toContainEqual(
      expect.stringMatching(/^n\/no-restricted-import/),
    );
  });

  it("allowed in the writer", async () => {
    expect(
      await fired(
        "src/host/compiled-file.io.ts",
        opens("../core/sealed-text.js"),
      ),
    ).toEqual([]);
  });
});

describe("local/one-git-door — one module starts git", () => {
  const STARTS =
    'import { spawnSync } from "node:child_process";\n' +
    'export const s = spawnSync("git", ["status"]);\n';

  it.each([
    ["the domain", "src/core/planted.ts"],
    ["the machine adapter", "src/host/planted.io.ts"],
    ["a harness adapter", "src/adapters/codex/planted.ts"],
    ["an app file", "src/planted.ts"],
    ["the composition root", "src/cli-main.ts"],
  ])("refused in %s", async (_where, path) => {
    expect(await fired(path, STARTS)).toContainEqual(
      expect.stringMatching(/^local\/one-git-door/),
    );
  });

  it.each([
    ["the door", "src/host/git.io.ts"],
    ["a test", "src/host/planted.io.test.ts"],
    ["a test's helper", "src/host/planted.test-support.ts"],
  ])("allowed in %s", async (_where, path) => {
    expect(await fired(path, STARTS)).toEqual([]);
  });
});

describe("local/frame-mint — only applyRules mints a FilteredScan", () => {
  const MINT = "export const f = (s: object) => s as FilteredScan<object>;\n";

  it("an `as FilteredScan` in a renderer is refused", async () => {
    expect(await fired("src/audit-report.ts", MINT)).toEqual([
      expect.stringMatching(/^local\/frame-mint/),
    ]);
  });

  it("…and allowed in the one file that mints it", async () => {
    expect(await fired("src/core/apply-rules.ts", MINT)).toEqual([]);
  });
});

describe("no-restricted-syntax — a scorer never reads `.ungraded`", () => {
  const READ =
    "export const n = (r: { ungraded: unknown[] }) => r.ungraded.length;\n";

  it("refused in a scorer", async () => {
    expect(await fired("src/score-core.ts", READ)).toEqual([
      expect.stringMatching(/^no-restricted-syntax/),
    ]);
  });

  it("allowed in a renderer", async () => {
    expect(await fired("src/audit-report.ts", READ)).toEqual([]);
  });
});

describe("no-restricted-imports — the grade's arithmetic never reads the scan", () => {
  const importOf = (type: string, from: string): string =>
    `import type { ${type} } from "${from}";\nexport type T = ${type};\n`;

  it.each([
    ["ScanReport", "./scan-report.js"],
    ["ScanReport", "./scan.js"],
    ["ScanInput", "./core/scan-input.js"],
  ])("refuses %s from %s in score-core.ts", async (type, from) => {
    // Guards: a scan field summed into the grade with no finding behind it.
    expect(await fired("src/score-core.ts", importOf(type, from))).toEqual([
      expect.stringMatching(/^no-restricted-imports/),
    ]);
  });

  it("allows what a rule reported, and its price", async () => {
    expect(
      await fired(
        "src/score-core.ts",
        importOf("Scored", "./core/apply-rules.js"),
      ),
    ).toEqual([]);
    expect(
      await fired("src/score-core.ts", importOf("Price", "./core/price.js")),
    ).toEqual([]);
  });
});

describe("boundaries — this repo's config declares the rule layer", () => {
  it("a file in src/rules/ is in the `rule` category, and the set files in `ruleset`", async () => {
    const config = (await eslint.calculateConfigForFile(
      "src/rules/index.ts",
    )) as { settings: Record<string, unknown> };
    expect(config.settings["boundaries/files"]).toContainEqual(
      expect.objectContaining({ category: "rule", pattern: "src/rules/*.ts" }),
    );
    expect(config.settings["boundaries/files"]).toContainEqual(
      expect.objectContaining({
        category: "ruleset",
        pattern: "src/rules/{index,groups,prices}.ts",
      }),
    );
  });
});

describe("local/no-kit-names — rule-proof's generic files spell no linter kit", () => {
  const BRANCH =
    'export const pick = (r: { linter: string }) => r.linter === "eslint";\n';
  const TABLE = "export const ruffKitTable = {};\n";

  it.each([
    ["the steps", "src/core/rule-proof/run.ts", BRANCH],
    ["a port", "src/core/rule-proof/port.ts", TABLE],
  ])("refused in %s", async (_where, path, code) => {
    expect(await fired(path, code)).toEqual([
      expect.stringMatching(/^local\/no-kit-names/),
    ]);
  });

  it.each([
    ["the kit itself", "src/core/rule-proof/kits/eslint.ts"],
    ["the kit set", "src/core/rule-proof/kits/index.ts"],
    ["the entry root", "src/entries/rule-proof.ts"],
  ])("allowed in %s", async (_where, path) => {
    expect(await fired(path, BRANCH)).toEqual([]);
  });
});

describe("boundaries — a package entry is a composition root", () => {
  it("src/entries/**/*.ts is in the `root` category", async () => {
    const config = (await eslint.calculateConfigForFile(
      "src/entries/rule-proof.ts",
    )) as { settings: Record<string, unknown> };
    const files = config.settings["boundaries/files"] as readonly {
      category: string;
      pattern: string;
    }[];
    const root = files.find((f) => f.category === "root");
    // Guards: every entry module, one or two levels deep, is a composition
    // root (the contract), whatever else the root pattern also names.
    expect(root).toBeDefined();
    for (const entry of [
      "src/entries/rule-proof.ts",
      "src/entries/hook/testing.ts",
    ]) {
      expect(minimatch(entry, root?.pattern ?? "")).toBe(true);
    }
  });
});

describe("local/harness-scope — a test reaches a harness only through the suite", () => {
  const PICKS =
    'import { defaultAdapter } from "./adapter-registry.js";\n' +
    'import { ADAPTERS } from "./adapter-registry.js";\n' +
    "export const a = ADAPTERS[0];\n" +
    "export const [b] = ADAPTERS;\n" +
    "export const c = ADAPTERS.find((x) => x.shellHooks);\n";
  const OWN = 'import { codexAdapter } from "./adapter.js";\n';
  const FOREIGN =
    'import { claudeCodeAdapter } from "../claude-code/adapter.js";\n';

  it("refuses each pick in a generic test, one finding per site", async () => {
    // Guards: four sites, four findings — not one per file.
    expect(await fired("src/planted.test.ts", PICKS)).toEqual(
      Array.from({ length: 4 }, () =>
        expect.stringMatching(/^local\/harness-scope/),
      ),
    );
  });

  it("refuses a concrete adapter outside its own directory", async () => {
    expect(await fired("src/planted.test.ts", OWN)).toEqual([
      expect.stringMatching(/^local\/harness-scope/),
    ]);
    expect(await fired("src/adapters/codex/planted.test.ts", FOREIGN)).toEqual([
      expect.stringMatching(/^local\/harness-scope/),
    ]);
  });

  it.each([
    ["the adapter's own directory", "src/adapters/codex/planted.test.ts", OWN],
    ["the registry binding", "src/testing/harnesses.test-support.ts", PICKS],
    [
      "a test iterating the registry",
      "src/planted.test.ts",
      'import { ADAPTERS } from "./adapter-registry.js";\nexport const n = ADAPTERS.map((a) => a.name);\n',
    ],
  ])("allowed in %s", async (_where, path, code) => {
    expect(await fired(path, code)).toEqual([]);
  });
});

describe("boundaries — a harness adapter imports testbud only through the kit (#993)", () => {
  // The import fences need the files a planted import resolves to, so every
  // planted import below points at a real module; the planted file itself is
  // only a path.
  const imports = new ESLint({
    overrideConfig: [
      {
        files: ["src/**/*.ts"],
        languageOptions: {
          parserOptions: { projectService: false, project: null },
        },
      },
    ],
    ruleFilter: ({ ruleId }) =>
      ruleId === "boundaries/dependencies" ||
      ruleId === "no-restricted-imports",
  });
  const findings = async (path: string, code: string) => {
    const [result] = await imports.lintText(code, { filePath: path });
    return (result?.messages ?? []).map((m) => m.ruleId ?? "fatal");
  };
  const ADAPTER = "src/adapters/codex/planted.ts";
  const APP_IMPORT = 'import { scanPlugin } from "../../scan.js";\n';
  const CORE_TYPE =
    'import type { HarnessAdapter } from "../../core/adapter.js";\n';
  const KIT_VALUE =
    'import { layoutClaims } from "../../entries/harness/kit.js";\n';
  const KIT_TYPE =
    'import type { PluginLayout } from "../../entries/harness/kit.js";\n';

  it.each([
    ["an app module", APP_IMPORT],
    ["a core type (import type is no exception)", CORE_TYPE],
  ])("an adapter importing %s is refused", async (_what, code) => {
    // Guards: one finding per import, from the boundaries policy.
    expect(await findings(ADAPTER, code)).toEqual(["boundaries/dependencies"]);
  });

  it.each([
    ["a kit value", ADAPTER, KIT_VALUE],
    ["a kit type", ADAPTER, KIT_TYPE],
    [
      "an app module from an adapter's test",
      "src/adapters/codex/planted.test.ts",
      APP_IMPORT,
    ],
    [
      "a core type from the host adapter",
      "src/host/planted.ts",
      CORE_TYPE.replace("../../", "../"),
    ],
  ])("%s passes", async (_what, path, code) => {
    expect(await findings(path, code)).toEqual([]);
  });

  it.each(["copilot", "cursor"])(
    "the %s prototype is held to the kit alone",
    async (name) => {
      const path = `src/testing/${name}-prototype.test-support.ts`;
      const toKit = KIT_VALUE.replace("../../", "../");
      const toCore = CORE_TYPE.replace("../../", "../");
      expect(await findings(path, toKit)).toEqual([]);
      // Guards: a kit that is enough only because the adapter reached past it.
      expect(await findings(path, toCore)).toEqual(["no-restricted-imports"]);
    },
  );

  it("the kit never imports a harness adapter", async () => {
    expect(
      await findings(
        "src/entries/harness/kit.ts",
        'export { codexAdapter } from "../../adapters/codex/adapter.js";\n',
      ),
    ).toEqual(["boundaries/dependencies"]);
  });
});

describe("the rule port carries facts, not verdicts", () => {
  const PORT = "src/core/rule.ts";

  it.each([PORT, "src/core/scan-input.ts"])(
    "refuses a detector's finding type in %s",
    async (file) => {
      // Guards: a verdict type in ScanInput is refused at its import.
      expect(
        await fired(
          file,
          'import type { AllowedToolTypo } from "./skill-allowed-tools.js";\nexport type T = AllowedToolTypo;\n',
        ),
      ).toEqual([
        expect.stringMatching(
          /^no-restricted-imports: '\.\/skill-allowed-tools\.js'/,
        ),
      ]);
    },
  );

  it("refuses a port field named after a rule", async () => {
    // Guards: the port is a contract file, so the identifier half of the id fence covers it.
    expect(
      await fired(PORT, "export const skillAllowedToolsTypoCount = 0;\n"),
    ).toEqual(["local/no-rule-ids: skill-allowed-tools-typo"]);
  });

  it("allows a model module's type", async () => {
    // Guards: a fact about the loaded harness may cross into the port.
    expect(
      await fired(
        PORT,
        'import type { AllowedToolEntry } from "./allowed-tools.js";\nexport type T = AllowedToolEntry;\n',
      ),
    ).toEqual([]);
  });

  it("leaves other core files alone", async () => {
    // Guards: the fence is the port's, not core's: a rule module may import a detector.
    expect(
      await fired(
        "src/core/planted.ts",
        'import type { AllowedToolTypo } from "./skill-allowed-tools.js";\nexport type T = AllowedToolTypo;\n',
      ),
    ).toEqual([]);
  });
});
