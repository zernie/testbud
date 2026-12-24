/**
 * A run's model, effort and settings as `codex exec` arguments
 * (`./run-args.ts`): what is written, what is refused, and that both callers,
 * the eval runner and the scripted-test driver, take them from there. The last
 * tests drive the real `codex` against the scripted model.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { tomlSettingsCodec } from "../../core/settings-codec.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { buildCodexArgs } from "./driver.js";
import { codexEvalArgs } from "./eval.js";
import { startCodexMock } from "./mock-model.js";
import {
  codexRunArgs,
  codexRunRefusal,
  codexTestRefusal,
  type CodexRunOptions,
} from "./run-args.js";
import type { HarnessDriverContext } from "../../core/harness-driver.js";
import { codexMockArgs, codexMockEnv, codexRuntime } from "./runtime.js";

/** Values that a shell, JSON or a naive TOML writer gets wrong. */
const AWKWARD = `q" \\ é \n=x [1] #c '''\u007f\u0001 end`;

const settingsArgs = (settings: Record<string, unknown>): readonly string[] =>
  codexRunArgs({ settings });

describe("codexRunArgs: what is written", () => {
  it("names nothing for a run that names nothing", () => {
    // Guards: --strict-config checks the user's own config too, so it comes only with settings.
    expect(codexRunArgs({})).toEqual([]);
    expect(codexRunArgs({ settings: {} })).toEqual([]);
    expect(codexRunArgs({ settings: { a: undefined } })).toEqual([]);
  });

  it("writes the model, the effort, and each leaf of the settings", () => {
    expect(
      codexRunArgs({
        model: "gpt-5-codex",
        effort: "low",
        settings: { tools: { web_search: false, n: 2 }, x: [1.5, "a"] },
      }),
    ).toEqual([
      "-m",
      "gpt-5-codex",
      "-c",
      'model_reasoning_effort="low"',
      "--strict-config",
      "-c",
      "tools.web_search=false",
      "-c",
      "tools.n=2",
      "-c",
      'x=[1.5, "a"]',
    ]);
  });

  it("writes a table with a key that is not bare whole, under its parent", () => {
    // Guards: codex splits the -c key on dots, so "a.b" in the key would name another table.
    expect(
      settingsArgs({ mcp_servers: { "a.b": { command: "x" }, c: {} } }),
    ).toEqual([
      "--strict-config",
      "-c",
      'mcp_servers={"a.b" = {command = "x"}, c = {}}',
    ]);
  });
});

describe("codexRunArgs: awkward values", () => {
  it.each([
    AWKWARD,
    "",
    "true",
    "3",
    "{a=1}",
    -0.25,
    1e-7,
    0,
    true,
    [],
    [["a"], [{ "k ey": "v" }]],
    { "": 1, é: { b: AWKWARD } },
  ])("a TOML reader gets %j back", (value) => {
    // Guards (P0): codex takes a value that is not TOML as a plain string, silently.
    const assigned = settingsArgs({ k: value }).at(-1) ?? "";
    expect(tomlSettingsCodec.parse(assigned)).toEqual({ k: value });
  });
});

describe("codexRunRefusal", () => {
  const cases: readonly (readonly [string, CodexRunOptions, RegExp])[] = [
    ["null", { settings: { a: { b: null } } }, /settings\.a\.b is null/],
    ["NaN", { settings: { a: [Number.NaN] } }, /settings\.a\[0\] is NaN/],
    ["an integer too large", { settings: { a: 2 ** 60 } }, /settings\.a is/],
    ["a function", { settings: { a: () => 1 } }, /settings\.a is function/],
    ["half a character", { settings: { a: "\ud800" } }, /settings\.a holds/],
    ["a dotted key", { settings: { "a.b": 1 } }, /key "a\.b".*nested record/],
    ["a numeric effort", { effort: 4096 }, /effort 4096 is not one Codex/],
    ["a blank effort", { effort: " " }, /effort " " is not one Codex/],
    [
      "two models",
      { model: "a", settings: { model: "b" } },
      /names model "a" and settings\.model names "b": keep one/,
    ],
    [
      "two efforts",
      { effort: "low", settings: { model_reasoning_effort: "high" } },
      /names effort "low" and settings\.model_reasoning_effort/,
    ],
    // Guards (P0): measured on 0.153.0 and 0.180.0, codex ignores these beside the bypass flag.
    ...(
      [
        ["sandbox_mode", "read-only"],
        ["approval_policy", "on-request"],
        ["sandbox_workspace_write", { network_access: false }],
        ["default_permissions", ":read-only"],
      ] as const
    ).map(([key, value]): readonly [string, CodexRunOptions, RegExp] => [
      key,
      { settings: { [key]: value } },
      new RegExp(`settings\\.${key} would change nothing`),
    ]),
  ];
  it.each(cases)("refuses %s", (_, run, why) => {
    expect(codexRunRefusal(run)).toMatch(why);
    expect(() => codexRunArgs(run)).toThrow(why);
  });

  it("is silent on a run Codex takes, one named twice alike too", () => {
    expect(
      codexRunRefusal({
        model: "a",
        effort: "low",
        settings: { model: "a", model_reasoning_effort: "low" },
      }),
    ).toBeUndefined();
  });
});

