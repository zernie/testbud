/**
 * `lookup`, through `deadReferences` — each gate a candidate carries, the
 * suffix match, and the near-miss reading of a bare file name. Every shape
 * has both halves: a planted defect that fires and the clean twin that stays
 * silent.
 */
import { describe, it, expect } from "vitest";

import { type DirListing, listingOfPaths } from "./instruction-imports.js";
import {
  deadReferences,
  type ReferenceSource,
  type ReferenceTree,
} from "./instruction-references.js";

/** A listing over repo-relative file paths, no `.gitignore` anywhere. */
function treeOf(paths: readonly string[]): ReferenceTree {
  const base = listingOfPaths(paths);
  const list: DirListing = (dir) => base(dir).filter((e) => e.name !== "");
  return { list, gitignore: () => undefined };
}

const never = (): boolean => false;

/** An instruction file of this repository. */
const own = (path: string, text: string): ReferenceSource => ({
  path,
  text,
  reach: "repository",
});

/** A shipped skill, with its own directory as a base. */
const skill = (path: string, text: string): ReferenceSource => ({
  path,
  text,
  roots: [path.slice(0, path.lastIndexOf("/"))],
});

const dead = (sources: readonly ReferenceSource[], tree: ReferenceTree) =>
  deadReferences(sources, tree, never);

const tokens = (sources: readonly ReferenceSource[], tree: ReferenceTree) =>
  dead(sources, tree).map((d) => d.token);

const TREE = treeOf([
  "CLAUDE.md",
  "README.md",
  "src/core/a.ts",
  "tests/test_x.py",
  "scripts/db/validate-migration.ts",
  ".private/tasks/a.md",
]);

describe("lookup — a root-anchored code span", () => {
  it("fires when its first segment is a top-level entry and the file is missing", () => {
    // Guards: `/src/...` is read from the root, and its kind is on the finding.
    expect(
      dead([own("CLAUDE.md", "see `/src/core/gone.ts`")], TREE).map((d) => [
        d.token,
        d.via,
      ]),
    ).toEqual([["/src/core/gone.ts", "root-anchored"]]);
  });

  it("stays silent on slash commands, routes, system paths and an existing file", () => {
    const text = [
      "`/review` `/compact` `/api/users` `/etc/hosts`",
      "`/tmp/out.json` `/usr/local/bin/x` `/src/core/a.ts`",
    ].join("\n");
    // Guards: `/tmp/out.json` is path-shaped, but `tmp` is no top-level entry.
    expect(tokens([own("CLAUDE.md", text)], TREE)).toEqual([]);
  });
});

describe("lookup — a bare file name", () => {
  it("fires as a near miss: the same stem under another extension, or one edit away", () => {
    const text = "run `validate-migration.js`, then read `REAMDE.md`";
    // Guards: both branches of the near miss, each naming the file that does exist.
    expect(
      dead([own("CLAUDE.md", text)], TREE).map((d) => [d.via, d.resolution]),
    ).toEqual([
      [
        "bare-name",
        {
          kind: "near-miss",
          similar: "scripts/db/validate-migration.ts",
        },
      ],
      ["bare-name", { kind: "near-miss", similar: "README.md" }],
    ]);
  });

  it("stays silent when the file exists under a path the user excluded", () => {
    const tree = treeOf(["CLAUDE.md", "rule-enforcer/gate.js", "src/gate.ts"]);
    const text = "the trust gate (`gate.js`)";
    const excluded = (p: string): boolean => p.startsWith("rule-enforcer/");
    // Guards: an excluded file still exists; without it the same name fires.
    expect(deadReferences([own("CLAUDE.md", text)], tree, excluded)).toEqual(
      [],
    );
    expect(
      tokens([own("CLAUDE.md", text)], treeOf(["CLAUDE.md", "src/gate.ts"])),
    ).toEqual(["gate.js"]);
  });

  it("stays silent on a kind of file, a file elsewhere in the tree, a short stem", () => {
    const text =
      "`output.json` `biome.json` `.env` `Dockerfile` `CLAUDE.local.md` `a.ts` `test_x.py` `READM.md`";
    // Guards: no file with a similar name (or the file itself, anywhere) means
    // no finding; `a.ts` exists as src/core/a.ts; `READM` is under six letters.
    expect(tokens([own("CLAUDE.md", text)], TREE)).toEqual([]);
  });
});

