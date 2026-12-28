/**
 * How each list of a scan merges: which files an entry is about, what it says
 * about them, and which reading wins when two harnesses judge it differently.
 *
 * Typed over every list field of a scan, so a new one does not compile until
 * it has a row. A FINDING's verdict is part of what it says: two harnesses that
 * judge one file differently are two findings, each with its own names. An
 * INVENTORY entry has a `rank` instead: it is one thing, and the worse status
 * is the one shown.
 */
import type { DeadReference } from "./core/instruction-references.js";
import type { DocumentedCommand } from "./core/documented-commands.js";
import type { NotLoadedSurface } from "./core/read-surface.js";
import type { HookStatus } from "./scan.js";
import type { HookLine } from "./scan-core.js";
import type { ListRule } from "./scan-merge-list.js";
import type { ListField, ScanReport } from "./scan-report.js";

/** Each member of a union without its harnesses: a plain `Omit` merges them. */
type Unheld<T> = T extends unknown ? Omit<T, "harnesses"> : never;

/** What one row of a scan's list looks like, whichever harness read it. */
type EntryOf<K extends ListField> = Unheld<ScanReport[K][number]>;

export type ListRules = {
  readonly [K in ListField]: ListRule<EntryOf<K>>;
};

const HOOK_STATUS_RANK = {
  ok: 0,
  "not-observable": 1,
  missing: 2,
} as const satisfies Readonly<Record<HookStatus, number>>;

const HOOK_LINE_RANK = {
  compiled: 0,
  "hand-written": 1,
  stale: 2,
} as const satisfies Readonly<Record<HookLine["kind"], number>>;

/** A hook registration: the config file and the entry in it. */
const registration = (h: {
  readonly file: string;
  readonly event: string;
  readonly command: string;
}) => ({ files: [h.file], says: [h.event, h.command] });

const FRONTMATTER = {
  files: (i: { readonly path: string }) => [i.path],
  about: (i: { readonly missing: readonly string[] }) => i.missing,
};

export const LIST_RULES: ListRules = {
  hooks: {
    files: (h) => [h.script],
    about: () => [],
    rank: (h) => HOOK_STATUS_RANK[h.status],
  },
  hookInventory: {
    files: (h) => registration(h).files,
    about: (h) => registration(h).says,
    rank: (h) => HOOK_LINE_RANK[h.line.kind],
  },
  declaredHooks: {
    files: (h) => [h.file],
    about: (h) => h.names,
    rank: (h) => (h.switched.kind === "off" ? 1 : 0),
  },
  handWrittenHooks: {
    files: (h) => registration(h).files,
    about: (h) => registration(h).says,
  },
  staleHooks: {
    files: (h) => registration(h).files,
    about: (h) => [...registration(h).says, h.ref],
  },
  skillRefIssues: { files: (i) => [i.path], about: (i) => [i.message] },
  instructionImportIssues: {
    files: (i) => [i.from],
    about: (i) => [i.line, i.token, i.path, i.resolution.kind, i.seenIn],
  },
  hookEventIssues: {
    files: (i) => [i.configFile],
    about: (i) => [i.event, i.verdict, i.severity, i.suggestion],
  },
  vocabularyNotes: { files: (n) => [n.where], about: (n) => [n.message] },
  notLoadedAgents: { files: (n) => [n.path], about: () => [] },
  frontmatterIssues: FRONTMATTER,
  frontmatterValueIssues: {
    files: (i) => [i.path],
    about: (i) => [i.field, i.value, i.suggestion],
  },
  skillMetaIssues: FRONTMATTER,
  mcpIssues: { files: (i) => [i.configFile], about: (i) => [i.message] },
  mcpHookIssues: {
    files: (i) => [i.configFile],
    about: (i) => [i.kind, i.server, i.message],
  },
  descriptionOverlaps: {
    files: (o) => o.paths,
    ids: (o) => o.ids ?? [],
    about: () => [],
  },
  descriptionBudgetIssues: {
    files: (i) => [i.path],
    about: (i) => [i.length, i.budget],
  },
  trifectaFindings: {
    files: (t) => [t.path],
    about: ({ kind, finding: f }) => [kind, f.severity, f.cause, f.message],
  },
  skillFenceIssues: {
    files: (i) => [i.path],
    about: (i) => [i.finding.key, i.finding.line],
  },
  pluginLayoutIssues: { files: (i) => [i.dir], about: () => [] },
  checkedFiles: { files: (f) => [f.path], about: () => [] },
  skippedFiles: {
    files: (f) => [f.path],
    about: (f) => [f.reason, f.reason === "unsupported-tool" ? f.tool : null],
  },
  unclaimedSurfaces: { files: (u) => [u.dir], about: (u) => [u.kind] },
  delegationRisks: {
    files: (d) => [d.path],
    about: ({ finding: f }) => [f.kind, f.name, ...f.via],
  },
  hookBlockFindings: {
    files: (h) => [h.configFile, ...(h.scriptPath ? [h.scriptPath] : [])],
    about: (h) => [h.event, h.kind],
  },
  hookMatcherFindings: {
    files: (m) => [m.at.path],
    about: (m) => [JSON.stringify(m.at.line), m.event, m.matcher, m.kind],
  },
  deprecatedKeyFiles: { files: (f) => [f.path], about: () => [] },
  malformedFrontmatter: { files: (i) => [i.path], about: (i) => [i.kind] },
  warnings: { files: () => [], about: (w) => [w.message] },
};

/** Merged apart from the table: the report leaves the list out when empty. */
export const NOT_LOADED_SURFACE: ListRule<NotLoadedSurface> = {
  files: (n) => [n.entry.path],
  about: (n) => [n.surface, n.entry.id, n.why],
};

/** Dead references merge apart from the table: the scan reads them lazily. */
export const DEAD_REFERENCE: ListRule<DeadReference> = {
  files: (r) => [r.from],
  about: (r) => [r.line, r.token, JSON.stringify(r.resolution)],
};

/** Documented commands merge apart from the table: the scan reads them lazily. */
export const DOCUMENTED_COMMAND: ListRule<DocumentedCommand> = {
  files: (c) => [c.from],
  about: (c) => [c.line, c.text, JSON.stringify(c.cwds)],
};
