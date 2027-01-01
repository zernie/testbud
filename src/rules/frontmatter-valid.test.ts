/**
 * `frontmatter-valid` as a rule module: one finding per broken header, at the
 * file, and a header its harness reads anyway is never more than a warning.
 */
import { describe, expect, it } from "vitest";

import { findingsOf } from "../core/apply-rules.js";
import type { ScanInput } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { frontmatterValid } from "./frontmatter-valid.js";

type Malformed = ScanInput["malformedFrontmatter"][number];
const broken = (kind: Malformed["kind"]): Malformed => ({
  kind,
  path: "skills/a/SKILL.md",
  message: "a: it does not parse",
  harnesses: ["reads-it"],
});
const found = (...malformedFrontmatter: readonly Malformed[]) =>
  findingsOf(frontmatterValid, ruleInput({ malformedFrontmatter }));

describe("frontmatter-valid", () => {
  it("names the file of a header the harness drops, at the rule's own severity", () => {
    const [dropped] = found(broken("dropped"));
    expect(dropped).toMatchObject({
      kind: "finding",
      path: "skills/a/SKILL.md",
    });
    expect(dropped?.ceiling).toBeUndefined();
  });

  it("keeps a header the harness reads anyway at a warning", () => {
    // Guards: `error` on the rule failing a run over a file that works.
    expect(found(broken("loaded-lenient"))[0]?.ceiling).toBe("warn");
  });

  it("names which skill of a file that holds several", () => {
    expect(found({ ...broken("dropped"), id: "b" })[0]?.id).toBe("b");
    expect(found(broken("dropped"))[0]).not.toHaveProperty("id");
  });

  it("names a unit without a name by its path from where the run started", () => {
    const unnamed = {
      ...broken("dropped"),
      message: "skills/a/SKILL.md: it does not parse",
    };
    const [said] = findingsOf(
      frontmatterValid,
      ruleInput({
        malformedFrontmatter: [unnamed],
        spokenPath: (path) => `plugins/p/${path}`,
      }),
    );
    expect(said?.message).toBe(
      "plugins/p/skills/a/SKILL.md: it does not parse",
    );
  });

  it("is silent on headers that parse", () => {
    expect(found()).toEqual([]);
  });
});