describe("codexTestRefusal", () => {
  it.each([
    ["model_provider", { model_provider: "openai" }],
    ["model_providers.mock", { model_providers: { mock: { name: "x" } } }],
    ["features.plugins", { features: { plugins: true } }],
    ["projects", { projects: {} }],
    ["sandbox_mode", { sandbox_mode: "read-only" }],
  ])("refuses %s in both records", (key, settings) => {
    // Guards: testbud's own flag beats each of these, so the test would run without it.
    expect(codexTestRefusal(settings, "settings")).toContain(`settings.${key}`);
    expect(codexTestRefusal(settings, "userSettings")).toContain(
      `userSettings.${key}`,
    );
  });

  it("refuses a model only below the project's config, where the flag beats it", () => {
    expect(codexTestRefusal({ model: "m" }, "userSettings")).toMatch(
      /put model in settings/,
    );
    expect(codexTestRefusal({ model: "m" }, "settings")).toBeUndefined();
    // Guards: silent on correct.
    const fine = { features: { plugins: false }, model_providers: { o: {} } };
    expect(codexTestRefusal(fine, "userSettings")).toBeUndefined();
    expect(codexTestRefusal(undefined, "settings")).toBeUndefined();
  });
});

const RUN: CodexRunOptions = {
  model: "gpt-5-codex",
  effort: "high",
  settings: { model_reasoning_summary: "none" },
};
const scripted = (
  options: HarnessDriverContext["options"],
  mockArgs: readonly string[] = ["-c", "m=1"],
) =>
  buildCodexArgs({
    prompt: "p",
    cwd: "/c",
    runDir: "/r",
    extensions: [],
    options,
    mockArgs,
  });
const SCRIPTED_MODEL = ["-m", "gpt-5-codex"];

describe("both levels", () => {
  it("an eval turn carries the run's arguments before its directory and prompt", () => {
    const args = codexEvalArgs({ task: "p", cwd: "/c", ...RUN });
    expect(args.slice(4)).toEqual([...codexRunArgs(RUN), "-C", "/c", "p"]);
    // Guards: a refused option stops the whole eval, not one trial after another.
    expect(() => codexEvalArgs({ task: "p", cwd: "/c", effort: 3 })).toThrow(
      /codex: effort 3/,
    );
  });

  it("a scripted test carries them before testbud's own, and a model always", () => {
    const { settings } = RUN;
    expect(scripted({ settings }).slice(5)).toEqual([
      ...SCRIPTED_MODEL,
      ...codexRunArgs({ settings }),
      "-c",
      "m=1",
      "p",
    ]);
    const models = (options: HarnessDriverContext["options"]) =>
      scripted(options).filter((a) => a === "-m" || a.startsWith("model="));
    expect(models({})).toEqual(["-m"]);
    // Guards: -m beats -c model=, so the default would hide the model the settings name.
    expect(models({ settings: { model: "x" } })).toEqual(['model="x"']);
    const own = { model_provider: "openai" };
    expect(() => scripted({ settings: own })).toThrow(/testbud's own/);
  });
});

/** One real `codex exec` on the scripted model: how it ended, and the first request it sent. */
async function realRun(run: CodexRunOptions) {
  const home = mkdtempSync(join(tmpdir(), "tb-codex-args-"));
  const bodies: string[] = [];
  const mock = await startCodexMock([{ text: "done" }], {
    onBody: (body) => bodies.push(body),
  });
  try {
    const base = scripted({}, codexMockArgs(mock.url));
    const at = base.indexOf("-m");
    // The run's own arguments, where a scripted test puts the default model.
    const args = [
      ...base.slice(0, at),
      ...codexRunArgs({ model: "gpt-5-codex", ...run }),
      ...base.slice(at + SCRIPTED_MODEL.length),
    ];
    const child = spawn(codexRuntime.agentBinary, args, {
      cwd: home,
      env: {
        PATH: process.env["PATH"],
        HOME: home,
        CODEX_HOME: home,
        ...codexMockEnv(),
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += String(d)));
    const code = await new Promise((done) => child.on("close", done));
    const sent: unknown = JSON.parse(bodies[0] ?? "null");
    return { code, stderr, sent };
  } finally {
    await mock.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}

const realCodex = testWithBinary(codexRuntime.agentBinary);

realCodex(
  "the real codex sends the model, the effort and an awkward setting as written",
  async () => {
    const { code, stderr, sent } = await realRun({
      ...RUN,
      settings: { ...RUN.settings, developer_instructions: AWKWARD },
    });
    expect(code, stderr).toBe(0);
    // Guards (P0): a result names the model and effort the run used.
    expect(sent).toMatchObject({
      model: "gpt-5-codex",
      reasoning: { effort: "high" },
    });
    // Guards: the TOML we write is the TOML codex reads.
    expect(JSON.stringify(sent)).toContain(
      JSON.stringify(AWKWARD).slice(1, -1),
    );
  },
  60_000,
);

realCodex(
  "the real codex refuses a setting it does not know",
  async () => {
    const { code, stderr, sent } = await realRun({ settings: { nope: 1 } });
    // Guards (P0): without --strict-config 0.153 ran as if the key were not there.
    expect(code).toBe(1);
    expect(sent).toBeNull();
    expect(stderr).toMatch(/unknown configuration field `nope`/);
  },
  60_000,
);
