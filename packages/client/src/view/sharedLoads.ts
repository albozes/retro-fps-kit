// A load that many owners share: the first owner starts it, each owner gets the same result, and the last owner that
// lets go frees it. The terrain material of each land stage uses it for its two texture arrays (terrainMaterial.ts).
// No WebGL here, so the unit test runs in Node.

export class SharedLoads<T> {
  private readonly entries = new Map<string, { owners: number; result: Promise<T>; failed: boolean }>();

  /**
   * load: starts the load of a key. free: frees a result when its last owner lets go. A failed load frees nothing,
   * and the next `take` of its key starts the load again.
   */
  private readonly load: (key: string) => Promise<T>;
  private readonly free: (value: T) => void;

  constructor(load: (key: string) => Promise<T>, free: (value: T) => void) {
    this.load = load;
    this.free = free;
  }

  /** Adds one owner to the key and gives the shared result. Each `take` needs one `drop` later. */
  take(key: string): Promise<T> {
    let entry = this.entries.get(key);
    if (!entry || entry.failed) {
      // The owners of a failed load keep their count: each of them drops the key later.
      const result = this.load(key);
      if (entry) Object.assign(entry, { result, failed: false });
      else this.entries.set(key, (entry = { owners: 0, result, failed: false }));
      const made = entry;
      result.catch(() => {
        if (made.result === result) made.failed = true;
      });
    }
    entry.owners += 1;
    return entry.result;
  }

  /** Removes one owner from the key. The last owner frees the result, also when its load is still in progress. */
  drop(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) throw new Error(`SharedLoads: "${key}" has no owner to drop.`);
    entry.owners -= 1;
    if (entry.owners > 0) return;
    this.entries.delete(key);
    entry.result.then(this.free, () => undefined);
  }

  /** The number of owners of a key (0: not in memory). */
  owners(key: string): number {
    return this.entries.get(key)?.owners ?? 0;
  }
}
