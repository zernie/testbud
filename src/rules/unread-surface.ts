/**
 * `unread-surface` — a folder of skills, subagents or commands that none of the
 * harnesses of this run reads, so nothing in it loads and nothing in it is
 * graded. Reported once per folder, with the ways out that work for it.
 *
 * The DETECTOR is core's `unclaimedSurfaceFindings`, run by the scan over a
 * bounded walk; a file a harness already loads through a link or a copy never
 * reaches this module. This module is the POLICY around it: how it reads.
 * `external-decidable`: which folders exist is a fact of the file system, and
 * which are read is the layouts'.
 *
 * In the `nudge` group: such a folder may belong to a tool testbud does not
 * know, which reads it well. It costs points only when no harness reads
 * anything else. See docs/rules/unread-surface.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

type Unread = ScanInput["unclaimedSurfaces"][number];

const NOUN = {
  skill: "skill",
  agent: "subagent",
  command: "command",
} as const satisfies Readonly<Record<Unread["kind"], string>>;

/** `1 skill`, `14 skills`. */
const counted = ({ kind, files }: Unread): string =>
  `${String(files.length)} ${NOUN[kind]}${files.length === 1 ? "" : "s"}`;

/** Declaring the harness that does read the folder, when testbud knows one. */
const declareReader = ({ readBy }: Unread): readonly string[] =>
  readBy.map(
    (name) =>
      `${name} reads this folder: add ${name} to \`harnesses\` in .testbudrc.json`,
  );

/**
 * Having it read where it is: declared as a root, or audited apart. The config
 * names the whole run, since the key replaces what testbud detects.
 */
function readInPlace({ declare, harnesses }: Unread): readonly string[] {
  if (declare === undefined) return [];
  const { harness, root, inRun } = declare;
  const others = Object.fromEntries(harnesses.map((h) => [h, {}]));
  const config = JSON.stringify({
    harnesses: { ...others, [harness]: { roots: [root] } },
  });
  const flag = inRun ? "" : ` --harness=${harness}`;
  return [
    `grade it in place with \`${config}\` in .testbudrc.json`,
    `audit it on its own with \`testbud audit ${root}${flag}\``,
  ];
}

/** Moving it where a harness of the run looks. */
function move({ homes }: Unread): readonly string[] {
  const quoted = homes.map((h) => `\`${h}/\``);
  return quoted.length === 0 ? [] : [`move it to ${quoted.join(" or ")}`];
}

/** The whole line: what is wrong, then every way out. */
function messageOf(unread: Unread): string {
  const names = unread.harnesses.join(", ");
  const what = `none of your agents (${names}) reads ${unread.files.length === 1 ? "it" : "them"}`;
  const ways = [
    ...declareReader(unread),
    ...readInPlace(unread),
    ...move(unread),
  ];
  return ways.length === 0
    ? `${what}.`
    : `${what}. To fix: ${ways.join("; or ")}.`;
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
  cure: "edit",
  summary:
    "Every folder of skills, subagents or commands is read by a harness this repository is for.",
  detector: "unclaimedSurfaceFindings",
  scored: {
    // Charged in Structure when nothing else is read: emptied where the rule
    // does not fire, so an off rule or a folder override moves no grade.
    narrow: (scan, firesAt) => ({
      unclaimedSurfaces: scan.unclaimedSurfaces.filter((u) => firesAt(u.dir)),
    }),
  },
  findings,
});
