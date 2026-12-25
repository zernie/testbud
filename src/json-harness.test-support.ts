/**
 * A harness that keeps several skills, agents and commands in one JSON file, as
 * an adapter written against the kit would.
 */
import { Option, Schema } from "effect";

import type { HarnessAdapter } from "./core/adapter.js";
import type { PluginLayout } from "./core/layout.js";
import type {
  FoundSurface,
  SurfaceRecords,
  SurfaceSource,
  SurfaceSources,
} from "./core/surface-source.js";
import { readerOf } from "./third-harness.test-support.js";

export const FILE = ".odd/agent.json";

const RowSchema = Schema.Struct({
  about: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  draft: Schema.optional(Schema.Boolean),
  byHand: Schema.optional(Schema.Boolean),
  tools: Schema.optional(Schema.Array(Schema.String)),
  model: Schema.optional(Schema.String),
});
const Rows = Schema.optional(Schema.Record(Schema.String, RowSchema));
const TeamSchema = Schema.Struct({
  skills: Rows,
  agents: Rows,
  commands: Rows,
});
export const TeamFile = Schema.fromJsonString(TeamSchema);
type Row = typeof RowSchema.Type;
export type Team = typeof TeamSchema.Type;

/** One section of the file; a file that is not one has no entries. */
const rowsOf = (
  text: string,
  section: keyof Team,
): Readonly<Record<string, Row>> =>
  Option.getOrUndefined(Schema.decodeUnknownOption(TeamFile)(text))?.[
    section
  ] ?? {};

export const recordOf = (id: string, row: Row | undefined) => ({
  name: id,
  description: row?.about,
  body: row?.text ?? "",
  userInvoked: row?.byHand,
  tools: row?.tools,
  model: row?.model,
});

/** One section as a source; a draft is found and not loaded. */
export const inJson = <K extends keyof SurfaceRecords>(
  section: keyof Team,
): SurfaceSource<SurfaceRecords[K]> => ({
  discover: ({ repo, listed }) => [
    ...listed,
    ...Object.entries(rowsOf(repo.read(FILE) ?? "", section)).map(
      ([id, row]): FoundSurface => {
        const entry = { path: FILE, id };
        return row.draft === true
          ? { kind: "not-loaded", entry, why: "it is a draft" }
          : { kind: "loaded", entry };
      },
    ),
  ],
  parse: ({ entry: { id }, text, asMarkdown }) =>
    id === undefined ? asMarkdown() : recordOf(id, rowsOf(text, section)[id]),
});

export const SOURCES: SurfaceSources = {
  skill: inJson<"skill">("skills"),
  agent: inJson<"agent">("agents"),
  command: inJson<"command">("commands"),
};

const base = readerOf("AGENTS.md");
export const layout: PluginLayout = {
  ...base.layout,
  name: "odd",
  surfaces: {},
  owns: { files: [], dirs: [".odd"] },
  experimental_sources: SOURCES,
};
export const odd: HarnessAdapter = {
  ...base,
  name: "odd",
  layout,
  dialect: {
    ...base.dialect,
    name: "odd",
    skillListing: {
      entry: ({ frontmatter }) =>
        frontmatter?.["disable-model-invocation"] === true
          ? null
          : `${String(frontmatter?.["name"])}: ${String(frontmatter?.["description"])}`,
      capturedFrom: "a test",
    },
  },
};
/** The odd harness with some of its sources replaced. */
export const withSources = (sources: SurfaceSources): PluginLayout => ({
  ...layout,
  experimental_sources: { ...SOURCES, ...sources },
});
