/**
 * An adapter written before `experimental_sources` existed still compiles, and
 * one that names every field of the port does too.
 */
import {
  conformance,
  type HarnessAdapter,
  type HarnessDialect,
  type InstructionChain,
  type PluginLayout,
  type SkillRecord,
  type SurfaceSource,
} from "testbud/harness/kit";

declare const chain: InstructionChain;
declare const dialect: HarnessDialect;

const layout: PluginLayout = {
  name: "odd",
  surfaces: { skill: [{ dir: ".odd/skills", scope: "project" }] },
  mcpFiles: [],
  manifests: [],
  pluginRootTokens: [],
  instructionFile: "AGENTS.md",
  owns: { files: [], dirs: [".odd"] },
  instructionChain: () => chain,
};

const before = {
  name: "odd",
  dialect,
  layout,
  subagents: false,
  harnessTesting: false,
  shellHooks: false,
  detect: (exists) => ({
    specificity: exists(".odd") ? 3 : 0,
    via: "settings",
  }),
  claims: (path) => path.startsWith(".odd/"),
  advisories: () => [],
} satisfies HarnessAdapter;
conformance.assert(before);

const skill: SurfaceSource<SkillRecord> = {
  discover: ({ repo, layout: scanned, roots, listed }) => [
    ...listed,
    ...roots.flatMap((root) =>
      repo
        .files(`${root}/${scanned.name}`)
        .map(
          (path) => ({ kind: "loaded", entry: { path, id: "one" } }) as const,
        ),
    ),
  ],
  parse: ({ entry, text, repo, asMarkdown }) =>
    repo.read(entry.path) === text ? asMarkdown() : { body: text },
};
conformance.assert({
  ...before,
  layout: { ...layout, experimental_sources: { skill } },
});

const later: SurfaceSource<SkillRecord> = {
  // @ts-expect-error the port is synchronous: core has read the disk already
  discover: async ({ listed }) => Promise.resolve(listed),
};
void later;
