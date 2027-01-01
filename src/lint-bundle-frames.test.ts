/**
 * #281 — under `bundles: "all"`, every path `testbud lint` PRINTS or ANNOTATES
 * is relative to the repo root, whichever bundle the finding came from.
 *
 * The same defects are planted in the root bundle (names ending `-r`) and in a
 * nested bundle `plugins/p` (names ending `-n`), with every per-bundle rule on,
 * and the built CLI runs with annotations enabled. Before the fix, 11 of the 21
 * bundle-iterated checks annotated a nested finding as `file=skills/x-n/…` — a
 * file that does not exist from the repo root — and the hook checks printed an
 * absolute machine path.
 *
 * Five properties, each with its planted-defect proof recorded beside it:
 *   1. every `file=` names a file that EXISTS from the repo root (a check that
 *      annotates in its bundle's frame, or with an absolute path, fails here);
 *   2. every nested finding is annotated UNDER `plugins/p/` — including a skill
 *      whose name the root bundle shares, where the wrong frame lands on the
 *      root's real file and property 1 alone stays green;
 *   3. a finding with no file names its bundle, so two identical messages from
 *      two bundles can be told apart;
 *   4. the line printed for a finding names the file its annotation is at;
 *   5. a path inside a rule's sentence is in the repo's frame too, or not there:
 *      a reader opens what the sentence names.
 */
import { afterAll, beforeAll, describe, it } from "vitest";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { identity, sortBy } from "remeda";

import type { RuleSpec } from "./core/rule.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import { declaringMd } from "./testing/harness-list.test-support.js";
import { RULE_SET } from "./rules/index.js";
import { makePluginDir } from "./testing/plugin-dir.test-support.js";

const CLI = resolve(import.meta.dirname, "..", "dist", "cli.js");

/** The rules that annotate a finding at its file. */
const MODULES: readonly RuleSpec[] = RULE_SET.rules;
const MODULE_IDS = MODULES.flatMap((r) =>
  r.printed?.annotated === undefined ? [`[${r.id}]`] : [],
);
const isFromModule = (msg: string): boolean =>
  MODULE_IDS.some((tag) => msg.includes(tag));

const RULES = [
  "delegation-trifecta",
  "description-overlap",
  "disallowed-tools-contract",
  "frontmatter-valid",
  "hook-block-ineffective",
  "hook-events",
  "hook-matcher",
  "hook-script-exists",
  "lethal-trifecta",
  "mcp-config",
  "mcp-hook-target-resolves",
  "mcp-tool-resolves",
  "plugin-dir-layout",
  "skill-description-budget",
  "skill-frontmatter",
  "skill-missing-fence",
  "skill-resource-resolves",
  "subagent-frontmatter",
  "subagent-tool-contract",
  "untested-skill",
  "untested-subagent",
  "untested-hook",
];

let dir: string;
let out: string;

function put(rel: string, body: string): void {
  mkdirSync(join(dir, rel, ".."), { recursive: true });
  writeFileSync(join(dir, rel), body);
}

