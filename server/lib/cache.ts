interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Small in-memory TTL cache. A single process owns it; entries are evicted
 * lazily on read plus proactively when expired during `set`.
 */
export class TtlCache<T> {
  private readonly now: () => number;
  private readonly store = new Map<string, CacheEntry<T>>();

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    const current = this.now();
    for (const [entryKey, entry] of this.store) {
      if (current >= entry.expiresAt) this.store.delete(entryKey);
    }
    this.store.set(key, { value, expiresAt: current + ttlMs });
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    const current = this.now();
    for (const [key, entry] of this.store) {
      if (current >= entry.expiresAt) this.store.delete(key);
    }
    return this.store.size;
  }
}
