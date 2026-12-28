/**
 * A project that switches its hooks off is told so wherever testbud speaks of
 * its hooks: the audit's first screen, its full report, its JSON, the opt-in
 * lint rule and the guard battery, each through its real entry, on every agent
 * whose switch testbud knows.
 */
import { describe, expect, it } from "vitest";

import { applyRules } from "./core/apply-rules.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { mapView } from "./core/map-view.js";
import { defaultSeverities } from "./core/rule.js";
import { buildAuditReport } from "./audit-report.js";
import { ruleResolver } from "./overrides.js";
import { RULE_GROUPS, RULES } from "./rules/index.js";
import { auditAlerts, formatScanReport } from "./scan.js";
import { scanFiles } from "./scan-files.js";
import { readerOf } from "./third-harness.test-support.js";
import { runPluginGuards } from "./verify-plugin-guards.js";

type Files = Readonly<Record<string, string>>;

const ID = RULES.find((r) => r.detector === "switchedOffHooks")?.id ?? "";
const COMMAND = { type: "command", command: "echo hi" };
const PROMPT = { type: "prompt", prompt: "Is it done?" };
const files = (
  { layout }: HarnessAdapter,
  setting: object,
  declared: readonly object[] = [COMMAND],
): Files => {
  const hooks = { Stop: [{ hooks: declared }] };
  const [settings] = layout.settings?.repo ?? [];
  if (settings === undefined) throw new Error("no settings file");
  return {
    [layout.instructionFile]: "# P\n",
    [settings.path]: settings.codec.render({ ...setting, hooks }),
  };
};

const CASES = [
  {
    adapter: readerOf("CLAUDE.md"),
    key: "disableAllHooks",
    setting: (off: boolean) => ({ disableAllHooks: off }),
  },
  {
    adapter: readerOf("AGENTS.md"),
    key: "features.hooks",
    setting: (off: boolean) => ({ features: { hooks: !off } }),
  },
];

/** What each surface says of the switch, by the surface's name. */
function saidOf(repo: Files, adapter: HarnessAdapter) {
  const scan = scanFiles({ ...repo }, adapter.layout, adapter.dialect);
  const shown = (on: boolean) =>
    applyRules(
      RULES,
      RULE_GROUPS,
      ruleResolver({ ...defaultSeverities(RULES), [ID]: on ? "warn" : false }),
      scan,
    );
  const byDefault = shown(false);
  const battery = runPluginGuards(mapView(repo, "/repo"), { adapter });
  return {
    "first screen": auditAlerts(byDefault).join("\n"),
    "full report": formatScanReport(byDefault),
    json: JSON.stringify(
      buildAuditReport(byDefault, {
        testbudVersion: "0.0.0",
      }).switchedOffHooks ?? [],
    ),
    rule: JSON.stringify(shown(true).ungraded),
    battery: battery.notes.join("\n"),
  };
}

describe.each(CASES)("$adapter.name", ({ adapter, key, setting }) => {
  it("says it on every surface when the project switches hooks off", () => {
    // Guards (#692): a report that lists the hooks and never says they are off.
    const silent = Object.entries(
      saidOf(files(adapter, setting(true)), adapter),
    ).filter(([, text]) => !text.includes(key));
    expect(silent).toEqual([]);
  });

  it.each([
    { declared: [PROMPT], count: "1 hook" },
    { declared: [COMMAND, PROMPT], count: "2 hooks" },
  ])("counts a hook that runs no command: $count", ({ declared, count }) => {
    // Guards: `prompt` and `http` hooks that never run, and nothing says so.
    const said = saidOf(files(adapter, setting(true), declared), adapter);
    expect(said["first screen"]).toContain(`: ${count} never run`);
    expect(said.battery).toContain(`: ${count} never run`);
    expect(said.rule).toContain(count);
  });

  it("says nothing of it when the project leaves them on", () => {
    // Guards: a warning printed over hooks that run.
    const loud = Object.entries(
      saidOf(files(adapter, setting(false)), adapter),
    ).filter(([, text]) => text.includes(key));
    expect(loud).toEqual([]);
  });
});
