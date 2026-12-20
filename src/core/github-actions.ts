/**
 * The CI door: how testbud tells it runs on GitHub Actions, and how it writes a
 * workflow command there. Pure: a root reads the environment once and hands
 * it in, so no engine code asks where it runs.
 */

/** An environment, as a root read it. */
type Env = Readonly<Record<string, string | undefined>>;

/** GitHub Actions sets `GITHUB_ACTIONS` to "true" on every step; any other value is not Actions. */
export function onGitHubActions(env: Env): boolean {
  return env.GITHUB_ACTIONS === "true";
}

/**
 * Whether a run's reader is shown GitHub annotations (`github`) or plain
 * lines (`none`). Decided once, at a root, from {@link annotationsOf}.
 */
export type Annotations = "github" | "none";

/** The annotations the reader of a run in `env` is shown. */
export const annotationsOf = (env: Env): Annotations =>
  onGitHubActions(env) ? "github" : "none";

/** The level of a workflow command GitHub shows as an annotation. */
export type CommandLevel = "error" | "warning" | "notice";

/** `::level::text`: the line GitHub Actions turns into an annotation. Written as is, unescaped. */
export function workflowCommand(level: CommandLevel, text: string): string {
  return `::${level}::${text}`;
}
