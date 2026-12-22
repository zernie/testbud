/**
 * Regenerate the browser-parity EXPECTED fixture.
 *
 * Runs the engine in NODE over the sample file-map and writes the resulting
 * AuditReport — exactly what `runAudit` produces (same testbudVersion + the
 * meta.dir slug override). The browser-parity test then computes the SAME report
 * in-browser and asserts deep equality. Beside it goes what the real CLI prints by
 * default for the same files on disk, so the test can hold the demo's screen to it. Run:  node site/scripts/gen-parity-expected.mjs
 */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { format } from "prettier";

import { scanFiles } from "../../dist/scan-files.js";
import { buildAuditReport } from "../../dist/audit-report.js";
import { applyRules } from "../../dist/core/apply-rules.js";
import { defaultSeverities } from "../../dist/core/rule.js";
import { ruleResolver } from "../../dist/overrides.js";
import { RULES, RULE_GROUPS } from "../../dist/rules/index.js";

const SLUG = "acme/widgets";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const files = JSON.parse(
  readFileSync(
    here("../../test/fixtures/site-sample/sample-repo.files.json"),
    "utf-8",
  ),
);

const report = scanFiles(files);
// The same rule set at its defaults that runAudit hands the engine.
const shown = applyRules(
  RULES,
  RULE_GROUPS,
  ruleResolver(defaultSeverities(RULES)),
  report,
);
const audit = buildAuditReport(shown, {
  harness: "claude-code",
  testbudVersion: "live",
});
// Mirror runAudit's meta.dir override.
const withSlug = { ...audit, meta: { ...audit.meta, dir: SLUG } };

// Write through PRETTIER, not `JSON.stringify` alone. The repo gates CI on
// `prettier --check .`, and prettier's JSON printer is not `JSON.stringify(…, 2)`
// (it collapses short arrays onto one line). So every regeneration used to leave
// a committed file that fails the format check LATER and far from the cause —
// the same shape as the stale-prebundle defect this fixture's own test hit.
// Formatting here removes the state instead of asking the next person to
// remember a follow-up command. Not `.prettierignore`: the fixture is committed
// and reviewed, so its diffs should look like every other file's.
const out = here("../src/demo/__fixtures__/sample-repo.expected.json");
writeFileSync(
  out,
  await format(JSON.stringify(withSlug, null, 2), {
    parser: "json",
    filepath: out,
  }),
);
console.log(
  `wrote expected: grade ${withSlug.score.grade} (${withSlug.score.overall}), ${withSlug.recommendations.length} recs`,
);

// The same files on disk, audited by the CLI itself as a user would.
const tmp = mkdtempSync(join(tmpdir(), "testbud-parity-"));
try {
  const name = SLUG.split("/")[1];
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(tmp, name, path)), { recursive: true });
    writeFileSync(join(tmp, name, path), text);
  }
  const { NO_COLOR: _, ...env } = process.env;
  const printed = execFileSync(
    process.execPath,
    [here("../../dist/cli.js"), "audit", name, "--harness=claude-code"],
    { cwd: tmp, encoding: "utf-8", env: { ...env, FORCE_COLOR: "1" } },
  );
  writeFileSync(
    here("../src/demo/__fixtures__/sample-repo.printed.txt"),
    printed,
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
