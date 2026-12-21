/**
 * A Codex run installs only a plugin's skills, so a plugin holding a part it
 * would drop is refused before the run, never measured as if whole.
 */
import { afterEach, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  codexDroppedParts,
  refuseCodexPluginParts,
} from "./plugin-parts.io.js";

const made: string[] = [];
afterEach(() => {
  made.splice(0).forEach((d) => {
    rmSync(d, { recursive: true });
  });
});

/** A plugin dir holding `entries` (a name ending in `/` is a directory). */
function pluginWith(entries: readonly string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "tb-codex-parts-"));
  made.push(dir);
  mkdirSync(join(dir, "skills", "greet"), { recursive: true });
  writeFileSync(
    join(dir, "skills", "greet", "SKILL.md"),
    "---\nname: greet\n---\n",
  );
  for (const e of entries) {
    if (e.endsWith("/")) mkdirSync(join(dir, e), { recursive: true });
    else writeFileSync(join(dir, e), "{}");
  }
  return dir;
}

it("passes a plugin of skills only, and names each part a run would drop", () => {
  const skillsOnly = pluginWith(["README.md"]);
  const whole = pluginWith(["hooks/", "agents/", "commands/", ".mcp.json"]);
  // Guards: a skills-only plugin, the shape Codex installs, is never refused.
  expect(() => {
    refuseCodexPluginParts([skillsOnly]);
  }).not.toThrow();
  expect(codexDroppedParts(whole)).toEqual([
    "hooks",
    "agents",
    "commands",
    ".mcp.json",
  ]);
  // Guards: a plugin with hooks ran on Codex as if whole, the hooks silently gone.
  expect(() => {
    refuseCodexPluginParts([skillsOnly, whole]);
  }).toThrow(
    /holds hooks, agents, commands, \.mcp\.json, which the Codex adapter cannot install/,
  );
});
