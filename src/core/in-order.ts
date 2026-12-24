/** One step after another, each result kept in its place. */
export const inOrder = <T, U>(
  items: readonly T[],
  step: (item: T) => Promise<U>,
): Promise<readonly U[]> =>
  items.reduce<Promise<readonly U[]>>(
    async (done, item) => [...(await done), await step(item)],
    Promise.resolve([]),
  );
