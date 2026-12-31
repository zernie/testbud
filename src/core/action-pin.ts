/**
 * Which commit and version of the GitHub Action the workflow `testbud init`
 * writes, decided from the running build.
 *
 * The build writes `dist/release.json` with the commit it was built from, and
 * semantic-release tags that same commit (no plugin adds a release commit), so
 * a published testbud can name the exact Action it ships with. The version
 * is not in that file: semantic-release sets it after the build.
 *
 * Pure: the caller reads the two files and hands their text in.
 */
import * as Schema from "effect/Schema";
import { ciInstallYaml, type CiInstall } from "./ci-install.js";

/** The Action's ref for a build that cannot name its commit: the major tag the release moves. */
const FLOATING = "zernie/testbud@v1";

/** The package file, beside `cli.js`, that holds the build's commit. */
export const RELEASE_FILE = "release.json";

/** What the workflow can pin, by what the running build knows about itself. */
export type ActionPin =
  /** A published build that knows its commit. */
  | {
      readonly kind: "commit";
      readonly commit: string;
      readonly version: string;
    }
  /** A published build whose `release.json` is missing or invalid. */
  | { readonly kind: "version-only"; readonly version: string }
  /** A build from a checkout: neither its version nor its commit is on npm. */
  | { readonly kind: "unreleased" };

const releaseFile = Schema.fromJsonString(
  Schema.Struct({
    commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
  }),
);
const decodeRelease = Schema.decodeUnknownOption(releaseFile);

/** A version npm serves: `0.0.0-...` is the placeholder a checkout carries. */
const isPublished = Schema.is(
  Schema.String.check(
    Schema.isPattern(/^[1-9]\d*\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
  ),
);

/** The pin for this build. `releaseJson` is null when the file is not there. */
export function actionPin(
  build: Readonly<{ version: string; releaseJson: string | null }>,
): ActionPin {
  const { version } = build;
  if (!isPublished(version)) return { kind: "unreleased" };
  const release = decodeRelease(build.releaseJson);
  return release._tag === "Some"
    ? { kind: "commit", commit: release.value.commit, version }
    : { kind: "version-only", version };
}

/** The value of a step's `uses:`, with the version in a comment beside a commit. */
export function actionUses(pin: ActionPin): string {
  switch (pin.kind) {
    case "commit":
      return `zernie/testbud@${pin.commit} # v${pin.version}`;
    case "version-only":
    case "unreleased":
      return FLOATING;
  }
}

/**
 * The git tag of the running release, so `init` never installs skills newer
 * than itself, or null for a build from a checkout, which has no tag.
 */
export const releaseTag = (pin: ActionPin): string | null =>
  pin.kind === "unreleased" ? null : `v${pin.version}`;

/** Where the lint job's testbud comes from. */
export type LintCli =
  /** The repo declares testbud: install it, and the Action runs that copy. */
  | { readonly kind: "declared"; readonly install: CiInstall }
  /** Nothing declares it: the Action fetches the version the step names. */
  | { readonly kind: "undeclared" };

/** The `with: version:` lines, or none for a build npm does not have. */
function versionLines(pin: ActionPin): readonly string[] {
  switch (pin.kind) {
    case "commit":
      return [
        "  with:",
        `    version: "${pin.version}" # the testbud that runs; change it together with the commit above`,
      ];
    case "version-only":
      return [
        "  with:",
        `    version: "${pin.version}" # the testbud that runs`,
      ];
    case "unreleased":
      return [];
  }
}

/** The lint job's steps after Node is set up, each line indented by `indent`. */
export function lintStepsYaml(
  pin: ActionPin,
  cli: LintCli,
  indent: string,
): string {
  const uses = `- uses: ${actionUses(pin)}`;
  switch (cli.kind) {
    case "declared":
      return [
        `${indent}# Installs your dependencies, without their install scripts; the Action runs that testbud.`,
        ciInstallYaml(cli.install, indent, "skip"),
        `${indent}${uses}`,
      ].join("\n");
    case "undeclared":
      return [uses, ...versionLines(pin)]
        .map((line) => `${indent}${line}`)
        .join("\n");
  }
}