/** The same defects, once per bundle; `at` is the bundle dir, `s` the suffix. */
function plant(at: string, s: string): void {
  const p = (rel: string): string => (at ? `${at}/${rel}` : rel);
  // A compiled hook whose program is gone: its stamp (and so its planned
  // line) stayed behind, so `hook-script-exists` names the program.
  const ref = `.testbud/hooks/missing-${s}.hook.mjs`;
  put(p(`${ref}.json`), JSON.stringify({ stamp: "s", role: "bash-gate" }));
  const hooks = JSON.stringify({
    hooks: {
      PreToolUse: [
        {
          matcher: "Bsh",
          hooks: [
            {
              type: "command",
              command: `node "\${CLAUDE_PROJECT_DIR}/node_modules/testbud/dist/cli.js" hook-runtime run-program "\${CLAUDE_PROJECT_DIR}/${ref}"`,
              onFailure: "block",
            },
          ],
        },
      ],
      PreToolUs: [{ hooks: [{ type: "command", command: "echo hi" }] }],
    },
  });
  put(p("hooks/hooks.json"), hooks);
  put(p(".mcp.json"), JSON.stringify({ mcpServers: { [`broken-${s}`]: {} } }));
  put(
    p(`agents/bad-agent-${s}.md`),
    `---\nname: bad-agent-${s}\ndescription: An agent.\ntools: Bsh, Reed\nmodel: sonet\n---\nbody\n`,
  );
  put(p(`agents/nofm-${s}.md`), `---\nname: nofm-${s}\n---\nbody\n`);
  put(
    p(`skills/badyaml-${s}/SKILL.md`),
    `---\nname: badyaml-${s}\ndescription: [unclosed\n---\nbody\n`,
  );
  put(
    p(`skills/longdesc-${s}/SKILL.md`),
    `---\nname: longdesc-${s}\ndescription: ${"word ".repeat(150)}\n---\nbody\n`,
  );
  put(
    p(`skills/nofence-${s}/SKILL.md`),
    `name: nofence-${s}\ndescription: no fence here\n\nbody\n`,
  );
  put(
    p(`skills/res-skill-${s}/SKILL.md`),
    `---\nname: res-skill-${s}\ndescription: Uses a script ${s}.\n---\nRun \`scripts/missing.sh\` to go.\n`,
  );
  // The SAME name in both bundles: the case where an annotation in the wrong
  // frame lands on the root's REAL file and nothing looks broken.
  put(p("skills/dup/SKILL.md"), "name: dup\ndescription: no fence\n\nbody\n");
  put(
    p(`.claude-plugin/skills/inside-${s}/SKILL.md`),
    `---\nname: inside\ndescription: hidden\n---\n`,
  );
}

/** `::warning file=X,line=1::msg` → `{ file, msg }`; `::warning::msg` → no file. */
function annotations(): { file?: string; msg: string }[] {
  return [
    ...out.matchAll(
      /^::(?:warning|error)(?: file=([^:,]+)(?:,line=\d+)?)?::(.*)$/gm,
    ),
  ].map((m) => ({ file: m[1], msg: m[2] ?? "" }));
}

/** `[rule] file` for every finding of a rule module that is at a file. */
const annotated = (): readonly string[] =>
  annotations().flatMap(({ file, msg }) =>
    file !== undefined && isFromModule(msg)
      ? [`${msg.slice(0, msg.indexOf("]") + 1)} ${file}`]
      : [],
  );

/** The same, read from the lines a person sees: `⚠ [rule] file:line: …`. */
const printed = (): readonly string[] =>
  [...out.matchAll(/^ *[✗⚠] (\[[a-z-]+\]) ([^\s:]+)(?::\d+)?: /gm)]
    .map(([, rule, file]) => `${rule} ${file}`)
    .filter(isFromModule);

beforeAll(() => {
  dir = makePluginDir("lint-bundle-frames");
  put(
    ".testbudrc.json",
    declaringMd({
      bundles: "all",
      rules: Object.fromEntries(RULES.map((r) => [r, "warn"])),
    }),
  );
  put("plugins/p/.claude-plugin/plugin.json", JSON.stringify({ name: "p" }));
  plant("", "r");
  plant("plugins/p", "n");
  const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_ACTIONS: "true" };
  delete env.GITHUB_STEP_SUMMARY;
  try {
    out = execFileSync("node", [CLI, "lint"], {
      cwd: dir,
      encoding: "utf-8",
      env,
    });
  } catch (e) {
    out = (e as { stdout?: string }).stdout ?? "";
  }
});
afterAll(() => {
  cleanupTmpDir(dir);
});

