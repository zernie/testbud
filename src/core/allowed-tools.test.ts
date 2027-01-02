/**
 * `resolveAllowedTools`: each `allowed-tools:` entry of a SKILL.md resolves to
 * one of three facts against the dialect's catalog (known, MCP, unknown with
 * its nearest real name), and a harness that ignores the key yields none.
 * Which of those is a defect is judged in `./skill-allowed-tools.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { ADAPTERS } from "../adapter-registry.js";
import { resolveAllowedTools } from "./allowed-tools.js";
import type { HarnessDialect } from "./dialect.js";
import { MARKDOWN } from "./markdown-surfaces.js";
import { joinedMcpNames } from "./mcp-names.js";
import { skillToolVocabulary } from "./tool-contract.js";

const KEY = "allowed-tools";

/** A SKILL.md whose frontmatter carries `allowed-tools:` as written. */
function skill(allowed: string): string {
  return `---\nname: s\ndescription: A skill under test.\n${KEY}: ${allowed}\n---\n`;
}

const resolvedIn = (md: string, dialect: HarnessDialect) =>
  resolveAllowedTools(MARKDOWN.skill(md, dialect).allowedTools ?? [], dialect);

/** One expected resolved entry, with the raw text and the catalog's fact. */
const entry = (tool: string, raw: string, resolution: unknown) => ({
  tool,
  raw,
  resolution,
});

const READERS = ADAPTERS.filter((a) =>
  a.dialect.skillFrontmatterKeys.includes(KEY),
);
const IGNORERS = ADAPTERS.filter(
  (a) => !a.dialect.skillFrontmatterKeys.includes(KEY),
);

describe("resolveAllowedTools", () => {
  it("resolves a real tool, an MCP tool and an unknown name", () => {
    // Guards: at least one shipped harness reads the key, so the cases run.
    expect(READERS.length).toBeGreaterThan(0);
    for (const { name, dialect } of READERS) {
      const real = skillToolVocabulary(dialect).terms[0]?.name ?? "";
      const md = skill(`${real}(x *), mcp__srv__do, Zzzzzzzzzz`);
      // Guards: each entry keeps its base name and gets the fact the catalog gives it.
      expect(resolvedIn(md, dialect), name).toEqual([
        entry(real, `${real}(x *)`, { kind: "known" }),
        entry("mcp__srv__do", "mcp__srv__do", { kind: "mcp" }),
        entry("Zzzzzzzzzz", "Zzzzzzzzzz", { kind: "unknown", nearest: null }),
      ]);
    }
  });

  it("an unknown name one edit from a real tool carries that tool", () => {
    for (const { name, dialect } of READERS) {
      const real = skillToolVocabulary(dialect).terms[0]?.name ?? "";
      const slip = `${real[0]}${real[1] === "q" ? "x" : "q"}${real.slice(2)}`;
      // Guards: the nearest name is the fact a typo check reads.
      expect(resolvedIn(skill(slip), dialect), name).toEqual([
        entry(slip, slip, { kind: "unknown", nearest: real }),
      ]);
    }
  });

  it("a harness that ignores the key resolves no entries", () => {
    // Guards: at least one shipped harness ignores the key, so the case is real.
    expect(IGNORERS.length).toBeGreaterThan(0);
    for (const { name, dialect } of IGNORERS) {
      // Guards: a field the harness does not read holds nothing it acts on.
      expect(resolvedIn(skill("Bash, Bsh"), dialect), name).toEqual([]);
    }
  });

  it("an entry with no tool name before its restriction is dropped", () => {
    for (const { name, dialect } of READERS) {
      // Guards: `(x *)` names no tool, so it resolves to nothing rather than an unknown "".
      expect(
        resolveAllowedTools(
          MARKDOWN.skill(skill("(x *)"), dialect).allowedTools ?? [],
          dialect,
        ),
        name,
      ).toEqual([]);
    }
  });

  it("a skill without the key resolves no entries", () => {
    const bare = "---\nname: s\ndescription: A skill under test.\n---\n";
    for (const { name, dialect } of READERS) {
      // Guards: an absent list is an empty list, not an error.
      expect(resolvedIn(bare, dialect), name).toEqual([]);
    }
  });
});

describe("a retired tool name in allowed-tools (#1099)", () => {
  const exercised = ADAPTERS.filter(
    (a) =>
      (a.dialect.subagentToolVocabulary?.retired ?? []).length > 0 &&
      a.dialect.skillFrontmatterKeys.includes("allowed-tools"),
  );
  it("is exercised on at least one adapter", () => {
    // Guards: a filter that keeps nothing would make the cases below vacuous.
    expect(exercised.length).toBeGreaterThan(0);
  });
  for (const a of exercised)
    for (const { name } of a.dialect.subagentToolVocabulary?.retired ?? [])
      it(`${a.dialect.name}: ${name} resolves as retired, not as a typo`, () => {
        const md = `---\nname: s\ndescription: d\nallowed-tools: Read, ${name}\n---\nbody\n`;
        // Guards: `LS` was offered "did you mean LSP?" as a one-edit typo.
        expect(
          resolveAllowedTools(
            MARKDOWN.skill(md, a.dialect).allowedTools ?? [],
            a.dialect,
          ),
        ).toContainEqual(entry(name, name, { kind: "retired" }));
      });
});

describe("resolveAllowedTools without a prefix on MCP names", () => {
  it("a name that may be an MCP tool has no nearest name", () => {
    for (const { name, dialect } of READERS) {
      const real = skillToolVocabulary(dialect).terms[0]?.name ?? "";
      const bare = { ...dialect, mcpTool: joinedMcpNames("", "_") };
      // Guards: a tool of a server nobody declared is not called a typo.
      expect(
        resolveAllowedTools(
          MARKDOWN.skill(skill(`${real}_x`), bare).allowedTools ?? [],
          bare,
        ),
        name,
      ).toEqual([
        entry(`${real}_x`, `${real}_x`, { kind: "unknown", nearest: null }),
      ]);
    }
  });
});
