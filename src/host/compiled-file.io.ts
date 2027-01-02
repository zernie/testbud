/**
 * The one writer of compiled files (#1763). Every file `compile` produces goes
 * through here, because a {@link StampedMarkdown} is not a string and this is
 * the module that opens it.
 *
 * It looks at what it is about to replace. Text a person wrote is copied to
 * the folder it is given first, and a copy that cannot be made leaves the file as
 * it was. The copy is this checkout's own: git ignores the folder.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { sha256short } from "../core/hash.js";
import { readReplaced, type Replaced } from "../core/replaced-text.js";
import { stampedText, type StampedMarkdown } from "../core/stamped-markdown.js";
/** Where a person's replaced text is kept, which the composition root knows. */
export interface CopyPlace {
  /** The folder, from the root. */
  readonly dir: string;
  /** Called before a copy is written: git must not see the folder. */
  readonly ignored: (root: string) => void;
}

/** Where a compiled file goes: `path` from `root`. */
export interface CompiledTarget {
  readonly root: string;
  readonly path: string;
}

/** What writing one compiled file did. */
export type Written =
  | { readonly kind: "written" }
  /** A person's text was there. It is at `copy`, from the root. */
  | { readonly kind: "written-over-copy"; readonly copy: string };

/** What mirroring one compiled file did. */
export type Mirrored =
  | Written
  | { readonly kind: "already-there" }
  /** A file nobody put under a spec is a person's own, and stays. */
  | { readonly kind: "left-alone" };

const textAt = ({ root, path }: CompiledTarget): string | undefined => {
  const file = resolve(root, path);
  return existsSync(file) ? readFileSync(file, "utf-8") : undefined;
};

/** Keep `text` under a name only the same text can have, so no copy replaces another. */
function keepCopy(
  place: CopyPlace,
  { root, path }: CompiledTarget,
  text: string,
): string {
  const name = `${path.replaceAll(/[\\/]/g, "__")}.${sha256short(text)}.bak`;
  const copy = `${place.dir}/${name}`;
  mkdirSync(join(root, place.dir), { recursive: true });
  place.ignored(root);
  writeFileSync(join(root, copy), text);
  return copy;
}

/** The two ways a compiled file reaches the disk. */
export interface CompiledFiles {
  /** Write a compiled file where its spec says. */
  readonly write: (at: CompiledTarget, artifact: StampedMarkdown) => Written;
  /** Write a copy of a compiled file under another harness's name. */
  readonly mirror: (at: CompiledTarget, artifact: StampedMarkdown) => Mirrored;
}

/** One write: what goes to the file, and what it replaces. */
interface Put {
  readonly text: string;
  readonly replaced: Replaced;
}

/** Keep a person's text, then write. A copy that fails throws with the file untouched. */
function put(
  place: CopyPlace,
  at: CompiledTarget,
  { text, replaced }: Put,
): Written {
  const copy =
    replaced.kind === "hand-text"
      ? keepCopy(place, at, replaced.text)
      : undefined;
  const file = resolve(at.root, at.path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return copy === undefined
    ? { kind: "written" }
    : { kind: "written-over-copy", copy };
}

const putFor = (onDisk: string | undefined, artifact: StampedMarkdown): Put => {
  const text = stampedText(artifact);
  return { text, replaced: readReplaced(onDisk, text, sha256short) };
};

/** A file a person wrote and nobody put under a spec. */
const isTheirOwn = (r: Replaced): boolean =>
  r.kind === "hand-text" && r.why === "unstamped";

/** The writer, keeping what it replaces in `place`. */
export const compiledFiles = (place: CopyPlace): CompiledFiles => ({
  write: (at, artifact) => put(place, at, putFor(textAt(at), artifact)),
  mirror: (at, artifact) => {
    const onDisk = textAt(at);
    const next = putFor(onDisk, artifact);
    if (onDisk === next.text) return { kind: "already-there" };
    return isTheirOwn(next.replaced)
      ? { kind: "left-alone" }
      : put(place, at, next);
  },
});
