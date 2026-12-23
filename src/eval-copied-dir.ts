/**
 * A directory a run loads a COPY of, as an eval lock names it: one directory
 * of a setup, in that whole setup, because the project beside an extension
 * may be what carries it. What it hashes to is `SpecIO.copyHash`.
 */
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";

/** One copied directory of a setup: its project, or its `n`th extension. */
export class CopiedDir {
  constructor(
    readonly setup: Pick<PlannedRequest, "project" | "extensions">,
    readonly of: "project" | number,
  ) {}
}

/** `value`, which the spec encoder hands on unread, as the directory it must be. */
export function copiedDir(value: unknown): CopiedDir {
  if (value instanceof CopiedDir) return value;
  throw new Error("expected a copied directory");
}

/** What the setup's author wrote of the directory: its path, and the ignored paths it carries. */
export const namedDir = ({
  setup,
  of,
}: CopiedDir): {
  readonly dir?: string;
  readonly includeIgnored?: readonly string[];
} => (of === "project" ? setup.project : setup.extensions?.at(of)) ?? {};
