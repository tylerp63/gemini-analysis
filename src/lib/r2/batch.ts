/** Runs `work` on every item, a few at a time. Stops at the first failure. */
export async function inBatches<T>(
  items: readonly T[],
  work: (item: T) => Promise<void>,
  size = 20,
): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}
