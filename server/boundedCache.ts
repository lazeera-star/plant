/**
 * Lightweight bounded TTL Map with automatic expired-entry pruning and LRU-style refresh.
 * Prevents unbounded server memory growth across long-lived production processes.
 */
export class BoundedTtlCache<K, V> {
  private readonly store = new Map<K, { value: V; expiresAtMs: number }>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private lastPruneAtMs = 0;
  private readonly pruneIntervalMs: number;

  constructor(options: { maxEntries: number; defaultTtlMs: number; pruneIntervalMs?: number }) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    this.defaultTtlMs = Math.max(1, Math.floor(options.defaultTtlMs));
    this.pruneIntervalMs = Math.max(1_000, Math.floor(options.pruneIntervalMs ?? 60_000));
  }

  get size(): number {
    return this.store.size;
  }

  get(key: K, now = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAtMs <= now) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction behavior
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  has(key: K, now = Date.now()): boolean {
    return this.get(key, now) !== undefined;
  }

  set(key: K, value: V, ttlMs = this.defaultTtlMs, now = Date.now()): void {
    const safeTtl = Math.max(1, Math.floor(ttlMs));
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (
      this.store.size >= this.maxEntries ||
      now - this.lastPruneAtMs >= this.pruneIntervalMs
    ) {
      this.pruneExpired(now);
    }

    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }

    this.store.set(key, { value, expiresAtMs: now + safeTtl });
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.lastPruneAtMs = 0;
  }

  pruneExpired(now = Date.now()): number {
    this.lastPruneAtMs = now;
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.expiresAtMs <= now) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  deleteWhere(predicate: (value: V, key: K) => boolean): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (predicate(entry.value, key)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  entries(now = Date.now()): Array<[K, V]> {
    this.pruneExpired(now);
    const out: Array<[K, V]> = [];
    for (const [key, entry] of this.store.entries()) {
      out.push([key, entry.value]);
    }
    return out;
  }
}
