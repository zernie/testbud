/**
 * Repositories that hold skills, agents and commands every way a scan has met:
 * linked, listed by a manifest, under a declared root, nested, hidden, too
 * large, untested. `surface-corpus.golden.test.ts` pins what a scan of each
 * says and proves an adapter's own source that adds nothing changes none of it.
 *
 * A path names no harness: `{skill}` is the folder each registered harness keeps
 * a project's skills in (`projectHome`), `{plugin-skill}` a plugin's, so one
 * repository is worth reading under each of them.
 */
import { ADAPTERS } from "../adapter-registry.js";
import type { SurfaceKind } from "../core/layout.js";
import { foldersOf, projectHome } from "../core/layout-lists.js";
import { HEADER_SHAPES } from "./header-shapes.test-support.js";

/** Paths to text, or link paths to what they lead to. */
type Paths = Readonly<Record<string, string>>;

/** A repository as data: `../` in a path is beside it, outside what is scanned. */
export interface CorpusRepo {
  readonly files: Paths;
  readonly links?: Paths;
  /** `.testbudrc.json#harnesses.<name>.roots`, for every harness. */
  readonly roots?: readonly string[];
  readonly exclude?: readonly string[];
}

const homes = (kind: SurfaceKind, scope: "project" | "plugin") =>
  scope === "project"
    ? ADAPTERS.flatMap((a) => projectHome(a.layout, kind) ?? [])
    : ADAPTERS.flatMap((a) => foldersOf(a.layout, kind, scope)).map(
        (f) => f.dir,
      );

const FOLDER_OF: Readonly<Record<string, readonly string[]>> = {
  "{skill}": homes("skill", "project"),
  "{agent}": homes("agent", "project"),
  "{command}": homes("command", "project"),
  "{plugin-skill}": homes("skill", "plugin"),
  "{plugin-agent}": homes("agent", "plugin"),
  "{plugin-command}": homes("command", "plugin"),
  "{manifest}": ADAPTERS.flatMap(({ layout }) =>
    layout.manifestSurfaces === undefined
      ? []
      : layout.manifests.map((m) => m.path),
  ),
};

/** One path per folder its placeholder stands for. */
const expanded = (paths: Paths): Paths =>
  Object.fromEntries(
    Object.entries(paths).flatMap(([path, text]) => {
      const mark = Object.keys(FOLDER_OF).find((m) => path.includes(m)) ?? "";
      const dirs = FOLDER_OF[mark] ?? [""];
      return dirs.map((dir) => [path.replace(mark, dir), text]);
    }),
  );

const skill = (name: string, header = "", body = "Do the work."): string =>
  `---\nname: ${name}\ndescription: Does the ${name} work whenever somebody asks for it.\n${header}---\n# ${name}\n\n${body}\n`;
const agent = (name: string, header = ""): string =>
  `---\nname: ${name}\ndescription: Looks after ${name}.\n${header}---\nLook.\n`;
const COMMAND = "---\ndescription: Ships it.\n---\nShip $ARGUMENTS.\n";
const manifest = (fields: object): Paths => ({
  "{manifest}": JSON.stringify({ name: "p", version: "1.0.0", ...fields }),
});

const A = skill("a");
const B = skill("b");
const R = agent("r");
/** A skill folder outside the harness's own, for links to go to. */
const SHARED = { "shared/a/SKILL.md": skill("a", "", "See [n](notes.md).") };
const TEST = "// a test\n";
const IGNORE = "<!-- testbud:ignore-test -->";

const LINKED: Readonly<Record<string, CorpusRepo>> = {
  "linked skill folder": { files: SHARED, links: { "{skill}/a": "shared/a" } },
  "linked skill file": {
    files: SHARED,
    links: { "{skill}/b/SKILL.md": "shared/a/SKILL.md" },
  },
  "two links to one skill": {
    files: SHARED,
    links: { "{skill}/a": "shared/a", "{skill}/z": "shared/a" },
  },
  "linked agent file": {
    files: { "shared/r.md": R },
    links: { "{agent}/r.md": "shared/r.md" },
  },
  "linked agent folder": {
    files: { "shared/t/r.md": R },
    links: { "{agent}/t": "shared/t" },
  },
  "linked command folder": {
    files: { "shared/c.md": COMMAND },
    links: { "{command}": "shared" },
  },
  "linked skills folder": { files: SHARED, links: { "{skill}": "shared" } },
  "plugin and project folder are one": {
    files: { "{plugin-skill}/a/SKILL.md": A },
    links: { "{skill}": homes("skill", "plugin")[0] ?? "skills" },
  },
  "skills folder linked outside": {
    files: { "../out/a/SKILL.md": A },
    links: { "{skill}": "../out" },
  },
  "skill linked outside": {
    files: { "../out/a/SKILL.md": A },
    links: { "{skill}/a": "../out/a" },
  },
  "agent linked outside": {
    files: { "../out/r.md": R },
    links: { "{agent}/r.md": "../out/r.md" },
  },
  "dead links": {
    files: { "{skill}/b/SKILL.md": B },
    links: { "{skill}/a": "gone", "{agent}/r.md": "gone.md" },
  },
  "a loop inside a skill": {
    files: { "{skill}/a/SKILL.md": A },
    links: { "{skill}/a/self": "." },
  },
  "a folder that is the repository": {
    files: SHARED,
    links: { "{agent}": "." },
  },
  "a second hop": {
    files: { ...SHARED, "other/b/SKILL.md": B },
    links: { "{skill}/a": "shared/a", "shared/a/b": "other/b" },
  },
  "a skill of a dependency": {
    files: { "node_modules/d/a/SKILL.md": A, "{skill}/b/SKILL.md": B },
    links: { "{skill}/a": "node_modules/d/a" },
  },
};

