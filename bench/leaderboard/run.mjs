/**
 * v0 plugin-health-leaderboard GENERATOR (manual, needs network + a built dist/).
 *
 * Downloads each repository `test/real-repos/repos.json` marks `leaderboard`, at
 * its commit, finds every on-disk plugin root (a dir holding
 * `.claude-plugin/plugin.json`), ranks them with the deterministic
 * structural-health engine (no model, the free column), and writes RESULTS.md — a
 * grade-distribution summary + the full ranked Markdown table + reproducible
 * provenance (repo + SHA). We publish SCORES only; no plugin code is vendored.
 *
 *   node bench/leaderboard/run.mjs
 *
 * NOT a CI step (it reaches the network). The engine it drives (rankPlugins /
 * formatLeaderboardMarkdown) IS unit-tested in src/leaderboard.test.ts.
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

import {
  rankPlugins,
  formatLeaderboardMarkdown,
} from "../../dist/leaderboard.js";
import { diskView } from "../../dist/host/disk-view.io.js";
import { RULE_SET } from "../../dist/rules/index.js";
import {
  cacheDir,
  downloadOne,
} from "../../dist/testing/real-repos-download.test-support.js";
import { readRealRepos } from "../../dist/testing/real-repos-list.test-support.js";

const here = dirname(fileURLToPath(import.meta.url));
const provenance = [];
const pluginDirs = [];

for (const pinned of readRealRepos().repos.filter((r) => r.leaderboard)) {
  const { repo, commit } = pinned;
  const got = await downloadOne(pinned, { into: cacheDir() });
  if (got.kind === "not-run") {
    console.error(`skip ${repo}: ${got.why}`);
    continue;
  }
  const dest = got.dir;
  const sha = commit.slice(0, 9);
  // Every dir holding `.claude-plugin/plugin.json` is a plugin root.
  const found = execSync(
    `find "${dest}" -path '*/.claude-plugin/plugin.json' -not -path '*/node_modules/*'`,
    { encoding: "utf-8" },
  )
    .split("\n")
    .filter(Boolean)
    .map((p) => dirname(dirname(p)));
  for (const d of found) pluginDirs.push(d);
  provenance.push({ repo, sha, plugins: found.length });
  console.error(`${repo}@${sha} — ${String(found.length)} plugin(s)`);
}

const scores = rankPlugins(pluginDirs, { viewOf: diskView, rules: RULE_SET });

// Grade distribution (the headline: how healthy is the ecosystem slice?).
const dist = { A: 0, B: 0, C: 0, D: 0, F: 0 };
for (const s of scores) dist[s.grade]++;
const distLine = Object.entries(dist)
  .map(([g, n]) => `${g}: ${String(n)}`)
  .join(" · ");

const md = [
  "# Plugin health leaderboard — v0",
  "",
  `_Generated ${new Date().toISOString().slice(0, 10)} by \`bench/leaderboard/run.mjs\`. ` +
    `Deterministic structural health only (no model) — the free column of \`testbud audit\`._`,
  "",
  "## Corpus",
  "",
  "Public Claude Code plugin repos with on-disk `.claude-plugin/plugin.json` roots. " +
    "Scores only; no plugin code is vendored.",
  "",
  "| repo | sha | plugins |",
  "| :-- | :-- | --: |",
  ...provenance.map(
    (p) =>
      `| [${p.repo}](https://github.com/${p.repo}) | \`${p.sha}\` | ${String(p.plugins)} |`,
  ),
  "",
  `**${String(scores.length)} plugins ranked.** Grade distribution: ${distLine}.`,
  "",
  "> ⚠️ v0 scope: a `wshobson/agents`-heavy sample (the ecosystem's largest single " +
    "collection) + `superpowers`. Broadening to more authors is the next step. This " +
    "proves the at-scale engine and surfaces the health distribution; it is not yet " +
    "the definitive ecosystem ranking.",
  "",
  "## Ranking",
  "",
  formatLeaderboardMarkdown(scores),
  "",
].join("\n");

const outPath = join(here, "RESULTS.md");
writeFileSync(outPath, md);
console.error(`\nwrote ${relative(process.cwd(), outPath)}`);
