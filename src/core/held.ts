/**
 * A fact that holds under some of the harnesses that read a repository.
 *
 * A repository can be read by several harnesses at once, and they do not agree
 * on everything: one obeys a field another ignores. So a fact names the
 * harnesses it is true for, and there is always at least one.
 */
import type { NonEmpty } from "./harness-evidence.js";

/** `T`, with the names of the harnesses it holds for, in name order. */
export type Held<T> = T & { readonly harnesses: NonEmpty<string> };
