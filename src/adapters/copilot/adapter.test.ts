/**
 * The Copilot adapter against the public conformance kit and a sample
 * repository, and the facts of its layout that a reader could get wrong.
 */
import { describe, expect, it } from "vitest";

import { cleanupTmpDir } from "../../core/test-utils.js";
import { assertAdapterConformance } from "../../adapter-conformance.js";
import { conformance, layouts } from "../../entries/harness/kit.js";
import {
  readBy,
  repoOnDisk,
  scanUnder,
  skillText,
} from "../../testing/shared-repo.test-support.js";
import type { ScanReport } from "../../scan.js";
import { copilotAdapter } from "./adapter.js";
import { copilotLayout } from "./layout.js";
import { copilotMcpNames } from "./mcp-names.js";

function scanOf(files: Readonly<Record<string, string>>): ScanReport {
  const dir = repoOnDisk({ files });
  try {
    return scanUnder(dir, [readBy(copilotAdapter)]);
  } finally {
    cleanupTmpDir(dir);
  }
}

const SAMPLE = {
  ".github/copilot-instructions.md": "# Rules\n\nRun the tests.\n",
  ".github/instructions/ts.instructions.md":
    '---\napplyTo: "**/*.ts"\n---\nUse const.\n',
  ".github/instructions/all.instructions.md": "Always be brief.\n",
  ".github/skills/deploy/SKILL.md": skillText("deploy"),
  ".agents/skills/shared/SKILL.md": skillText("shared"),
  ".github/agents/reviewer.agent.md":
    "---\nname: reviewer\ndescription: Reviews a change before it is merged\ntools: [read, search]\n---\nReview.\n",
  ".github/hooks/guard.json": JSON.stringify({
    version: 1,
    hooks: { preToolUse: [{ type: "command", command: "node guard.mjs" }] },
  }),
  ".github/mcp.json": JSON.stringify({
    mcpServers: { docs: { command: "docs-mcp" } },
  }),
  ".github/copilot/settings.json": "{}",
  ".github/workflows/ci.yml": "on: push\n",
} as const;

describe("the Copilot adapter", () => {
  it("passes the kit's conformance", () => {
    expect(() => {
      assertAdapterConformance(copilotAdapter);
      conformance.assertLoadsHooks(copilotAdapter);
    }).not.toThrow();
  });

  it("claims its own files, and nothing else under .github", () => {
    const claims = (p: string) => layouts.claims(copilotLayout, p);
    expect(claims(".github/skills/deploy/SKILL.md")).toBe(true);
    expect(claims(".github/workflows/ci.yml")).toBe(false);
    expect(claims(".github/ISSUE_TEMPLATE/bug.md")).toBe(false);
  });

  it("is chosen by its own files, not by a workflow", () => {
    const seen = (paths: readonly string[]) =>
      copilotAdapter.detect((p) => paths.includes(p)).specificity;
    expect(seen([".github/copilot-instructions.md"])).toBeGreaterThan(0);
    expect(seen([".github/copilot/settings.json"])).toBeGreaterThan(0);
    expect(seen([".github/workflows/ci.yml", "AGENTS.md"])).toBe(0);
  });
});

describe("a scan of a repository written for Copilot", () => {
  it("finds the skills, the agent and the MCP servers", () => {
    const report = scanOf(SAMPLE);
    expect(report.skills.map((s) => s.name)).toContain("deploy");
    expect(report.agents.map((a) => a.path)).toEqual([
      ".github/agents/reviewer.agent.md",
    ]);
    expect(report.agents[0]?.toolIssues).toEqual([]);
    expect(report.mcp).toBe(true);
  });
});

describe("the instruction chain", () => {
  const chainOf = (files: Readonly<Record<string, string>>) =>
    copilotLayout.instructionChain(files);

  it("loads every root file together, and a rule that names no paths", () => {
    const { loaded, unloaded } = chainOf({ ...SAMPLE, "AGENTS.md": "x" });
    expect(loaded.map((l) => l.path)).toEqual([
      ".github/copilot-instructions.md",
      "AGENTS.md",
      ".github/instructions/all.instructions.md",
    ]);
    expect(unloaded).toEqual([
      {
        path: ".github/instructions/ts.instructions.md",
        role: "rule",
        scope: "repo",
        reason: { kind: "on-demand", when: "path-scoped" },
      },
    ]);
  });

  it("resolves an import from the file that writes it", () => {
    const { loaded, imports } = chainOf({
      ".github/copilot-instructions.md": "@style.md\n@../secret.md\nsee @x\n",
      ".github/style.md": "s",
    });
    expect(imports.map((i) => i.path)).toEqual([".github/style.md"]);
    expect(loaded.at(-1)).toMatchObject({
      path: ".github/style.md",
      role: "import",
    });
  });
});

describe("Copilot's two spellings of an MCP tool", () => {
  const servers = ["my docs", "my"];
  it.each([
    ["model", "my-docs-search"],
    ["config", "my docs/search"],
  ] as const)("round-trips the %s one", (place, token) => {
    const ref = { server: "my docs", tool: "search" };
    expect(copilotMcpNames.name({ ...ref, place })).toBe(token);
    expect(copilotMcpNames.read({ token, servers, place })).toEqual({
      kind: "mcp",
      ...ref,
    });
  });

  it("reads `server/*` as every tool, and an editor extension as unknown", () => {
    const read = (token: string) =>
      copilotMcpNames.read({ token, servers, place: "config" });
    expect(read("docs/*")).toEqual({ kind: "mcp", server: "docs", tool: null });
    expect(read("acme.azure/tool")).toEqual({ kind: "unknown" });
    expect(read("execute")).toEqual({ kind: "not-mcp" });
  });

  it("does not guess the server of a name none declares", () => {
    expect(
      copilotMcpNames.read({ token: "web-fetch", servers: [], place: "model" }),
    ).toEqual({ kind: "unknown" });
  });
});
