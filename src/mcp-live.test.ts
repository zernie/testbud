/**
 * Live MCP tool resolution: it starts the servers a plugin declares and names a
 * referenced tool the live server does not have; with no declared server it
 * starts nothing. The server is the repository's fixture, run by this Node;
 * every registered harness with a subagent folder is checked.
 */
import { describe, expect, it, test } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { ADAPTERS } from "./adapter-registry.js";
import { projectHome, settingsFiles } from "./core/layout-lists.js";
import { mapView } from "./core/map-view.js";
import { settingsCodecs } from "./core/settings-codec.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import type { PluginLayout } from "./core/layout.js";
import { diskView } from "./host/disk-view.io.js";
import {
  formatMcpContractReport,
  formatMcpMarksReport,
  serverConfigs,
  verifyLiveMcpMarks,
  verifyLiveMcpTools,
} from "./mcp-live.js";

import { THREE } from "./third-harness.test-support.js";
import { declaring } from "./testing/two-sources.test-support.js";
import { scanOne } from "./testing/scan-one.test-support.js";

function write(dir: string, rel: string, content: string): void {
  const abs = join(dir, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, content);
}

// __dirname is dist/ at runtime; the fixture server lives at the repo root.
const FIXTURE = join(
  import.meta.dirname,
  "../examples/harness/fixture-mcp-server.mjs",
);

/** The `probe` subagent's file in the layout's agent folder. */
function agentFile(layout: PluginLayout): string {
  return `${projectHome(layout, "agent") ?? ""}/probe.md`;
}

/** Live resolution checks the tools an agent declares: only a harness with subagents has any. */
const WITH_AGENTS = ADAPTERS.filter(
  (a) => projectHome(a.layout, "agent") !== null,
);

test("some registered harness has subagents to check", () => {
  // Guards: the loop below runs at least once, so its cases cannot pass by running none.
  assert.ok(WITH_AGENTS.length > 0);
});

for (const adapter of WITH_AGENTS) {
  test(`${adapter.name}: verifyLiveMcpTools: flags a tool absent from the live server (with a did-you-mean)`, async () => {
    const dir = makeTmpDir("scan-verify-mcp");
    // Declare the fixture server (exposes echo, add) and an agent that references a
    // real tool (echo) plus a typo (ekho) — the static check passes the server, only
    // a live tools/list catches the missing tool.
    write(
      dir,
      ".mcp.json",
      JSON.stringify({
        mcpServers: { fixture: { command: process.execPath, args: [FIXTURE] } },
      }),
    );
    write(
      dir,
      agentFile(adapter.layout),
      "---\nname: probe\ndescription: Probes the server\ntools: Read, mcp__fixture__echo, mcp__fixture__ekho\n---\nbody\n",
    );
    const report = scanOne(diskView(dir), adapter);
    const errs = await verifyLiveMcpTools(diskView(dir), report, {
      layout: adapter.layout,
      dialect: adapter.dialect,
    });
    assert.equal(errs.length, 1);
    assert.equal(errs[0].reason, "tool-missing");
    assert.equal(errs[0].toolName, "ekho");
    assert.ok(errs[0].suggestions.includes("echo"));
    // The human-readable report names the issue.
    assert.match(formatMcpContractReport(errs), /1 issue/);
    cleanupTmpDir(dir);
  });

  test(`${adapter.name}: verifyLiveMcpTools: no declared servers → nothing started, no errors`, async () => {
    const dir = makeTmpDir("scan-verify-mcp-none");
    // An agent references an undeclared server — the live check has no config to
    // start it, so it's the static verifyMcpToolServers' job, not this tier's.
    write(
      dir,
      agentFile(adapter.layout),
      "---\nname: probe\ndescription: Probes a ghost\ntools: mcp__ghost__whatever\n---\nbody\n",
    );
    const report = scanOne(diskView(dir), adapter);
    const errs = await verifyLiveMcpTools(diskView(dir), report, {
      layout: adapter.layout,
      dialect: adapter.dialect,
    });
    assert.deepEqual(errs, []);
    assert.match(formatMcpContractReport(errs), /resolves/);
    cleanupTmpDir(dir);
  });

  test(`${adapter.name}: verifyLiveMcpTools: a server entry with no command is unreachable`, async () => {
    const dir = makeTmpDir("scan-verify-mcp-broken");
    write(
      dir,
      ".mcp.json",
      JSON.stringify({ mcpServers: { broken: { args: ["x"] } } }),
    );
    write(
      dir,
      agentFile(adapter.layout),
      "---\nname: probe\ndescription: Probes a broken server\ntools: mcp__broken__echo\n---\nbody\n",
    );
    const report = scanOne(diskView(dir), adapter);
    const errs = await verifyLiveMcpTools(diskView(dir), report, adapter);
    cleanupTmpDir(dir);
    // Guards: a declared server that cannot be started is reported, never dropped from the check.
    assert.deepEqual(
      errs.map((e) => [e.server, e.reason]),
      [["broken", "server-unreachable"]],
    );
  });
}

