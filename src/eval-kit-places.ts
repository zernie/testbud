/**
 * WHERE the live port's runs go: one place per sandbox its requests ask for,
 * a request's own or the eval's, readied before the first run so a refusal
 * spends nothing.
 */
import * as R from "remeda";

import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import { servicesRefusal } from "./core/eval-sandbox.js";
import type { ParsedPortOptions } from "./eval-kit-live-options.js";
import { KIT_CALLER } from "./eval-kit-tree.js";
import { probePlan, readyProbe, type ProbePlace } from "./eval-probe-place.js";

/**
 * Ready the place the runs of `o` with `sandbox` go. A place in the sandbox is refused
 * when the eval declares services: no run there could reach them.
 */
async function readyPlace(
  o: ParsedPortOptions,
  runs: number,
  sandbox: unknown,
): Promise<ProbePlace> {
  const { env } = o.place;
  const plan = probePlan({ env, sandbox }, KIT_CALLER, o.runtime);
  const place = await readyProbe(plan, o.live.evalDriver.runner, {
    host: o.host,
    budgetMs: Math.max(1, runs) * o.defaults.timeoutMs,
    proc: o.proc,
  });
  const why =
    place.execution.kind === "confined"
      ? servicesRefusal(o.services ?? [], KIT_CALLER)
      : undefined;
  if (why !== undefined) throw new Error(why);
  return place;
}

/** Each sandbox the runs of a port ask for, and the place it was readied as. */
type Places = Map<string, Promise<ProbePlace>>;

/** A port's places, by its options. */
const PLACES = new WeakMap<object, Places>();

const placesOf = (o: ParsedPortOptions): Places =>
  PLACES.get(o) ?? new Map<string, Promise<ProbePlace>>();

/** The sandbox a request's run goes in: its own, else the eval's. */
export const sandboxOf = (
  o: ParsedPortOptions,
  request: Pick<PlannedRequest, "sandbox">,
): unknown => request.sandbox ?? o.place.sandbox;

const keyOf = (sandbox: unknown): string => JSON.stringify(sandbox ?? null);

/** The place readied for `sandbox`, or one readied now for a single run. */
export function placeOf(
  o: ParsedPortOptions,
  sandbox: unknown,
): Promise<ProbePlace> {
  const known = placesOf(o).get(keyOf(sandbox));
  return known ?? readyPlace(o, 1, sandbox);
}

/** Ready one place per sandbox `requests` ask for, before any run; a refusal of one rejects. */
export async function readyAll(
  o: ParsedPortOptions,
  runs: number,
  requests: readonly PlannedRequest[],
): Promise<void> {
  const asked = requests.map((r) => sandboxOf(o, r));
  const places = R.uniqueBy(asked, keyOf).map(
    (sandbox) => [keyOf(sandbox), readyPlace(o, runs, sandbox)] as const,
  );
  PLACES.set(o, new Map(places));
  await Promise.all(places.map(([, place]) => place));
}
