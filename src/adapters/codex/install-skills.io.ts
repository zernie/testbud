/**
 * A plugin's skills, installed where Codex discovers a project's skills: the
 * Codex counterpart of Claude's `--plugin-dir`. A skill is its whole folder,
 * since its steps may run a script or read a reference that sits in it.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

/**
 * Copy the folder `from` to `to`, a link as the content it points at: its
 * target may be outside the run. `cpSync`'s `dereference` follows only the
 * path it is given, never a link inside it. A link to a folder being copied
 * is left out, or the copy would never end.
 */
function copyFollowed(
  from: string,
  to: string,
  inside: readonly string[] = [],
): void {
  const real = realpathSync(from);
  if (inside.includes(real)) return;
  mkdirSync(to, { recursive: true });
  readdirSync(from).forEach((name) => {
    const [src, dest] = [join(from, name), join(to, name)];
    if (statSync(src).isDirectory()) copyFollowed(src, dest, [...inside, real]);
    else copyFileSync(src, dest);
  });
}

/**
 * Install each skill of `pluginDir` into `<cwd>/.agents/skills/<name>/`, the
 * layout's skill root (`./layout.ts`), and return how many there were.
 */
export function installCodexSkills(pluginDir: string, cwd: string): number {
  const root = join(pluginDir, "skills");
  if (!existsSync(root)) return 0;
  const skills = readdirSync(root).filter((name) =>
    existsSync(join(root, name, "SKILL.md")),
  );
  skills.forEach((name) => {
    copyFollowed(join(root, name), join(cwd, ".agents", "skills", name));
  });
  return skills.length;
}
