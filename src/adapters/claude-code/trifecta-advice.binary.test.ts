/**
 * A skill that runs a command still runs it after everything testbud suggests
 * for it, on the real Claude Code (testbud#1686). testbud used to tell nearly
 * every skill to add `disallowed-tools: … Bash`, and Claude Code then refused
 * the skill's own command. A scripted model makes the call; no model, no key.
 *
 * Each skill is graded, the edit it is given (if any) is applied to its file,
 * and the command runs before and after. An edit this test cannot apply fails
 * it, so a new kind of advice is tried here before it ships.
 *
 * WHAT IT DOES NOT COVER: a skill whose broken header declares a deny list. The
 * edit makes that list apply, as the edit itself says.
 */
import { describe, expect } from "vitest";

import { runHarnessTest } from "../../entries/index.js";
import { scriptModel } from "../../harness-test.js";
import { scanFiles } from "../../scan-files.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { harnessOn } from "../../testing/harnesses.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";
import { claudeCodeRuntime } from "./runtime.js";
import { projectWith } from "./unit-approvals.test-support.js";

/** The skills, by the lines of their header, and whether each gets an edit. */
const SKILLS = {
  "says nothing about tools": { frontmatter: "", edit: false },
  "approves the shell": { frontmatter: "allowed-tools: Bash\n", edit: false },
  "denies too little": {
    frontmatter: "disallowed-tools: WebFetch\n",
    edit: false,
  },
  "has a header that does not parse": {
    frontmatter: 'allowed-tools: "Bash\n',
    edit: true,
  },
} as const;

const adviceFor = (files: Readonly<Record<string, string>>) => {
  const { layout, dialect } = claudeCodeAdapter;
  const found = scanFiles(files, layout, dialect).trifectaFindings.at(0);
  // Guards: a skill nothing was said about, which would prove nothing.
  if (found === undefined) throw new Error("the skill is not flagged");
  return found.finding.edit;
};

/** The header with an edit's instruction carried out. */
function applied(frontmatter: string, edit: string | null): string {
  if (edit === null) return frontmatter;
  const line = /`((?:dis)?allowed-tools: [^`]+)`/.exec(edit)?.[1];
  if (line !== undefined) return `${frontmatter}${line}\n`;
  if (edit.includes("YAML")) return frontmatter.replace(/\n$/, '"\n');
  throw new Error(`no way to apply: ${edit}`);
}

/** Whether the skill's own command runs, in a session that allows the shell. */
async function runsItsCommand(
  files: Readonly<Record<string, string>>,
): Promise<boolean> {
  await using run = await runHarnessTest(
    harnessOn(claudeCodeAdapter, { allowedTools: ["Bash"] }),
    {
      project: { files },
      model: scriptModel([
        {
          tool: "Bash",
          input: { command: "echo RAN > ran.txt", description: "x" },
        },
        { text: "done" },
      ]),
      prompt: "/u",
      timeoutMs: 60_000,
      sandbox: { dangerouslyUnsandboxed: "a fixture this test wrote" },
    },
  );
  // Guards: a call that never happened read as one the program refused.
  expect(run.toolCalls.map((c) => c.name)).toEqual(["Bash"]);
  return run.toolCalls.every((c) => c.outcome.state === "succeeded");
}

describe.concurrent(
  "a skill runs its command before and after the advice",
  () => {
    const it = testWithBinary(claudeCodeRuntime.agentBinary);
    for (const [name, { frontmatter, edit }] of Object.entries(SKILLS))
      it(`a skill that ${name}`, async () => {
        const files = projectWith({ frontmatter, unasked: [] });
        const advice = adviceFor(files);
        // Guards: a skill whose edit went missing, so nothing was applied.
        expect(advice !== null).toBe(edit);
        const after = projectWith({
          frontmatter: applied(frontmatter, advice),
          unasked: [],
        });
        expect(await runsItsCommand(files)).toBe(true);
        // Guards: testbud#1686, "Permission to use Bash has been denied."
        expect(await runsItsCommand(after)).toBe(true);
      }, 120_000);
  },
);
