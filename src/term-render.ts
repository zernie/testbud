/**
 * How testbud lays out and colours what it prints to a terminal — one place,
 * so every surface uses the same few tones and the same finding layout, and
 * none hard-codes an escape code (`tidy-output`).
 *
 * A renderer takes a {@link Paint} and never asks whether to colour; tests
 * pass {@link plain}, so no test reads an escape code. This module imports
 * nothing from Node: the in-browser demo renders the same report through it.
 * Whether to colour, and how, is `./term-colour.ts`, which only the CLI loads.
 */
import { namesLine, type FindingGroup } from "./core/finding-groups.js";

/** The few things a colour may say. */
export type Tone = "bad" | "warn" | "good" | "fix" | "muted";

/** Paints text in a tone, or returns it as is. */
export type Paint = (tone: Tone, text: string) => string;

/** No colour: for tests, pipes, and every caller that does not opt in. */
export const plain: Paint = (_tone, text) => text;

/**
 * A group of findings as lines: the problem after its mark, the edit after an
 * arrow when there is one, then the units it applies to, quiet.
 *
 * ```
 * ⚠ frontmatter is not valid YAML, so `tools:` is unread and every tool is inherited
 *   → fix the YAML; the tool lines you declared then apply
 *   code-quality · debug-my-harness · generate-logo +3 more
 * ```
 */
export function groupBlock(
  g: Omit<FindingGroup, "harnesses">,
  o: {
    readonly indent: string;
    readonly mark: string;
    readonly tone: "bad" | "warn";
    readonly paint: Paint;
  },
): readonly string[] {
  const problem = o.paint(o.tone, `${o.mark} ${g.problem}`);
  const edit = g.edit === null ? [] : [o.paint("fix", `→ ${g.edit}`)];
  return [
    o.indent + problem,
    ...edit.map((line) => `${o.indent}  ${line}`),
    `${o.indent}  ${o.paint("muted", namesLine(g.names, " · "))}`,
  ];
}