test("serverConfigs starts a stdio entry and nothing else", () => {
  const configs = serverConfigs({
    local: { kind: "stdio", config: { command: "node", args: ["s.js"] } },
    remote: { kind: "remote", url: "https://x" },
    broken: { kind: "unstartable", why: "bad-launch-field" },
    changed: { kind: "override" },
  });
  // Guards: a stdio entry is started with its own parsed config.
  assert.deepEqual(configs.local, { command: "node", args: ["s.js"] });
  // Guards: a remote or unstartable entry keeps its name and starts nothing,
  // so it is reported as unreachable, as before.
  assert.deepEqual(
    [configs.remote, configs.broken],
    [{ command: "" }, { command: "" }],
  );
  // Guards: how an override starts is not in this repository, so it is not tried.
  assert.ok(!("changed" in configs));
});

/** `mcp-refs` on for every file. */
const ON = (): boolean => true;

/** Every adapter that reads servers from `.mcp.json`. */
const WITH_MCP_JSON = ADAPTERS.filter((a) =>
  a.layout.mcpFiles.some((f) => f.path === ".mcp.json"),
);

for (const adapter of WITH_MCP_JSON) {
  test(`${adapter.name}: verifyLiveMcpMarks: names the mark whose tool the live server lacks`, async () => {
    const dir = makeTmpDir("live-mcp-marks");
    write(
      dir,
      ".mcp.json",
      JSON.stringify({
        mcpServers: { fixture: { command: process.execPath, args: [FIXTURE] } },
      }),
    );
    const file = adapter.layout.instructionFile;
    write(
      dir,
      file,
      "# P\n\nUse `testbud:mcp fixture#echo` and `testbud:mcp fixture#ekho`.\n",
    );
    const got = await verifyLiveMcpMarks(
      diskView(dir),
      { files: [file], ruleOn: ON },
      { layouts: [adapter.layout] },
    );
    cleanupTmpDir(dir);
    // Guards: the live half of mcp-refs (what lint leaves unchecked) catches a missing tool.
    assert.deepEqual(
      got.flatMap((f) => f.errors.map((e) => [f.file, e.tool, e.reason])),
      [[file, "ekho", "tool-missing"]],
    );
    // Guards: the report locates the finding by file and line.
    assert.match(formatMcpMarksReport(got), new RegExp(`${file}:3`));
  });

  test(`${adapter.name}: verifyLiveMcpMarks: no MCP config → nothing started, nothing reported`, async () => {
    const dir = makeTmpDir("live-mcp-marks-none");
    const file = adapter.layout.instructionFile;
    write(dir, file, "# P\n\nUse `testbud:mcp fixture#echo`.\n");
    const got = await verifyLiveMcpMarks(
      diskView(dir),
      { files: [file], ruleOn: ON },
      { layouts: [adapter.layout] },
    );
    cleanupTmpDir(dir);
    // Guards: with no declared server there is nothing to start.
    assert.deepEqual(got, []);
    assert.match(formatMcpMarksReport(got), /resolves/);
  });

  test(`${adapter.name}: verifyLiveMcpMarks: a file the rule is off for is not read and starts nothing`, async () => {
    const dir = makeTmpDir("live-mcp-marks-off");
    const marker = join(dir, "SPAWNED");
    write(
      dir,
      ".mcp.json",
      JSON.stringify({
        mcpServers: {
          gh: {
            command: process.execPath,
            args: [
              "-e",
              `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`,
            ],
          },
        },
      }),
    );
    const file = adapter.layout.instructionFile;
    write(dir, file, "# P\n\nUse `testbud:mcp gh#search`.\n");
    const got = await verifyLiveMcpMarks(
      diskView(dir),
      { files: [file], ruleOn: () => false },
      { layouts: [adapter.layout] },
    );
    const spawned = existsSync(marker);
    cleanupTmpDir(dir);
    // Guards: `mcp-refs` off means the marks are not read, so no server starts.
    assert.equal(spawned, false);
    assert.deepEqual(got, []);
  });

  test(`${adapter.name}: verifyLiveMcpMarks: files naming one server start it one at a time`, async () => {
    const dir = makeTmpDir("live-mcp-marks-serial");
    const lock = join(dir, "RUNNING");
    // A server that cannot run twice: it refuses to start while the pid in
    // `lock` is alive, else records its own pid and becomes the fixture server.
    const once = [
      'const fs = require("node:fs");',
      `const lock = ${JSON.stringify(lock)};`,
      "try { process.kill(Number(fs.readFileSync(lock, 'utf-8')), 0); process.exit(1); } catch {}",
      "fs.writeFileSync(lock, String(process.pid));",
      `import(${JSON.stringify(pathToFileURL(FIXTURE).href)});`,
    ].join("\n");
    write(
      dir,
      ".mcp.json",
      JSON.stringify({
        mcpServers: {
          fixture: { command: process.execPath, args: ["-e", once] },
        },
      }),
    );
    const files = ["a.md", "b.md", "c.md"];
    for (const f of files) write(dir, f, "Use `testbud:mcp fixture#echo`.\n");
    const got = await verifyLiveMcpMarks(
      diskView(dir),
      { files, ruleOn: ON },
      { layouts: [adapter.layout] },
    );
    cleanupTmpDir(dir);
    // Guards: concurrent starts would make all but one copy read as unreachable.
    assert.deepEqual(got, []);
  });
}

