/**
 * `deprecated-key-files` as a rule module: one finding per spec that uses the
 * field, at the spec, in path order.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { deprecatedKeyFiles } from "./deprecated-key-files.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const spec = (path: string, body: string): Spec => ({
  path,
  target: path.replace(/\.spec\.ts$/, ""),
  asked: true,
  source: () => `export default instructionFile({ ${body} });`,
  compiled: () => Promise.resolve(null),
  similarRules: () => Promise.resolve([]),
});
const found = (...specs: readonly Spec[]) =>
  deprecatedKeyFiles.findings({ specs: () => specs });

describe("deprecated-key-files", () => {
  it("says what the field costs and names the spec's own instruction file", () => {
    const said = found(
      spec("sub/AGENTS.md.spec.ts", 'keyFiles: { "a": "A" }'),
      spec("CLAUDE.md.spec.ts", "keyFiles: {}"),
    );
    expect(said).toMatchObject([
      { kind: "finding", path: "CLAUDE.md.spec.ts" },
      { path: "sub/AGENTS.md.spec.ts" },
    ]);
    expect(said[1]).toHaveProperty(
      "message",
      expect.stringMatching(/\(1 entry, .*<folder>\/AGENTS\.md/),
    );
  });

  it("is silent on a field named only in a string", () => {
    expect(found(spec("CLAUDE.md.spec.ts", 'rules: "keyFiles"'))).toEqual([]);
  });

  it("reads instruction specs only", () => {
    // Guards: a program's own `*.spec.ts` being read as an instruction spec.
    expect(found(spec("src/a.spec.ts", "keyFiles: {}"))).toEqual([]);
  });
});
