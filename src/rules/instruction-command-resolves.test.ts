/**
 * `instruction-command-resolves` as a rule module: its declaration, and how
 * its findings read. The detector (`deadCommands`) has its own tests beside
 * it in core; here the input is the two models the scan carries.
 */
import { describe, expect, it } from "vitest";

import type { DocumentedCommand } from "../core/documented-commands.js";
import type { Held } from "../core/held.js";
import type { ProjectFacts } from "../core/project-facts.js";
import { RULE_GROUPS } from "./groups.js";
import { instructionCommandResolves } from "./instruction-command-resolves.js";

const scanOf = (
  commands: readonly Held<DocumentedCommand>[],
  project: ProjectFacts,
) => ({
  instructionImportIssues: [],
  unclaimedSurfaces: [],
  declaredHooks: [],
  skills: [],
  deadReferences: () => [],
  documentedCommands: () => ({ commands, project }),
});

const command = (text: string): Held<DocumentedCommand> => ({
  from: "AGENTS.md",
  line: 7,
  text,
  argv: text.split(" ").map((w) => ({ kind: "literal", text: w })),
  cwds: [""],
  movedByCd: false,
  named: [],
  harnesses: ["reads-it"],
});

const root: ProjectFacts = {
  "": {
    scripts: { kind: "scripts", scripts: { "pr:comments": "node c.js" } },
    hasServerJs: false,
    packages: [],
    make: { kind: "known", makefile: "Makefile", targets: ["build"] },
    cargoToml: false,
    dotnetProject: false,
  },
};

describe("instruction-command-resolves", () => {
  it("is the experimental group's, off by default — never graded", () => {
    expect(instructionCommandResolves.id).toBe("instruction-command-resolves");
    expect(instructionCommandResolves.group).toBe("experimental");
    expect(instructionCommandResolves.defaultSeverity).toBe("off");
    expect(RULE_GROUPS[instructionCommandResolves.group].graded).toBe(false);
  });

  it("a dead command is one finding at its line, naming the command and what is missing", () => {
    const found = instructionCommandResolves.findings(
      scanOf([command("bun run pr::comments")], root),
    );
    expect(found.map((f) => [f.kind, f.path, f.line, f.subject])).toEqual([
      ["finding", "AGENTS.md", 7, "bun run pr::comments"],
    ]);
    // Guards: a message that names neither the command nor the near script.
    expect(found[0]?.message).toContain("bun run pr::comments");
    expect(found[0]?.message).toContain("pr:comments?");
    expect(found[0]?.harnesses).toEqual(["reads-it"]);
  });

  it("a command that resolves finds nothing", () => {
    expect(
      instructionCommandResolves.findings(
        scanOf([command("make build")], root),
      ),
    ).toEqual([]);
  });
});