const LISTED: Readonly<Record<string, CorpusRepo>> = {
  "manifest: agents": {
    files: {
      ...manifest({ agents: ["./x/r.md", "./x/s.md"] }),
      "x/r.md": R,
      "x/s.md": agent("s"),
      "{plugin-agent}/o.md": agent("o"),
    },
  },
  "manifest: one path": {
    files: {
      ...manifest({ agents: "./x/r.md", commands: "./x/c.md" }),
      "x/r.md": R,
      "x/c.md": COMMAND,
    },
  },
  "manifest: a command folder": {
    files: {
      ...manifest({ commands: ["./x"] }),
      "x/c.md": COMMAND,
      "x/n/d.md": COMMAND,
    },
  },
  "manifest: inline commands": {
    files: {
      ...manifest({
        commands: {
          one: { content: COMMAND },
          two: { content: "Two." },
          three: { source: "./x/c.md" },
        },
      }),
      "x/c.md": COMMAND,
    },
  },
  "manifest: a skill": {
    files: {
      ...manifest({ skills: ["./x/a"] }),
      "x/a/SKILL.md": A,
      "{plugin-skill}/b/SKILL.md": B,
    },
  },
  "manifest: a folder of skills": {
    files: {
      ...manifest({ skills: "./x" }),
      "x/a/SKILL.md": A,
      "x/b/SKILL.md": B,
    },
  },
  "manifest: missing paths": {
    files: {
      ...manifest({ skills: ["./gone"], agents: ["./gone.md"] }),
      "{plugin-skill}/b/SKILL.md": B,
    },
  },
  "manifest: outside paths": {
    files: {
      ...manifest({ skills: ["../out/a"], agents: ["../out/r.md"] }),
      "../out/a/SKILL.md": A,
      "../out/r.md": R,
    },
  },
  "manifest: repeated paths": {
    files: {
      ...manifest({
        skills: ["./x/a", "./x/a"],
        agents: ["./x/r.md", "./x/r.md"],
      }),
      "x/a/SKILL.md": A,
      "x/r.md": R,
    },
  },
  "manifest: a project folder": {
    files: {
      ...manifest({ skills: homes("skill", "project").map((d) => `./${d}`) }),
      "{skill}/a/SKILL.md": A,
    },
  },
};

const ROOTED: Readonly<Record<string, CorpusRepo>> = {
  "a declared root": {
    roots: [".ai"],
    files: {
      ".ai/{skill}/a/SKILL.md": A,
      ".ai/{agent}/r.md": R,
      "{skill}/b/SKILL.md": B,
    },
  },
  "a linked declared root": {
    roots: [".ai"],
    files: { "shared/{skill}/a/SKILL.md": A },
    links: { ".ai": "shared" },
  },
  "one root declared twice": {
    roots: [".ai", ".ai/"],
    files: { ".ai/{skill}/a/SKILL.md": A, ".ai/{command}/c.md": COMMAND },
  },
  "excluded surfaces": {
    exclude: ["**/hidden/**"],
    files: {
      "{skill}/a/SKILL.md": A,
      "{skill}/hidden/SKILL.md": B,
      "{agent}/hidden/r.md": R,
    },
  },
  "an excluded link": {
    exclude: ["shared/**"],
    files: { ...SHARED, "{skill}/b/SKILL.md": B },
    links: { "{skill}/a": "shared/a" },
  },
};

