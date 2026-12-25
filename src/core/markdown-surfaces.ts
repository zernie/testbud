/**
 * The default parse, markdown under a YAML header, for each kind: the one place
 * that turns a header key into a record field, and a record back into the header
 * a listing rule reads.
 */
import { pickBy } from "remeda";

import type { HarnessDialect } from "./dialect.js";
import {
  frontmatterAtStart,
  frontmatterBody,
  frontmatterList,
  frontmatterScalar,
  loadedFields,
  loadFrontmatter,
  readFrontmatter,
  type LoadVerdict,
} from "./frontmatter-read.js";
import type {
  SkillRecord,
  SurfaceHeader,
  SurfaceRecord,
  SurfaceRecords,
} from "./surface-source.js";
import type { ListedFile, ReadSurface } from "./read-surface.js";
import type { ListedSkill } from "./skill-listing.js";
import { agentRole } from "./tool-contract.js";

/** What a markdown header is read by. */
export type MarkdownDialect = Pick<
  HarnessDialect,
  "experimental_frontmatterLoad" | "mainSessionAgentKeys"
>;

function headerOf(verdict: LoadVerdict): SurfaceHeader {
  switch (verdict.kind) {
    case "absent":
    case "dropped":
      return { kind: verdict.kind };
    case "loaded-strict":
      return { kind: "loaded" };
    case "loaded-lenient":
      return { kind: verdict.kind, strictError: verdict.strictError };
  }
}

/** The header's fields, asked for by key; an absent one is `undefined`. */
interface Fields {
  readonly scalar: (key: string) => string | undefined;
  readonly list: (key: string) => readonly string[] | undefined;
  /** Whether the key is the boolean `true`; in a header no parser reads, its text decides. */
  readonly isTrue: (key: string) => boolean;
  readonly keys: readonly string[];
}

function fieldsOf(text: string, verdict: LoadVerdict): Fields {
  const strict = readFrontmatter(text);
  const loaded = loadedFields(verdict);
  const scalar = (key: string): string | undefined =>
    frontmatterScalar(strict, key);
  return {
    scalar,
    list: (key) => frontmatterList(loaded, key) ?? undefined,
    isTrue: (key) =>
      strict.data === null ? scalar(key) === "true" : strict.data[key] === true,
    keys: Object.keys(loaded.data ?? {}),
  };
}

function read(
  text: string,
  dialect: MarkdownDialect,
): { readonly base: SurfaceRecord; readonly fields: Fields } {
  const verdict = loadFrontmatter(text, dialect);
  const fields = fieldsOf(text, verdict);
  const body = frontmatterBody(text);
  const head = text.slice(0, text.length - body.length);
  return {
    base: {
      name: fields.scalar("name"),
      description: fields.scalar("description"),
      body,
      linesBefore: head.split("\n").length - 1,
      header: headerOf(verdict),
    },
    fields,
  };
}

const ONLY_BY_PERSON = "disable-model-invocation";

/** The default parse of every kind: a kind added to the records needs one here. */
export const MARKDOWN: {
  readonly [K in keyof SurfaceRecords]: (
    text: string,
    dialect: MarkdownDialect,
  ) => SurfaceRecords[K];
} = {
  skill: (text, dialect) => {
    const { base, fields } = read(text, dialect);
    return {
      ...base,
      userInvoked: fields.isTrue(ONLY_BY_PERSON),
      allowedTools: fields.list("allowed-tools"),
      disallowedTools: fields.list("disallowed-tools"),
      headerMayBeMissed:
        base.header?.kind !== "absent" && !frontmatterAtStart(text),
    };
  },
  agent: (text, dialect) => {
    const { base, fields } = read(text, dialect);
    return {
      ...base,
      tools: fields.list("tools"),
      disallowedTools: fields.list("disallowedTools"),
      model: fields.scalar("model"),
      color: fields.scalar("color"),
      role: agentRole(fields.keys, dialect),
    };
  },
  command: (text, dialect) => read(text, dialect).base,
};

/** The header keys a listing reads that a record also holds. */
const headerKeys = (
  record: SkillRecord,
): Readonly<Record<string, unknown>> => ({
  name: record.name,
  description: record.description,
  [ONLY_BY_PERSON]: record.userInvoked === true ? true : undefined,
});

/**
 * A skill as its harness's listing rules read it: the header as written, with
 * every key the adapter's own parse reads differently taken from the record.
 */
export function listedSkill({
  entry,
  loadedAs,
  text,
  record,
}: Pick<ListedFile, "entry" | "loadedAs" | "text"> &
  Pick<ReadSurface<"skill">, "record">): ListedSkill {
  const written = readFrontmatter(text);
  const asWritten = headerKeys(MARKDOWN.skill(text, {}));
  const own = pickBy(headerKeys(record), (v, key) => v !== asWritten[key]);
  const header = written.malformed ? null : (written.data ?? {});
  return {
    ...entry,
    dirName: loadedAs,
    frontmatter: Object.keys(own).length === 0 ? header : { ...header, ...own },
    body: record.body,
  };
}
