/**
 * Which skills Codex offered the model, read off a request it sent: the
 * `<skills_instructions>` block of its developer message, one
 * `- <name>: <description> (file: ...)` line per skill (measured on 0.153.0
 * and 0.180.0, where a crowded list drops the description and keeps the line).
 * `codex exec` prints no load list, so the request is the only record of it.
 *
 * What it cannot tell: a skill Codex loaded and left out of the listing. A
 * request without the block, or with an entry this does not read, is "cannot
 * tell", never "none loaded".
 */
import * as Schema from "effect/Schema";

import type { ParsedRun } from "../../entries/harness/kit.js";

type SkillFacts = ParsedRun["loaded"]["skills"];

const RequestSchema = Schema.Struct({
  input: Schema.Array(Schema.Unknown),
});
const isRequest = Schema.is(RequestSchema);
const isMessage = Schema.is(
  Schema.Struct({ content: Schema.Array(Schema.Unknown) }),
);
const isPart = Schema.is(Schema.Struct({ text: Schema.String }));

const blind = (why: string): SkillFacts => ({
  observable: false,
  harness: "codex",
  why,
});

/** The texts of a request's messages, in order. */
function textsOf(body: string): readonly string[] {
  try {
    const request: unknown = JSON.parse(body);
    if (!isRequest(request)) return [];
    return request.input
      .flatMap((item) => (isMessage(item) ? item.content : []))
      .flatMap((part) => (isPart(part) ? [part.text] : []));
  } catch {
    return [];
  }
}

const OPEN = "<skills_instructions>";
const CLOSE = "</skills_instructions>";
const SECTION = "### Available skills";
const ENTRY = /^- (.+?): .*\(file: .+\)$/;

/** The lines of the skills section, up to the next heading or the block's end. */
function sectionOf(texts: readonly string[]): readonly string[] | undefined {
  const text = texts.find((t) => t.includes(OPEN) && t.includes(CLOSE));
  if (text === undefined) return undefined;
  const lines = text.slice(text.indexOf(OPEN), text.indexOf(CLOSE)).split("\n");
  const start = lines.indexOf(SECTION);
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("### "));
  return (end === -1 ? rest : rest.slice(0, end)).filter(
    (line) => line.trim() !== "",
  );
}

/** The skills `request`, the body of Codex's first one, listed for the model. */
export function listedSkills(request: string | undefined): SkillFacts {
  if (request === undefined) return blind("codex sent the model no request");
  const section = sectionOf(textsOf(request)) ?? ["no section"];
  const items = section.flatMap((line) => ENTRY.exec(line)?.[1] ?? []);
  return items.length === section.length
    ? { observable: true, items }
    : blind("codex's request holds no skill listing testbud can read");
}
