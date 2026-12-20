/**
 * This process's {@link ProcessFacts}: read here, at the edge, so a root
 * hands values in and the code below it never reads the `process` global.
 */
import type { ProcessFacts } from "../core/process-facts.js";

/**
 * This process, read now: a SNAPSHOT, the environment copied, so every fact
 * in it is from the same moment and a later write to `process.env` changes
 * none of them.
 */
export function processFacts(): ProcessFacts {
  return {
    env: { ...process.env },
    cwd: process.cwd(),
    platform: process.platform,
    execPath: process.execPath,
  };
}