describe("lookup — an example cue", () => {
  it("fires when the example's whole directory exists (accepted: an example into a real directory)", () => {
    const tree = treeOf([
      "skills/fin/SKILL.md",
      "skills/fin/references/other.md",
      "packages/core/content-manager/server/src/index.ts",
    ]);
    // Guards: an example cue no longer silences a span into a directory the
    // repository has. Accepted cost: a skill naming an example file in its own
    // references/ that it never shipped is reported.
    expect(
      tokens(
        [
          skill(
            "skills/fin/SKILL.md",
            "Examples: `references/finance.md` for financial schemas",
          ),
          own(
            "CLAUDE.md",
            "see any `packages/core/content-manager/server/src/content-types/` for examples",
          ),
        ],
        tree,
      ),
    ).toEqual([
      "references/finance.md",
      "packages/core/content-manager/server/src/content-types/",
    ]);
  });

  it("stays silent when the example's directory is missing, even in an instruction file", () => {
    // Guards: the example gate is the whole parent, not the relaxed first segment.
    expect(
      tokens([own("CLAUDE.md", "e.g. `src/components/Button.tsx`")], TREE),
    ).toEqual([]);
  });
});

describe("lookup — the source decides the code-span gate", () => {
  const tree = treeOf([
    "x-pack/plugin/ml/AGENTS.md",
    "x-pack/plugin/ml/src/main/Ml.java",
    "skills/s/SKILL.md",
    "skills/s/src/main/a.java",
  ]);
  const text = "tests live in `src/test/resources/rest-api-spec/test/ml/`";

  it("an instruction file of this repository needs only the first segment", () => {
    // Guards: the elasticsearch case — `src/` exists beside the file, the rest does not.
    expect(tokens([own("x-pack/plugin/ml/AGENTS.md", text)], tree)).toEqual([
      "src/test/resources/rest-api-spec/test/ml/",
    ]);
  });

  it("a shipped skill keeps the whole-directory gate", () => {
    // Guards: a skill names the tree of the repository it is installed in.
    expect(tokens([skill("skills/s/SKILL.md", text)], tree)).toEqual([]);
  });
});

describe("lookup — the suffix match", () => {
  const tree = treeOf([
    "packages/core/content-manager/AGENTS.md",
    "packages/core/content-manager/server/src/index.ts",
    "packages/core/upload/server/src/content-types/file.ts",
    "packages/web/README.md",
  ]);

  it("a same-suffix folder of another package does not count once the first segment exists here", () => {
    // Guards: strapi — `server/` exists beside the file, so another package's
    // `server/src/content-types/` is not what the author meant.
    expect(
      tokens(
        [
          own(
            "packages/core/content-manager/AGENTS.md",
            "types in `server/src/content-types/`",
          ),
        ],
        tree,
      ),
    ).toEqual(["server/src/content-types/"]);
  });

  it("the clean twin: a shipped source keeps any same-suffix file as found", () => {
    // Guards: a skill names the tree of the repository it is installed in.
    expect(
      tokens(
        [
          {
            path: "packages/core/content-manager/AGENTS.md",
            text: "types in `server/src/content-types/`",
          },
        ],
        tree,
      ),
    ).toEqual([]);
  });

  it("the clean twin: a partial path whose first segment exists nowhere still matches by suffix", () => {
    // Guards: `web/README.md` resolves to packages/web/README.md as before.
    expect(tokens([own("CLAUDE.md", "[r](web/README.md)")], tree)).toEqual([]);
  });
});

describe("lookup — a pytest node id and a dot folder", () => {
  it("a node id is stripped before resolving", () => {
    const text = "`tests/test_x.py::TestA::test_b` and `tests/gone.py::TestC`";
    // Guards: the file decides, and the finding keeps the token as written.
    expect(tokens([own("CLAUDE.md", text)], TREE)).toEqual([
      "tests/gone.py::TestC",
    ]);
  });

  it("a dot folder is an ordinary directory", () => {
    const text = "`.private/tasks/a.md` and `.private/tasks/b.md`";
    // Guards: nothing in the shape or the lookup drops a leading-dot directory.
    expect(tokens([own("CLAUDE.md", text)], TREE)).toEqual([
      ".private/tasks/b.md",
    ]);
  });
});
