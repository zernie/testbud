/**
 * Copilot CLI's instruction chain: every root file is loaded together, and so
 * is every rule file that names no paths. One that does (`applyTo`, or `paths`)
 * is delivered when the agent reads or edits a matching file.
 *
 * docs.github.com/copilot/reference/copilot-cli-reference/cli-command-reference
 * § Custom instructions locations and § Custom instructions imports, read
 * 2026-12-24.
 */
import { load } from "js-yaml";

import type {
  FileFolder,
  InstructionChain,
  LoadedInstruction,
  NamedImport,
  UnloadedInstruction,
} from "../../entries/harness/kit.js";

type Files = Readonly<Partial<Record<string, string>>>;

/** What the layout supplies, so this module names no path of its own. */
export interface CopilotChainInput {
  readonly rootFiles: readonly string[];
  readonly rules: readonly FileFolder[];
}

const SCOPE_KEYS = ["applyTo", "paths"];

/** The YAML between the leading `---` lines, or nothing. */
function frontmatterOf(text: string): string | undefined {
  const [first, ...rest] = text.split(/\r?\n/);
  const end = rest.indexOf("---");
  return first === "---" && end !== -1
    ? rest.slice(0, end).join("\n")
    : undefined;
}

/** Whether a rule file names the paths it is for. */
function isScoped(text: string): boolean {
  const yaml = frontmatterOf(text);
  if (yaml === undefined) return false;
  try {
    const fields = load(yaml);
    return (
      typeof fields === "object" &&
      fields !== null &&
      SCOPE_KEYS.some((key) => key in fields)
    );
  } catch {
    return false;
  }
}

const dirOf = (path: string): string =>
  path.slice(0, path.lastIndexOf("/") + 1);

/** A path of this repository: not absolute, not under home, no `..`. */
const staysInside = (path: string): boolean =>
  !/^[/~]/.test(path) && !path.split("/").includes("..");

const canonical = (path: string): string =>
  path
    .split("/")
    .filter((segment) => segment !== "." && segment !== "")
    .join("/");

/** The `@path` lines of one root file. */
const importsIn = (from: string, text: string): readonly NamedImport[] =>
  text
    .split("\n")
    .map((line, i) => ({ target: /^@(\S+)/.exec(line)?.[1], line: i + 1 }))
    .flatMap(({ target, line }) =>
      target === undefined || !staysInside(target)
        ? []
        : [
            {
              path: canonical(dirOf(from) + target),
              token: `@${target}`,
              from,
              fromScope: "repo" as const,
              line,
            },
          ],
    );

/** The rule files there are, folder by folder. */
const ruleFiles = (
  files: Files,
  rules: readonly FileFolder[],
): readonly string[] =>
  rules.flatMap(({ dir, suffix = ".md" }) =>
    Object.keys(files).filter(
      (path) => path.startsWith(`${dir}/`) && path.endsWith(suffix),
    ),
  );

/** The imported files that no other place loads already, each once. */
const importedFiles = (
  files: Files,
  imports: readonly NamedImport[],
  placed: readonly string[],
): readonly LoadedInstruction[] =>
  imports
    .filter(({ path }) => files[path] !== undefined && !placed.includes(path))
    .filter(({ path }, i, all) => all.findIndex((o) => o.path === path) === i)
    .map(({ path, from, token }) => ({
      path,
      role: "import",
      scope: "repo",
      via: { from, token },
    }));

const waiting = (path: string): UnloadedInstruction => ({
  path,
  role: "rule",
  scope: "repo",
  reason: { kind: "on-demand", when: "path-scoped" },
});

export function copilotInstructionChain(
  files: Files,
  { rootFiles, rules }: CopilotChainInput,
): InstructionChain {
  const roots = rootFiles.filter((path) => files[path] !== undefined);
  const ruled = ruleFiles(files, rules);
  const scoped = ruled.filter((path) => isScoped(files[path] ?? ""));
  const always = ruled.filter((path) => !scoped.includes(path));
  const imports = roots.flatMap((path) => importsIn(path, files[path] ?? ""));
  return {
    loaded: [
      ...roots.map((path) => ({ path, role: "root", scope: "repo" }) as const),
      ...always.map((path) => ({ path, role: "rule", scope: "repo" }) as const),
      ...importedFiles(files, imports, [...roots, ...ruled]),
    ],
    unloaded: scoped.map(waiting),
    imports,
    patterns: [],
    redirects: [],
  };
}
