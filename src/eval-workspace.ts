/**
 * The refusals of a run on a repo workspace (testbud#416), decided before a
 * token is spent: a link out of the world, a harness the repo does not
 * declare, a temp dir inside the repo, a disk too small for the copies.
 *
 * Pure decisions are in `src/core/workspace.ts`; the machine work goes through
 * its `WorkspaceHost` port.
 */
import { relative } from "node:path";
import { normalizeHarnessList } from "./adapter-registry.js";
import {
  harnessRefusal,
  WorkspaceRefusalError,
  type RepoTemplate,
  type WorkspaceHost,
  type WorkspaceRefusal,
} from "./core/workspace.js";

function refuse(r: WorkspaceRefusal): never {
  throw new WorkspaceRefusalError(r);
}

/**
 * Refused when a link the trials would get leaves the world. Read on the
 * patched template, not the commit: the patch can add a link.
 */
export function refuseOutsideLinks(
  host: Pick<WorkspaceHost, "linksOutside">,
  template: RepoTemplate,
  at: { readonly top: string; readonly installs: readonly string[] },
): void {
  const links = host.linksOutside(template, at.top, at.installs);
  if (links.length > 0) refuse({ kind: "link-outside-world", links });
}

/**
 * The checks on a workspace's work tree: its
 * `.testbudrc.json` at `sha` declares no harness this runner does not drive,
 * and the trial dirs are not made inside it.
 */
export function refuseForeignTop(
  host: Pick<WorkspaceHost, "showFile" | "tmpRoot">,
  top: string,
  at: { readonly sha: string; readonly driven: string },
): void {
  const harness = harnessRefusal(declaredAt(host, top, at.sha), at.driven);
  if (harness !== undefined) refuse(harness);
  const tmp = host.tmpRoot();
  if (!relative(top, tmp).startsWith(".."))
    refuse({ kind: "trial-dir-inside-repo", dir: tmp });
}

/** The harnesses the world's own `.testbudrc.json` declares; none when it has none or does not parse. */
function declaredAt(
  host: Pick<WorkspaceHost, "showFile">,
  top: string,
  sha: string,
): readonly string[] {
  const text = host.showFile(top, sha, ".testbudrc.json");
  return text === undefined ? [] : harnessKeys(text);
}

function harnessKeys(text: string): readonly string[] {
  try {
    const cfg: unknown = JSON.parse(text);
    const harnesses =
      typeof cfg === "object" && cfg !== null && "harnesses" in cfg
        ? cfg.harnesses
        : undefined;
    return typeof harnesses === "object" && harnesses !== null
      ? normalizeHarnessList(Object.keys(harnesses))
      : [];
  } catch {
    return [];
  }
}

/**
 * Each trial in flight holds a world and a copy of every install, and what
 * the agent writes can hold as much again: refuse when the temp file system
 * cannot hold `concurrency × 2 ×` that.
 */
export function refuseLowDisk(
  ctx: {
    readonly host: Pick<WorkspaceHost, "treeBytes" | "freeBytes">;
    readonly concurrency: number;
  },
  template: RepoTemplate,
  source: { readonly top: string; readonly installs: readonly string[] },
): void {
  const { host } = ctx;
  const one = source.installs.reduce(
    (sum, i) => sum + host.treeBytes(`${source.top}/${i}`),
    host.treeBytes(template.root),
  );
  const neededBytes = ctx.concurrency * 2 * one;
  const freeBytes = host.freeBytes(template.root);
  if (freeBytes < neededBytes)
    refuse({ kind: "not-enough-disk", neededBytes, freeBytes });
}
