/**
 * The CODE of a markdown file that may hold commands: each inline code span,
 * and each fenced block in a shell language (`sh`, `bash`, `shell`, `zsh`;
 * a `console` block or one with no language only by its `$ ` lines). The
 * markdown is markdown-it's (`./markdown.ts`), never a pattern over the line.
 * Read by `./documented-commands.ts`, which parses each snippet as shell.
 */
import {
  htmlBlockTokens,
  inlineRuns,
  wordsOf,
  type MarkdownToken,
} from "./markdown.js";

/** A piece of code and the 1-based line it starts on. */
export interface Snippet {
  readonly code: string;
  readonly line: number;
}

/** The fence languages whose every line is a command. */
const SHELL_LANGUAGES: ReadonlySet<string> = new Set([
  "sh",
  "bash",
  "shell",
  "zsh",
]);

/** The fence languages that are a transcript: only a `$ ` line is a command. */
const TRANSCRIPT_LANGUAGES: ReadonlySet<string> = new Set(["console", ""]);

const PROMPT = "$ ";

/** A line with its leading `$ ` prompt removed. */
const unprompted = (line: string): string =>
  line.startsWith(PROMPT) ? line.slice(PROMPT.length) : line;

/** A transcript line: its command when it is a `$ ` line, else blank (lines keep their number). */
const transcriptLine = (line: string): string =>
  line.startsWith(PROMPT) ? line.slice(PROMPT.length) : "";

/** A fence's code, ready to parse, or `null` when its language is not a shell. */
function fenceCode(token: Readonly<MarkdownToken>): string | null {
  const language = (token.info.trim().split(/\s/)[0] ?? "").toLowerCase();
  const lines = token.content.replace(/\n$/, "").split("\n");
  if (SHELL_LANGUAGES.has(language)) return lines.map(unprompted).join("\n");
  if (TRANSCRIPT_LANGUAGES.has(language))
    return lines.map(transcriptLine).join("\n");
  return null;
}

/** Every fenced shell block of `text`, its body's first line located. */
export function fencedSnippets(text: string): readonly Snippet[] {
  return htmlBlockTokens(text).flatMap((token) => {
    if (token.type !== "fence" || token.map === null) return [];
    const code = fenceCode(token);
    return code === null ? [] : [{ code, line: token.map[0] + 2 }];
  });
}

/** Every inline code span of `text`. */
export const inlineSnippets = (text: string): readonly Snippet[] =>
  inlineRuns(text).flatMap((pieces) =>
    pieces
      .filter((p) => p.type === "code_inline")
      .map((p) => ({ code: unprompted(p.content.trim()), line: p.line })),
  );

/** Whether a token's text is the `<!-- testbud:<name> -->` marker. */
const isMarker = (content: string, name: string): boolean =>
  wordsOf(content).join(" ") === `<!-- testbud:${name} -->`;

/**
 * The lines the markers `testbud` already reads silence: every line under a
 * `<!-- testbud:ignore-file -->` block, else each line an inline
 * `<!-- testbud:ignore -->` sits on.
 */
export function silencedLines(text: string): (line: number) => boolean {
  const whole = htmlBlockTokens(text).some(
    (t) => t.type === "html_block" && isMarker(t.content, "ignore-file"),
  );
  if (whole) return () => true;
  const lines = new Set(
    inlineRuns(text).flatMap((pieces) =>
      pieces
        .filter(
          (p) => p.type === "html_inline" && isMarker(p.content, "ignore"),
        )
        .map((p) => p.line),
    ),
  );
  return (line) => lines.has(line);
}
