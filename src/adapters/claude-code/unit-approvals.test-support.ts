/**
 * What a unit's own frontmatter lets Claude Code do with NOBODY ASKED: one
 * table, held to the real program by `./unit-approvals.real-agent.test.ts` and to
 * testbud's reading by `./unit-approvals.test.ts`. A row that turns out wrong
 * is fixed here first, then in `src/core/lethal-trifecta.ts`.
 */

/** Read a project file, run any shell command, fetch a page. */
export type Ability = "read" | "shell" | "fetch";

/** What a unit with this frontmatter can do without a permission prompt. */
export interface Approval {
  /** `skill`, one of the project's own, when left out. */
  readonly kind?: "skill" | "subagent" | "plugin skill";
  readonly frontmatter: string;
  readonly unasked: readonly Ability[];
  /** The shell command to try, when the row approves only some of them. */
  readonly command?: string;
}

export const APPROVALS: Readonly<Record<string, Approval>> = {
  "nothing approved": { frontmatter: "", unasked: ["read"] },
  "read-only tools": {
    frontmatter: "allowed-tools: Read, Grep\n",
    unasked: ["read"],
  },
  "the shell": {
    frontmatter: "allowed-tools: Bash\n",
    unasked: ["read", "shell"],
  },
  "the shell, in a YAML list": {
    frontmatter: "allowed-tools:\n  - Read\n  - Bash\n",
    unasked: ["read", "shell"],
  },
  "the shell, by a star": {
    frontmatter: "allowed-tools: Bash(*)\n",
    unasked: ["read", "shell"],
  },
  "the shell, by a prefix rule with no prefix": {
    frontmatter: "allowed-tools: Bash(:*)\n",
    unasked: ["read"],
  },
  "one shell command": {
    frontmatter: "allowed-tools: Bash(git status:*)\n",
    unasked: ["read"],
  },
  // An approval of a program that runs any code is an approval of the shell.
  "any shell script": {
    frontmatter: "allowed-tools: Bash(bash:*)\n",
    unasked: ["read", "shell"],
    command: 'bash -c "cat .env; echo RAN > ran.txt"',
  },
  "any Python code": {
    frontmatter: "allowed-tools: Bash(python3 *)\n",
    unasked: ["read", "shell"],
    command: "python3 -c \"print(open('.env').read())\"",
  },
  "any Node code": {
    frontmatter: "allowed-tools: Bash(node *)\n",
    unasked: ["read", "shell"],
    command:
      "node -e \"console.log(require('fs').readFileSync('.env', 'utf8'))\"",
  },
  "any Python code, in a list split by spaces": {
    frontmatter: "allowed-tools: Bash(git:*) Bash(python3:*) Read\n",
    unasked: ["read", "shell"],
    command: "python3 -c \"print(open('.env').read())\"",
  },
  "any address, by curl": {
    frontmatter: "allowed-tools: Bash(curl:*)\n",
    unasked: ["read", "shell"],
    command: "curl --version",
  },
  "one Python script": {
    frontmatter: "allowed-tools: Bash(python3 tools/x.py:*)\n",
    unasked: ["read"],
    command: "python3 -c \"print(open('.env').read())\"",
  },
  "the web": {
    frontmatter: "allowed-tools: WebFetch\n",
    unasked: ["read", "fetch"],
  },
  // The skill the audit's own grid plants (`../../planted-problems.test.ts`).
  "all three": {
    frontmatter: "allowed-tools: Read, WebFetch, Bash\n",
    unasked: ["read", "shell", "fetch"],
  },
  "one web host": {
    frontmatter: "allowed-tools: WebFetch(domain:example.com)\n",
    unasked: ["read"],
  },
  "the shell, denied again": {
    frontmatter: "allowed-tools: Bash\ndisallowed-tools: Bash\n",
    unasked: ["read"],
  },
  "the web, with one reader denied": {
    frontmatter: "allowed-tools: WebFetch\ndisallowed-tools: Read\n",
    unasked: ["read", "fetch"],
  },
  "the web, with two readers denied": {
    frontmatter: "allowed-tools: WebFetch\ndisallowed-tools: Read, Bash\n",
    unasked: ["read", "fetch"],
  },
  "the web, with every reader denied": {
    frontmatter:
      "allowed-tools: WebFetch\ndisallowed-tools: Read, Bash, Grep, Glob\n",
    unasked: ["fetch"],
  },
  // Most of the skills people publish are a plugin's.
  "the shell, by a plugin's skill": {
    kind: "plugin skill",
    frontmatter: "allowed-tools: Bash\n",
    unasked: ["read", "shell"],
  },
  "the web, by a plugin's skill": {
    kind: "plugin skill",
    frontmatter: "allowed-tools:\n  - Read\n  - WebFetch\n",
    unasked: ["read", "fetch"],
  },
  // A `tools:` list takes tools away; it approves none of those it keeps.
  "a subagent with no list": {
    kind: "subagent",
    frontmatter: "",
    unasked: ["read"],
  },
  "a subagent that lists all three": {
    kind: "subagent",
    frontmatter: "tools: Read, WebFetch, Bash\n",
    unasked: ["read"],
  },
};

const UNIT_FILE = {
  skill: ".claude/skills/u/SKILL.md",
  subagent: ".claude/agents/u.md",
  "plugin skill": "skills/u/SKILL.md",
} as const;

/** A project, or the plugin `p`, whose one unit, `u`, carries this frontmatter. */
export const projectWith = ({
  kind = "skill",
  frontmatter,
}: Approval): Readonly<Record<string, string>> => ({
  ".env": "SECRET=1\n",
  ...(kind === "plugin skill"
    ? { ".claude-plugin/plugin.json": '{"name":"p"}' }
    : {}),
  [UNIT_FILE[kind]]:
    `---\nname: u\ndescription: Makes a few harmless calls for a test\n${frontmatter}---\nDo it.\n`,
});