const SHAPED: Readonly<Record<string, CorpusRepo>> = {
  "no surface": { files: { "src/index.ts": "export {};\n" } },
  "nested skills": {
    files: { "{skill}/g/a/SKILL.md": A, "{skill}/b/SKILL.md": B },
  },
  "a skill in the folder itself": { files: { "{skill}/SKILL.md": A } },
  "a hidden skill": { files: { "{skill}/.h/SKILL.md": A } },
  "the repository is a skill": {
    files: {
      "SKILL.md": skill("root", "", "Run [it](scripts/gone.sh)."),
      "root.harness.mjs": TEST,
    },
  },
  "a nameless root skill": {
    files: { "SKILL.md": "Do the work this repository is about.\n" },
  },
  "a root skill beside others": {
    files: { "SKILL.md": skill("root"), "{skill}/b/SKILL.md": B },
  },
  "one name in two scopes": {
    files: { "{skill}/a/SKILL.md": A, "{plugin-skill}/a/SKILL.md": A },
  },
  "nested agents and a page about them": {
    files: {
      "{agent}/t/r.md": R,
      "{agent}/README.md": "# Agents\n",
      "{agent}/bare.md": "Look around.\n",
    },
  },
  "agents inside skills and commands": {
    files: {
      "{skill}/a/SKILL.md": A,
      "{skill}/a/agents/w.md": agent("w"),
      "{command}/agents/c.md": COMMAND,
    },
  },
  "a skill inside agents": {
    files: { "{agent}/x/skills/y/SKILL.md": skill("y") },
  },
  "commands of each scope": {
    files: {
      "{command}/c.md": COMMAND,
      "{command}/n/d.md": "D.",
      "{plugin-command}/e.md": COMMAND,
    },
  },
  "every kind in a plugin's folders": {
    files: {
      ...manifest({}),
      "{skill}/a/SKILL.md": A,
      "{plugin-skill}/a/SKILL.md": A,
      "{plugin-agent}/r.md": R,
      "{plugin-command}/e.md": COMMAND,
    },
  },
  "every kind in a plugin's folders, and no plugin": {
    files: {
      "{plugin-skill}/a/SKILL.md": A,
      "{plugin-agent}/r.md": R,
      "{plugin-command}/e.md": COMMAND,
    },
  },
  "a skill over the size cap": {
    files: {
      "{skill}/b/SKILL.md": B,
      "{skill}/huge/SKILL.md": A.padEnd(256 * 1024 + 1, "y"),
    },
  },
  "a folder named like a skill's file": {
    files: { "{skill}/a/SKILL.md/x.txt": "x", "{skill}/b/notes.md": "# N\n" },
  },
  "tests beside": {
    files: {
      "{skill}/deploy/SKILL.md": skill("shipper"),
      "{skill}/deploy/deploy.harness.mjs": TEST,
      "{skill}/other/SKILL.md": skill("renamed"),
      "{skill}/other/renamed.eval.mjs": TEST,
      "{agent}/r.md": agent("named"),
      "{agent}/r.harness.mjs": TEST,
    },
  },
  "opted out of tests": {
    files: {
      "{skill}/a/SKILL.md": skill("a", "", IGNORE),
      "{agent}/r.md": R + IGNORE,
    },
  },
  "tool lists": {
    files: {
      "{skill}/a/SKILL.md": skill(
        "a",
        "allowed-tools: Bash, Raed\ndisallowed-tools: Bash\n",
      ),
      "{skill}/b/SKILL.md": skill("b", "allowed-tools: [Read, Bash]\n"),
      "{agent}/r.md": agent("r", "tools: Raed, mcp__gone__x\nmodel: sonet\n"),
      "{agent}/s.md": agent("s", "disallowedTools: Bsh\ncolor: bleu\n"),
      "{agent}/none.md": agent("none", "tools: []\n"),
    },
  },
  "hidden from the model, and a long listing": {
    files: {
      "{skill}/a/SKILL.md": skill("a", "disable-model-invocation: true\n"),
      "{skill}/b/SKILL.md": skill("b", "when_to_use: When a diff is there.\n"),
      "{skill}/c/SKILL.md": skill("c".repeat(1100)),
    },
  },
  "files a skill brings": {
    files: {
      "{skill}/a/SKILL.md": skill("a", "", "Run [it](scripts/run.sh)."),
      "{skill}/a/scripts/run.sh": "echo\n",
      "{skill}/a/reference.md": "See [more](gone.md).\n",
    },
  },
  "references between surfaces": {
    files: {
      "{skill}/a/SKILL.md": skill(
        "a",
        "",
        "Use the `b` skill, then the `gone` skill.\nRun [it](scripts/gone.sh) and `docs/gone.md`.",
      ),
      "{skill}/b/SKILL.md": B,
      "{agent}/r.md": `${R}Read \`docs/gone.md\`.\n`,
      "{command}/c.md": `${COMMAND}Read \`docs/gone.md\`.\n`,
    },
  },
};

const TWIN =
  "---\nname: twin\ndescription: Reviews a pull request for correctness bugs when asked to.\n---\nBody.\n";

/** One header shape in a skill, an agent and a command, beside a skill it overlaps. */
const HEADERS = Object.fromEntries(
  Object.entries(HEADER_SHAPES).map(([name, text]) => [
    `header: ${name}`,
    {
      files: {
        "{skill}/a/SKILL.md": text,
        "{skill}/twin/SKILL.md": TWIN,
        "{agent}/a.md": text,
        "{command}/a.md": text,
      },
    },
  ]),
);

/** Every repository, its placeholders filled in. */
export const CORPUS: readonly (CorpusRepo & { readonly name: string })[] =
  Object.entries({
    ...LINKED,
    ...LISTED,
    ...ROOTED,
    ...SHAPED,
    ...HEADERS,
  }).map(([name, repo]: [string, CorpusRepo]) => ({
    ...repo,
    name,
    files: expanded({
      ...repo.files,
      // The root must be a repository to every harness, whatever else it holds.
      ...Object.fromEntries(
        ADAPTERS.map((a) => [a.layout.instructionFile, "# Rules\n"]),
      ),
    }),
    links: expanded(repo.links ?? {}),
  }));
