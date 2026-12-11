// A tiny least-recently-used cache. Analysis results are cached per repository snapshot; with several
// repos open at once (hosted mode, Architecture Diff snapshots) they must not keep evicting each other.
export class LRU<K, V> {
  private map = new Map<K, V>();
  constructor(private max = 8) {}
  get(key: K): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) { this.map.delete(key); this.map.set(key, v); }
    return v;
  }
  set(key: K, value: V) {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
    return this;
  }
  clear() { this.map.clear(); }
}
