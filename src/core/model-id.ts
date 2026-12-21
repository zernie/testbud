/**
 * What a model id says by itself: whether it is pinned to a dated snapshot
 * (`isDatedModel`), and its capability tier by family (`modelTier`,
 * `belowModelFloor`). Pure string reads, no harness and no I/O.
 */
/**
 * A model id is "dated" (honestly pinned) when it ends in an 8-digit date stamp,
 * e.g. `claude-haiku-4-5-20251001`. A floating alias (`haiku`, `sonnet`, or even
 * `claude-sonnet-4-6` with no date) can change underneath you — so a cached or
 * baselined result pinned to it can silently hide model drift. See
 * `research/eval-architecture.md` (honest model pinning).
 */
export function isDatedModel(model: string): boolean {
  return /\d{8}$/.test(model);
}

/**
 * Capability tier of a model by FAMILY: haiku=1 < sonnet=2 < opus=3 (version is
 * ignored, so `claude-sonnet-4-6` and a dated Sonnet rank equal). An unrecognized
 * family returns `null` — unrankable, so the floor never blocks a model we can't
 * judge (fail-open on ranking). Used by the model floor; aliases and full/dated
 * ids both work.
 */
export function modelTier(id: string): number | null {
  const s = id.toLowerCase();
  if (s.includes("haiku")) return 1;
  if (s.includes("sonnet")) return 2;
  if (s.includes("opus")) return 3;
  return null;
}

/**
 * Is `model` a weaker tier than `floor`? Both must be rankable (see
 * {@link modelTier}); an unrankable model/floor is never "below" (fail-open).
 */
export function belowModelFloor(model: string, floor: string): boolean {
  const m = modelTier(model);
  const f = modelTier(floor);
  return m !== null && f !== null && m < f;
}
