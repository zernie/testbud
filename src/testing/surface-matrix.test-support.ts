/**
 * The rows of "What's covered today" in `docs/harness-testing.md`, and what
 * proves each harness's Test cell.
 *
 * THE TYPE HOLDS THE TABLE. {@link LAYOUT_ROWS} names a row (or says why there
 * is none) for every field of `PluginLayout`, so a surface an adapter can newly
 * declare does not compile until it has a row. Each adapter's proofs are a
 * `Record` over {@link SurfaceRow}, so a new row does not compile until every
 * harness says what it does there. `describeSurfaces` then runs the proofs and
 * reads the doc: a cell that says more or less than its proof is a failure.
 *
 * WHAT IT CANNOT SEE: a surface the harness has and our layout does not
 * declare (a new kind of file in a Claude Code release), and the Eval cells,
 * which need a real model.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { coerce, gte } from "semver";
import { describe, expect } from "vitest";

import type { PluginLayout } from "../core/layout.js";
import { htmlBlockTokens } from "../core/markdown.js";
import { probeBinary, testWithBinary } from "./binaries.test-support.js";

const ROOT = resolve(import.meta.dirname, "..", "..");
const DOC = "docs/harness-testing.md";
const HEADING = "What's covered today";

/** Every row: its id, and the first words of its cell in the table. */
export const SURFACE_ROWS = {
  hooks: "Hooks: Bash",
  editHooks: "Hooks: Edit",
  quietHooks: "Hooks: PreCompact",
  instructions: "Instruction file",
  folderInstructions: "Folder, local and imported",
  scopedRules: "Path-scoped rules",
  skills: "Skills",
  subagents: "Subagents",
  subagentMemory: "Subagent memory",
  outputStyles: "Output styles",
  commands: "Slash commands",
  mcp: "MCP servers",
  mods: "Mods",
  workflows: "Workflows",
  settings: "Settings",
  bin: "Plugin executables",
  lsp: "LSP servers",
} as const;

export type SurfaceRow = keyof typeof SURFACE_ROWS;

/** A layout field that is no surface of its own, and why. */
interface NoRow {
  readonly noRow: string;
}

const noRow = (why: string): NoRow => ({ noRow: why });

/** The row, or rows, each field an adapter declares is covered by. */
export const LAYOUT_ROWS = {
  name: noRow("an identifier"),
  manifestPath: noRow("the list of the other surfaces"),
  marketplacePath: noRow("where plugins are found, not what a session loads"),
  hooksConventionPath: ["hooks", "mods"],
  settingsPath: ["settings"],
  settings: ["settings"],
  hookFiles: ["hooks", "mods"],
  manifests: noRow("the list of the other surfaces"),
  marketplaces: noRow("where plugins are found, not what a session loads"),
  legacySettings: noRow("how the settings file is parsed"),
  instructionFile: ["instructions"],
  instructionChain: ["folderInstructions"],
  owns: noRow("which files say a repository is this harness's"),
  folderInstructionFiles: ["folderInstructions"],
  surfaces: ["skills", "subagents", "commands"],
  legacySurfaces: ["skills", "subagents", "commands"],
  manifestSurfaces: noRow("another place the same surfaces are listed"),
  lspServers: ["lsp"],
  userSurfaceRoot: noRow("a second home of the same surfaces"),
  rules: ["scopedRules"],
  rulesDir: ["scopedRules"],
  outputStyles: ["outputStyles"],
  skillDiscovery: noRow("how skills are found"),
  settingsLocalInfix: noRow("a second settings file"),
  experimental_redirectTargets: noRow("how a file points at another"),
  hookScriptsDir: noRow("where hook scripts live"),
  pluginRootTokens: noRow("path tokens"),
  pluginRootToken: noRow("a path token"),
  projectRootTokens: noRow("path tokens"),
  hookFailureWiring: noRow("how a hook's failure is wired"),
  initRows: noRow("what init writes"),
  mcpFiles: ["mcp"],
  mcpConfigFile: ["mcp"],
  mcpFileSyntax: noRow("how the MCP file is parsed"),
  mcpManifestKey: ["mcp"],
} as const satisfies Record<keyof PluginLayout, readonly SurfaceRow[] | NoRow>;

/** The marks a Test cell can open with. */
export type Mark = "✅" | "🟡" | "🔴" | "n/a";

/** A run on the real binary with a scripted model, and what its trace must show. */
interface Run {
  readonly run: () => Promise<{ readonly cleanup?: () => unknown }>;
  /** Text that is in the trace only when the surface was loaded. */
  readonly shows: string;
}

