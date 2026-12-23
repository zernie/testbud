/**
 * What the Integrity all-clear may claim: the kinds of named reference its checks
 * resolve, derived from the checks themselves so the sentence never names a
 * reference no check reads (a prose path, an npm script).
 */
import { unmeasuredHookLines } from "./coverage-evidence.js";
import {
  PRINTED_GRADED_RINGS,
  pluralizeLabel,
  ringDeductions,
  type DeductionId,
} from "./score-core.js";

/**
 * The kind of named reference each check resolves, as the plural noun the
 * all-clear prints, or `null` for a check that resolves none. Exhaustive, so a
 * new check decides what the all-clear may claim for it: the Integrity all-clear
 * names only these, never a prose path or an npm script, which no Integrity check
 * reads. Short on purpose: the row fits the first screen's 64 columns.
 */
const REFERENCE_KIND: { readonly [K in DeductionId]: string | null } = {
  "trifecta-unit": null,
  "trifecta-session": null,
  "missing-hook": "hooks",
  "hook-event": "hooks",
  "hook-block": null,
  "dead-matcher": "hooks",
  import: "imports",
  "skill-ref": "skill names",
  "no-description": null,
  overlap: null,
  "dead-tool": "tools",
  "disallowed-typo": "tools",
  "allowed-tools-typo": "tools",
  frontmatter: null,
  "frontmatter-value": null,
  "mcp-server": "MCP",
  "mcp-hook": "MCP",
  fence: null,
  "plugin-layout": null,
  unclaimed: null,
};

/**
 * `2 hand-written hook lines not checked`, or `null` when the audit left none:
 * lines testbud did not write are never read, so their scripts may be missing.
 * The count is the one `lint` prints.
 */
export function uncheckedHooks(
  scan: Parameters<typeof ringDeductions>[0],
): string | null {
  const n = unmeasuredHookLines(scan.hookInventory);
  return n === 0
    ? null
    : `${String(n)} hand-written hook ${pluralizeLabel(n, "line(s)")} not checked`;
}

/**
 * {@link uncheckedHooks} as the Structure ring's advisory finding, which `--json`,
 * the HTML report and `--verbose` render. It names a limit of the audit, not an
 * edit, so "Fix first" leaves it out; the first screen says it under the rings.
 */
export function uncheckedHooksFinding(
  scan: Parameters<typeof ringDeductions>[0],
): string | null {
  const unchecked = uncheckedHooks(scan);
  return unchecked === null
    ? null
    : `${unchecked}: testbud does not read what they run; a test that runs them (\`runHook\`, \`testbud test\`) checks them (advisory)`;
}

/** The kinds of named reference the Integrity rings resolved on this scan, deduplicated. */
export function wiringChecked(
  scan: Parameters<typeof ringDeductions>[0],
): readonly string[] {
  const rings = ringDeductions(scan);
  const keys = PRINTED_GRADED_RINGS.find((r) => r.label === "Integrity")?.keys;
  const kinds = (keys ?? []).flatMap((k) =>
    rings[k].map((d) => REFERENCE_KIND[d.id]),
  );
  // "hooks" speaks for every hook line, so one unread line takes it back.
  const partial = uncheckedHooks(scan) !== null ? "hooks" : null;
  return [
    ...new Set(kinds.filter((k): k is string => k !== null && k !== partial)),
  ];
}

/**
 * The Integrity all-clear: `a, b and c all resolve`. It names the kinds of
 * reference only; whether the skills can trigger is the ring's number, and
 * `--verbose` prints the Triggering ring on its own line.
 */
export function wiringResolved(
  scan: Parameters<typeof ringDeductions>[0],
): string {
  return `${andList(wiringChecked(scan))} all resolve`;
}

/** `a, b and c`. */
function andList(items: readonly string[]): string {
  const last = items.at(-1) ?? "";
  return items.length < 2
    ? last
    : `${items.slice(0, -1).join(", ")} and ${last}`;
}
