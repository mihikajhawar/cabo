/** Sliding-window counter per key (e.g. per visitor address). In memory; entries expire on their own. */
export class WindowCounter {
  private hits = new Map<string, number[]>();
  constructor(private windowMs: number, private max: number, private now: () => number = Date.now) {}
  private recent(key: string): number[] {
    const t = this.now(); const arr = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs);
    if (arr.length) this.hits.set(key, arr); else this.hits.delete(key);
    return arr;
  }
  /** Is this key already at its limit? (does not record) */
  blocked(key: string): boolean { return this.recent(key).length >= this.max; }
  /** Record one event. */
  add(key: string): void { const arr = this.recent(key); arr.push(this.now()); this.hits.set(key, arr); }
  /** Housekeeping so the map cannot grow forever. */
  sweep(): void { for (const k of [...this.hits.keys()]) this.recent(k); }
  get size() { return this.hits.size; }
}