describe("lint under bundles: all — one frame for every printed path (#281)", () => {
  it("the fixture actually produced findings in BOTH bundles", () => {
    // Guards the assertions below against passing on an empty run.
    const files = annotations().flatMap((a) => (a.file ? [a.file] : []));
    assert.ok(
      files.some((f) => f.includes("-r")),
      out,
    );
    assert.ok(
      files.some((f) => f.includes("-n")),
      out,
    );
  });

  it("every file= names a file that exists from the repo root, and none is absolute", () => {
    for (const { file } of annotations()) {
      if (file === undefined) continue;
      assert.ok(!file.startsWith("/"), `absolute file=: ${file}`);
      assert.ok(
        existsSync(join(dir, file)),
        `${file} does not exist from the repo root`,
      );
    }
    assert.ok(!out.includes(dir), "a machine path leaked into the output");
  });

  it("every nested finding is annotated under plugins/p/, never in the root's frame", () => {
    const nested = annotations().filter((a) => a.file?.includes("-n"));
    assert.ok(nested.length >= 8, `only ${String(nested.length)}: ${out}`);
    for (const { file } of nested)
      assert.ok(
        file?.startsWith("plugins/p/"),
        `root frame for ${String(file)}`,
      );
  });

  // Guards: a line on the terminal that names a file the repository does not
  // have, or another bundle's, while the annotation beside it is right.
  it("the printed line names the file its annotation is at", () => {
    assert.ok(annotated().length >= 8, out);
    assert.deepEqual(
      sortBy(printed(), identity()),
      sortBy(annotated(), identity()),
    );
  });

  it("a skill name both bundles share is annotated once at EACH real path", () => {
    // The silent form of the bug: in the root's frame the nested finding reads
    // `file=skills/dup/SKILL.md`, which exists — so the property above sees no
    // `-n` and the one before it sees a real file. Only a count per path tells.
    const fence = annotations()
      .filter((a) => /^\[[a-z-]+\] dup: SKILL\.md is missing/.test(a.msg))
      .map((a) => a.file)
      .sort();
    assert.deepEqual(fence, [
      "plugins/p/skills/dup/SKILL.md",
      "skills/dup/SKILL.md",
    ]);
  });

  it("a finding with no file names its bundle, so the two bundles' copies differ", () => {
    // What the units of a bundle inherit from the session is said once for the
    // bundle, at no file.
    const bare = annotations().filter((a) => a.file === undefined);
    const inherited = bare.filter((a) =>
      a.msg.includes("inherit every session tool"),
    );
    assert.equal(inherited.length, 2, out);
    assert.notEqual(inherited[0]?.msg, inherited[1]?.msg);
    assert.ok(
      inherited.some((a) => a.msg.startsWith("[plugins/p] ")),
      JSON.stringify(inherited),
    );
    // The lint target itself is never labelled with a bundle: its line
    // opens with the rule id alone.
    assert.ok(inherited.some((a) => /^\[[a-z-]+\] /.test(a.msg)));
  });

  it("the same words from two bundles are told apart by the file they name", () => {
    const hookEvent = annotations().filter((a) =>
      a.msg.includes('"PreToolUs"'),
    );
    assert.deepEqual(
      new Set(hookEvent.map((a) => a.file)),
      new Set(["hooks/hooks.json", "plugins/p/hooks/hooks.json"]),
    );
    assert.equal(hookEvent.length, 2);
  });

  it("the hook-script finding prints the script in the repo frame, not as a machine path", () => {
    const missing = annotations().filter((a) => a.msg.includes("hook script"));
    assert.deepEqual(
      missing.map((a) => ({
        file: a.file,
        says: a.msg
          .slice(0, a.msg.indexOf(" is referenced"))
          .replace(/\[[a-z-]+\] /, ""),
      })),
      [
        {
          file: "hooks/hooks.json",
          says: 'hook script ".testbud/hooks/missing-r.hook.mjs"',
        },
        {
          file: "plugins/p/hooks/hooks.json",
          says: 'hook script "plugins/p/.testbud/hooks/missing-n.hook.mjs"',
        },
      ],
    );
  });

  it("no rule module's sentence names a nested file by its path inside the bundle", () => {
    const inBundleFrame =
      /(?<!plugins\/p\/)(?<![\w./-])(?:agents|skills|hooks|\.testbud|\.claude-plugin)\/[\w./-]*-n\b/;
    const said = annotations().filter(({ msg }) => isFromModule(msg));
    assert.ok(said.length > 0, out);
    assert.deepEqual(
      said.filter(({ msg }) => inBundleFrame.test(msg)),
      [],
    );
  });
});
