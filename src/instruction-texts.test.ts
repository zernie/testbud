/** What an instruction file says, its spec and its marks, over real files. */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { EnforceGate } from "./core/enforce-gate.js";
import { frameAt } from "./core/frame.js";
import { diskView } from "./host/disk-view.io.js";
import { instructionTexts } from "./instruction-texts.js";
import type { DeclaredMcp } from "./mcp-declared.js";
import type { RepoSource } from "./repo-source.js";

const MARKS = [
  '<!-- testbud:enforce eslint/on "why" -->',
  '<!-- testbud:enforce eslint/off "why" -->',
  '<!-- testbud:enforce eslint/unknown "why" -->',
  "<!-- testbud:file ./here.ts -->",
  "<!-- testbud:file ./gone.ts -->",
  '<!-- testbud:cmd "npm run there" -->',
  '<!-- testbud:cmd "npm run nowhere" -->',
  "`testbud:symbol here.ts#here`",
  "`testbud:symbol here.ts#missing`",
  "`testbud:mcp known#tool`",
  "`testbud:mcp unknown#tool`",
].join("\n");
const stamped = (spec: string): string =>
  `<!-- testbud:sha256:${"0".repeat(16)} compiled from ${spec} -->\n\n# Title\n`;
const FILES: Readonly<Record<string, string>> = {
  "package.json": '{"scripts":{"there":"true"}}',
  "sub/package.json": '{"scripts":{"there":"true"}}',
  "sub/here.ts": "export const here = 1;\n",
  "sub/AGENTS.md": MARKS,
  "AGENTS.md": "By hand.\n",
  "AGENTS.md.spec.ts": "",
  "notes.md": "<!-- testbud:enforce no-reason -->\n",
  "skill/SKILL.md": "By hand.\n",
  "a/AGENTS.md": stamped("elsewhere.ts"),
  "b/AGENTS.md": stamped("gone.ts"),
  "elsewhere.ts": "",
  "c/AGENTS.md": stamped("dead-link.ts"),
  "d/AGENTS.md": "By hand.\n",
};
/** Links whose target is not there. */
const DEAD_LINKS = ["dead-link.ts", "d/AGENTS.md.spec.ts"];

const root = mkdtempSync(join(tmpdir(), "testbud-instruction-texts-"));
beforeAll(() => {
  Object.entries(FILES).forEach(([path, text]) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  });
  DEAD_LINKS.forEach((path) => {
    symlinkSync("nowhere", join(root, path));
  });
});
afterAll(() => {
  rmSync(root, { recursive: true });
});

const GATES: Readonly<Record<string, EnforceGate>> = {
  "eslint/on": { kind: "pass" },
  "eslint/off": { kind: "fail", message: "is off" },
};
const SERVERS: DeclaredMcp = {
  kind: "declared",
  servers: new Set(["known"]),
  files: ["servers.json"],
};
const read = (
  path: string,
  mcp: DeclaredMcp = SERVERS,
  owesSpec: RepoSource["owesSpec"] = () => true,
) =>
  instructionTexts(
    {
      view: diskView(root),
      instructionFiles: [frameAt(root).repo(join(root, path))],
      owesSpec,
      linterRule: (name) =>
        GATES[name] ?? { kind: "unchecked", message: "not installed" },
    },
    mcp,
  )[0];

describe("the marks of a file", () => {
  it("are looked up from the folder of the file", () => {
    expect(read("sub/AGENTS.md")?.marks()).toMatchObject([
      { to: "rule", kind: "resolves", line: 1, names: "eslint/on" },
      { to: "rule", kind: "dead", line: 2, why: "is off" },
      { to: "rule", kind: "not-checked", line: 3, why: "not installed" },
      { to: "file", kind: "resolves", line: 4, names: "./here.ts" },
      { to: "file", kind: "dead", line: 5, names: "./gone.ts" },
      { to: "command", kind: "resolves", line: 6 },
      { to: "command", kind: "dead", line: 7 },
    ]);
  });

  it("name a symbol the file has, or has not", async () => {
    expect(await read("sub/AGENTS.md")?.symbols()).toMatchObject([
      { kind: "resolves", names: "here.ts#here" },
      { kind: "dead", names: "here.ts#missing" },
    ]);
  });

  it("that do not parse are dead, and point at nothing", () => {
    expect(read("notes.md")?.marks()).toMatchObject([
      { to: null, kind: "dead", line: 1 },
    ]);
  });
});

describe("the marks on tools", () => {
  const tools = (mcp: DeclaredMcp) => read("sub/AGENTS.md", mcp)?.mcpTools();

  it("say which server is not declared, and leave the tool to the server", () => {
    expect(tools(SERVERS)).toMatchObject([
      { kind: "not-checked", names: "known#tool" },
      { kind: "dead", names: "unknown#tool" },
    ]);
  });

  it("are not checked where a config does not parse", () => {
    const why = "servers.json does not parse";
    expect(tools({ kind: "malformed", files: ["servers.json"] })).toMatchObject(
      [
        { kind: "not-checked", why },
        { kind: "not-checked", why },
      ],
    );
  });

  it("are left out where any server may be declared, or none is", () => {
    expect(tools({ kind: "unjudged" })).toEqual([]);
    expect(tools({ ...SERVERS, servers: new Set() })).toEqual([]);
  });
});

describe("the spec behind a file", () => {
  it.each([
    ["AGENTS.md", { kind: "present" }, "AGENTS.md.spec.ts"],
    ["sub/AGENTS.md", { kind: "owed" }, undefined],
    ["skill/SKILL.md", { kind: "owed" }, undefined],
    ["notes.md", { kind: "not-owed" }, undefined],
    ["a/AGENTS.md", { kind: "present" }, "elsewhere.ts"],
    ["b/AGENTS.md", { kind: "gone", spec: "gone.ts" }, "gone.ts"],
    // Guards: a spec that is a dead link taken for one that is there.
    ["c/AGENTS.md", { kind: "gone", spec: "dead-link.ts" }, "dead-link.ts"],
    ["d/AGENTS.md", { kind: "owed" }, undefined],
  ])("of %s", (path, spec, compiledFrom) => {
    expect(read(path)).toMatchObject({ path, spec });
    expect(read(path)?.compiledFrom).toBe(compiledFrom);
  });

  it("is not owed where nobody asks for one", () => {
    expect(read("sub/AGENTS.md", SERVERS, () => false)?.spec).toEqual({
      kind: "not-owed",
    });
  });
});

it("a file that cannot be read says nothing", () => {
  expect(read("missing.md")).toBeUndefined();
});
