/**
 * Whether an approval in `allowed-tools:` opens the WHOLE tool: `Bash` does,
 * `Bash(git status:*)` does not, and `Bash(python3:*)` does again, since
 * `python3 -c` runs any code. Only such an approval costs points, so this
 * answers yes when it is certain: a form it does not know is a miss, never a
 * false charge.
 *
 * What each form opens is held to the real Claude Code by
 * `src/adapters/claude-code/unit-approvals.real-agent.test.ts`.
 */

/** The restriction inside `Tool(...)`, or null when the grant is unrestricted. */
export function restriction(raw: string): string | null {
  const open = raw.indexOf("(");
  if (open === -1) return null;
  const close = raw.lastIndexOf(")");
  if (close <= open) return null;
  return raw.slice(open + 1, close).trim();
}

/** Programs that, given any arguments, run any code or send any file anywhere. */
const OPEN_ENDED: ReadonlySet<string> = new Set([
  // Shells, and a program that runs another one.
  ...["sh", "bash", "zsh", "dash", "ksh", "fish", "env"],
  // Language runtimes: code on the command line.
  ...["python", "python2", "python3", "node", "deno", "bun"],
  ...["ruby", "perl", "php"],
  // Runners of any published package.
  ...["npx", "bunx", "uv", "uvx", "pipx"],
  // Any file out, any page in.
  ...["curl", "wget"],
]);

/** The program of `Bash(<program>:*)` or `Bash(<program> *)`, else `null`. */
function anyArgumentsOf(pattern: string): string | null {
  const end = [":*", " *"].find((mark) => pattern.endsWith(mark));
  return end === undefined ? null : pattern.slice(0, -end.length);
}

/** `Bash`, `Bash(*)` and `Bash(python3:*)`; never `Bash(git:*)` or `Bash(:*)`. */
export function grantsWholeTool(raw: string): boolean {
  const pattern = restriction(raw);
  if (pattern === null || pattern === "*") return true;
  const program = anyArgumentsOf(pattern);
  return program !== null && OPEN_ENDED.has(program);
}