/**
 * What stands behind one harness's Test cell.
 *
 * - `run`: the run proves it here. With `since`, the harness loads the surface
 *   from that version on: the cell names it, and on an older binary the run
 *   must NOT show the text.
 * - `file`: another test file proves it; the file must exist.
 * - `gap`: it does not work, and the cell links the issue. With a `run`, the
 *   run must still NOT show the text: the day it does, the cell is out of date.
 * - `untried`: nobody has run it; the cell says so and links the issue.
 * - `absent`: the harness has no such surface.
 */
export type SurfaceProof =
  | ({
      readonly kind: "run";
      readonly mark: "✅" | "🟡";
      readonly since?: string;
    } & Run)
  | {
      readonly kind: "file";
      readonly mark: "✅" | "🟡" | "n/a";
      readonly file: string;
    }
  | ({ readonly kind: "gap"; readonly issue: number } & Partial<Run>)
  | { readonly kind: "untried"; readonly issue: number }
  | { readonly kind: "absent" };

/** What the cell must open with. */
function markOf(proof: SurfaceProof): Mark {
  switch (proof.kind) {
    case "run":
    case "file":
      return proof.mark;
    case "gap":
    case "untried":
      return "🔴";
    case "absent":
      return "n/a";
  }
}

/** The words the cell must hold beside its mark. */
function wordsOf(proof: SurfaceProof): string {
  switch (proof.kind) {
    case "gap":
      return `#${proof.issue}`;
    case "untried":
      return `not tried #${proof.issue}`;
    case "absent":
      return "no such surface";
    case "run":
      return proof.since ?? "";
    case "file":
      return "";
  }
}

/** Whether the run on this `binary` must show the surface's text. */
function mustShow(proof: SurfaceProof, binary: string): boolean {
  if (proof.kind !== "run") return false;
  if (proof.since === undefined) return true;
  const probe = probeBinary(binary);
  const version = probe.kind === "answers" ? coerce(probe.version) : null;
  if (version === null) throw new Error(`${binary}: no version to compare`);
  return gte(version, proof.since);
}

/** The table under the heading: its header, then each row, as plain text cells. */
export function surfaceTable(): readonly (readonly string[])[] {
  const tokens = htmlBlockTokens(readFileSync(join(ROOT, DOC), "utf8"));
  const at = tokens.findIndex(
    (t, i) =>
      t.type === "inline" &&
      t.content === HEADING &&
      tokens[i - 1]?.type === "heading_open",
  );
  const open = tokens.findIndex((t, i) => i > at && t.type === "table_open");
  const close = tokens.findIndex(
    (t, i) => i > open && t.type === "table_close",
  );
  if (at < 0 || open < 0)
    throw new Error(`${DOC}: no table under "${HEADING}"`);
  return tokens
    .slice(open, close)
    .reduce<readonly (readonly string[])[]>((rows, t) => {
      if (t.type === "tr_open") return [...rows, []];
      if (t.type !== "inline") return rows;
      const text = (t.children ?? []).map((c) => c.content).join("");
      return [...rows.slice(0, -1), [...(rows.at(-1) ?? []), text]];
    }, []);
}

/** The cell of `row` under the column headed `column`. */
function cellOf(row: SurfaceRow, column: string): string {
  const [header = [], ...body] = surfaceTable();
  const at = header.indexOf(column);
  const line = body.find((cells) => cells[0]?.startsWith(SURFACE_ROWS[row]));
  const cell = at < 0 ? undefined : line?.[at];
  if (cell === undefined)
    throw new Error(`${DOC}: no cell for "${SURFACE_ROWS[row]}" × "${column}"`);
  return cell;
}

const rowsOf = (proofs: Readonly<Record<SurfaceRow, SurfaceProof>>) =>
  Object.keys(SURFACE_ROWS)
    .filter((k): k is SurfaceRow => k in proofs)
    .map((row) => [row, proofs[row]] as const);

/** Runs every proof of one harness and holds its column of the table to them. */
export function describeSurfaces(
  harness: { readonly title: string; readonly binary: string },
  proofs: Readonly<Record<SurfaceRow, SurfaceProof>>,
): void {
  const it = testWithBinary(harness.binary);
  describe.concurrent(`${harness.title}: what a test covers`, () => {
    for (const [row, proof] of rowsOf(proofs)) {
      it(`${row}: ${proof.kind}`, { timeout: 120_000 }, async () => {
        const cell = cellOf(row, `${harness.title}: test`);
        expect(cell.startsWith(markOf(proof)), `${DOC}: "${cell}"`).toBe(true);
        expect(cell).toContain(wordsOf(proof));
        if (proof.kind === "file")
          expect(existsSync(join(ROOT, proof.file)), proof.file).toBe(true);
        if (!("run" in proof) || proof.run === undefined) return;
        const trace = await proof.run();
        await trace.cleanup?.();
        const said = JSON.stringify(trace);
        // The end of the trace holds what the tools answered.
        expect(said.includes(proof.shows ?? ""), said.slice(-4000)).toBe(
          mustShow(proof, harness.binary),
        );
      });
    }
  });
}