describe("verifyLiveMcpMarks over several harnesses", () => {
  const LAYOUTS: readonly PluginLayout[] = THREE.map(({ layout, name }) => ({
    ...layout,
    mcpFiles: [
      {
        path: `${name}.mcp.json`,
        codec: settingsCodecs.json,
        key: ["mcpServers"],
      },
    ],
  }));
  const server = { command: process.execPath, args: [FIXTURE] };
  const declares = (name: string): string =>
    JSON.stringify({ mcpServers: { [name]: server } });
  const check = (files: Readonly<Record<string, string>>) =>
    verifyLiveMcpMarks(
      mapView(files, "/r"),
      { files: ["RULES.md"], ruleOn: ON },
      { layouts: LAYOUTS },
    );
  /** Each harness declares a server of its own: `s0`, `s1`, `s2`. */
  const OWN = Object.fromEntries(
    LAYOUTS.map((l, i) => [l.mcpFiles[0].path, declares(`s${String(i)}`)]),
  );

  // Guards: a server one harness declares is not "undeclared" for the others.
  it.each(["s0", "s1", "s2"])("a mark on %s resolves", async (name) => {
    const text = `Use \`testbud:mcp ${name}#echo\`.\n`;
    expect(await check({ ...OWN, "RULES.md": text })).toEqual([]);
  });

  // Guards: a mark written twice on a line is not counted as two harnesses refusing it.
  it("a mark repeated on one line resolves", async () => {
    const text =
      "`testbud:mcp s0#echo` `testbud:mcp s0#echo` `testbud:mcp s0#echo`\n";
    expect(await check({ ...OWN, "RULES.md": text })).toEqual([]);
  });

  // Guards: one line per broken mark, with the reason of the harness that has the server.
  it("a tool no server has is said once", async () => {
    const text = "Use `testbud:mcp s1#ekho` and `testbud:mcp ghost#echo`.\n";
    const got = await check({ ...OWN, "RULES.md": text });
    expect(
      got.flatMap((f) => f.errors.map((e) => [e.server, e.reason])),
    ).toEqual([
      ["s1", "tool-missing"],
      ["ghost", "server-undeclared"],
    ]);
  });

  // Guards: an unreadable config may declare the server, so nothing is called undeclared.
  it("a config that does not parse leaves the marks to lint", async () => {
    const files = { ...OWN, [LAYOUTS[0].mcpFiles[0].path]: "{" };
    const text = "Use `testbud:mcp s0#echo`.\n";
    expect(await check({ ...files, "RULES.md": text })).toEqual([]);
  });
});

/** Every settings file a harness reads servers from. */
const OVERRIDING = ADAPTERS.flatMap(({ name, layout }) =>
  layout.mcpFiles
    .filter((f) => settingsFiles(layout).some((s) => s.path === f.path))
    .map((file) => ({ name, layout, file, path: file.path })),
);

test("some harness reads servers from its settings", () => {
  // Guards: the cases below run at least once.
  assert.ok(OVERRIDING.length > 0);
});

test.each(OVERRIDING)(
  "$name: a mark of a server $path only overrides is left alone",
  async ({ layout, file }) => {
    const files = {
      ...declaring(file, { db: { enabled: false } }),
      "RULES.md": "Use `testbud:mcp db#query`.\n",
    };
    const got = await verifyLiveMcpMarks(
      mapView(files, "/r"),
      { files: ["RULES.md"], ruleOn: ON },
      { layouts: [layout] },
    );
    // Guards: a server the user's own settings start is not called undeclared
    // or unreachable because the project's settings only change it.
    expect(got).toEqual([]);
  },
);
