/**
 * `unread-surface` — a folder of skills, subagents or commands that none of the
 * harnesses of this run reads, so nothing in it is graded. Reported once per
 * folder, with the ways out that work for it.
 *
 * The DETECTOR is core's `unclaimedSurfaceFindings`, run by the scan over a
 * bounded walk; a file a harness already loads through a link or a copy never
 * reaches this module. This module is the POLICY around it: how it reads.
 * `external-decidable`: which folders exist is a fact of the file system, and
 * which are read is the layouts'.
 *
 * In the `nudge` group: such a folder may belong to a tool testbud does not
 * know, which reads it well (`folderReader`). It costs no points. See
 * docs/rules/unread-surface.md.
 */
import { capitalize } from "remeda";

import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import { folderReader } from "../core/folder-reader.js";

type Unread = ScanInput["unclaimedSurfaces"][number];

const NOUN = {
  skill: "skill",
  agent: "subagent",
  command: "command",
} as const satisfies Readonly<Record<Unread["kind"], string>>;

/** `1 skill`, `14 skills`. */
const counted = ({ kind, files }: Unread): string =>
  `${String(files.length)} ${NOUN[kind]}${files.length === 1 ? "" : "s"}`;

/**
 * Listing the harness that does read the folder, beside the run's own: the key
 * replaces what testbud detects, so a list of the new one alone drops them.
 */
const listReader = ({ readBy, harnesses }: Unread): readonly string[] =>
  readBy.length === 0
    ? []
    : [
        `add ${readBy.join(" or ")} beside ${harnesses.join(", ")} to \`harnesses\` in .testbudrc.json`,
      ];

/**
 * A folder no known harness reads may be what a tool writes the others from:
 * true in a fresh clone that ignores the written copies, or after an edit that
 * was not synced. Moving it would be the wrong cure there, so that comes first.
 */
function syncFirst({ readBy, files }: Unread): string {
  if (readBy.length > 0) return "";
  const what = files.length === 1 ? "it" : "them";
  return ` If a tool copies ${what} to your agents, run that tool first. If not:`;
}

/** Having it read where it is, when no known harness reads it by itself. */
function declareRoot({
  declare,
  harnesses,
  readBy,
}: Unread): readonly string[] {
  if (declare === undefined || readBy.length > 0) return [];
  const others = Object.fromEntries(harnesses.map((h) => [h, {}]));
  const config = JSON.stringify({
    harnesses: { ...others, [declare.harness]: { roots: [declare.root] } },
  });
  return [`put \`${config}\` in .testbudrc.json`];
}

/** Moving it where a harness of the run looks. */
function move({ homes, files }: Unread): readonly string[] {
  const quoted = homes.map((h) => `\`${h}/\``);
  return quoted.length === 0
    ? []
    : [`move ${files.length === 1 ? "it" : "them"} to ${quoted.join(" or ")}`];
}

/** What is known of who reads the folder. */
function readerLine(unread: Unread): string {
  const names = unread.harnesses.join(", ");
  const what = unread.files.length === 1 ? "it" : "them";
  switch (folderReader(unread).kind) {
    case "known":
      return `none of your agents (${names}) reads ${what}.`;
    case "unknown":
      return `testbud does not know which agent reads ${what} (your agents: ${names}).`;
  }
}

/** The whole line: what is known, then every way out. */
function messageOf(unread: Unread): string {
  const what = readerLine(unread);
  const ways = [
    ...listReader(unread),
    ...declareRoot(unread),
    ...move(unread),
  ].join(", or ");
  if (ways === "") return what;
  const sync = syncFirst(unread);
  return `${what}${sync} ${sync === "" ? capitalize(ways) : ways}.`;
}

const findings = (scan: ScanInput): readonly Finding[] =>
  scan.unclaimedSurfaces.map((unread) => ({
    kind: "finding",
    path: unread.dir,
    subject: counted(unread),
    message: messageOf(unread),
    harnesses: unread.harnesses,
  }));

export const unreadSurface = defineRule({
  id: "unread-surface",
  group: "nudge",
  bucket: "external-decidable",
  surface: ["skill", "subagent"],
  defaultSeverity: "warn",
  // No reader known here is not a defect: another tool may read the folder.
  advisory: true,
  cure: "edit",
  summary:
    "Every folder of skills, subagents or commands is read by a harness this repository is for.",
  detector: "unclaimedSurfaceFindings",
  scored: {
    // Never charged. Emptied where the rule does not fire, so an off rule or a
    // folder override takes the folder off the whole report.
    narrow: (scan, firesAt) => ({
      unclaimedSurfaces: scan.unclaimedSurfaces.filter((u) => firesAt(u.dir)),
    }),
  },
  findings,
});
