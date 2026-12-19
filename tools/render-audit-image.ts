/**
 * Renders the README's terminal sample, `testbud-audit-terminal.png`, from a
 * real plain `testbud audit` run, and writes the plain text it drew beside it
 * (`testbud-audit-terminal.txt`). Human-run; never in CI. Its test reruns the
 * audit and fails when that text no longer matches, so a change to the
 * audit's output cannot leave the picture stale.
 *
 * This is the ONE sample run: the site hero cuts its lines from the same
 * `.txt`, and docs/audit.md shows the same fixture's first screen. The fixture,
 * `test/fixtures/acme-app`, is a CLAUDE.md importing a file that is not there,
 * a subagent asking for the tool "Bassh" and a skill described as "Helps.".
 *
 *   npm run build && node tools/render-audit-image.ts
 *
 * Steps: run the built CLI on `test/fixtures/acme-app` with colour
 * forced on, keep the first screen from its title line to the `Fix first`
 * footer (the title and grade, the ring rows, the fixes), turn the ANSI
 * colours into HTML with `ansi-to-html`, and screenshot that in Chromium
 * through Playwright. Every kept line fits the first screen's 64 columns, so
 * nothing wraps. The lines around it are left out: the harness line above the
 * title says how the harness was detected, and the closing note about
 * executing checks is a long URL.
 *
 * Playwright comes with the `site/` workspace; its Chromium once per machine:
 * `npx playwright install chromium`. A Chromium installed elsewhere is used
 * when `CHROMIUM_PATH` names it.
 */
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import Convert from "ansi-to-html";

const ROOT = resolve(import.meta.dirname, "..");
const FIXTURE = resolve(ROOT, "test/fixtures/acme-app");
const OUT = resolve(ROOT, "testbud-audit-terminal.png");
/** The folder name the audit prints as its title: a reader's repo, not our fixture's name. */
const SHOWN_NAME = "acme-app";
/** The text the picture shows, committed so a test can compare it. */
export const DRAWN_TEXT = resolve(ROOT, "testbud-audit-terminal.txt");
/** The command that brings the picture back in line, named in every error. */
export const REGENERATE = "npm run build && node tools/render-audit-image.ts";

/** GitHub dark palette, so the picture matches the page around it. */
const PALETTE = {
  fg: "#c9d1d9",
  bg: "#0d1117",
  red: "#f85149",
  green: "#3fb950",
  yellow: "#d29922",
  gray: "#8b949e",
};

/**
 * The audit's coloured terminal output on the fixture. It runs on a throwaway
 * copy, because `audit` writes its report and state under `.testbud/`; the
 * copy keeps the fixture's folder name, which the title line prints.
 */
export function runAudit(flags: readonly string[] = []): string {
  const env: NodeJS.ProcessEnv = { ...process.env, FORCE_COLOR: "1" };
  delete env.NO_COLOR;
  const tmp = mkdtempSync(join(tmpdir(), "testbud-readme-picture-"));
  const dir = join(tmp, SHOWN_NAME);
  try {
    cpSync(FIXTURE, dir, {
      recursive: true,
      verbatimSymlinks: true,
      filter: (src) => basename(src) !== ".testbud",
    });
    return execFileSync(
      process.execPath,
      [
        resolve(ROOT, "dist/cli.js"),
        "audit",
        "--no-html",
        "--no-json",
        ...flags,
      ],
      { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * The first screen from its title line (the folder name, then the grade) to the
 * `Fix first` footer that names `--verbose`. The harness line above it and
 * the executing-checks note under it are left out.
 */
export function firstScreen(output: string): string[] {
  const lines = output.split("\n");
  const text = lines.map((l) => stripVTControlCharacters(l));
  const start = text.findIndex((l) => l.startsWith(`${SHOWN_NAME} `));
  const fix = text.findIndex((l, i) => i > start && l === "Fix first");
  const end = text.findIndex(
    (l, i) => i > fix && l.trimEnd().endsWith("run with --verbose"),
  );
  if (start < 0 || fix < 0 || end < 0) {
    throw new Error(
      `render-audit-image: the audit output no longer has the '${SHOWN_NAME}' title, a 'Fix first' block and its '--verbose' footer; update firstScreen()`,
    );
  }
  return lines.slice(start, end + 1);
}

/** What the picture shows, without colour: the form the test compares. */
export function drawnText(output: string): string {
  return (
    firstScreen(output)
      .map((l) => stripVTControlCharacters(l).trimEnd())
      .join("\n") + "\n"
  );
}

function page(body: string): string {
  const p = PALETTE;
  const dot = (c: string) => `<span style="color:${c}">●</span>`;
  return `<html><body style="margin:0;background:transparent">
<div id="t" style="display:inline-block;background:${p.bg};border-radius:10px;padding:0 0 18px;font:14px/1.5 'DejaVu Sans Mono',Menlo,monospace;color:${p.fg}">
<div style="padding:10px 14px">${dot("#ff5f56")} ${dot("#ffbd2e")} ${dot("#27c93f")}</div>
<pre style="margin:0;padding:0 22px;font:inherit"><span style="color:${p.gray}">$</span> npx testbud audit\n\n${body}</pre>
</div></body></html>`;
}

async function main(): Promise<void> {
  const output = runAudit();
  const ansi = firstScreen(output).join("\n");
  const html = new Convert({
    fg: PALETTE.fg,
    bg: PALETTE.bg,
    escapeXML: true,
    colors: {
      1: PALETTE.red,
      2: PALETTE.green,
      3: PALETTE.yellow,
      8: PALETTE.gray,
    },
  }).toHtml(ansi);
  const { chromium } = await import("playwright").catch(() => {
    throw new Error(
      "render-audit-image: Playwright is missing. Run `npm install` at the repo root (the site/ workspace brings it), then retry.",
    );
  });
  const executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch(
    executablePath === undefined ? {} : { executablePath },
  );
  try {
    const tab = await browser.newPage({ deviceScaleFactor: 2 });
    await tab.setContent(page(html));
    await tab.locator("#t").screenshot({ path: OUT, omitBackground: true });
  } finally {
    await browser.close();
  }
  writeFileSync(DRAWN_TEXT, drawnText(output));
  process.stdout.write(
    `wrote ${OUT} (${String(readFileSync(OUT).length)} bytes) and ${DRAWN_TEXT}\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
