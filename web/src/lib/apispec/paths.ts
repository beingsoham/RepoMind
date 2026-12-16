// Path templating: turn /books/12, /books/15 into /books/{bookId}.
//
// Two signals, both deterministic:
//   1. A segment that looks like an identifier (number, UUID, hex hash, long token, date).
//   2. Sibling clustering: at the same position, 3+ different values whose sub-paths look the same AND whose
//      responses have (almost) the same JSON keys, e.g. /genres/fantasy and /genres/scifi.
//      Different resources like /api/users/list and /api/orders/list are not merged: their responses differ.
//      For word-like leaf paths the response must also repeat the path value ({"name": "fantasy"}), so that
//      /api/login, /api/ping and /api/health (which may all answer {"ok": true}) are never folded together.
import { camel, singular } from "./names";

export const PARAM = "{}";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export function isIdLike(seg: string): boolean {
  if (/^\d+$/.test(seg)) return true;
  if (UUID.test(seg) || ULID.test(seg)) return true;
  if (/^[0-9a-f]{16,}$/i.test(seg)) return true;
  if (/^\d{4}-\d{2}-\d{2}/.test(seg)) return true;
  if (/^[A-Za-z0-9_-]{20,}$/.test(seg) && /\d/.test(seg) && /[A-Za-z]/.test(seg)) return true;
  if (/^[A-Za-z]{1,6}[_-]?\d{3,}$/.test(seg)) return true; // item_123, user42
  return false;
}

export interface PathCall {
  segs: string[];
  /** Top-level keys of this call's JSON response, when it had one. */
  keys?: Set<string>;
  /** Lower-cased scalar values found near the top of the response (used to see whether it echoes the path value). */
  echo?: Set<string>;
}

const jaccard = (a: Set<string>, b: Set<string>) => {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 1 : inter / union;
};

const SEP = "\u0000";

/** Returns the templated segments for every call (params shown as "{}"). */
export function templatePaths(calls: PathCall[]): string[][] {
  const segs = calls.map((c) => c.segs.map((s) => (isIdLike(s) ? PARAM : s)));
  const maxLen = Math.max(0, ...segs.map((s) => s.length));

  for (let d = maxLen - 1; d >= 0; d--) {
    // Group the calls that share the same first d segments.
    const groups = new Map<string, number[]>();
    segs.forEach((s, i) => {
      if (s.length > d) {
        const k = s.slice(0, d).join(SEP);
        groups.set(k, [...(groups.get(k) ?? []), i]);
      }
    });

    for (const idxs of groups.values()) {
      const byValue = new Map<string, number[]>();
      for (const i of idxs) {
        const v = segs[i][d];
        if (v !== PARAM) byValue.set(v, [...(byValue.get(v) ?? []), i]);
      }
      if (byValue.size < 3) continue;

      // Values with the same set of sub-paths belong together.
      const bySig = new Map<string, string[]>();
      for (const [v, is] of byValue) {
        const sig = [...new Set(is.map((i) => segs[i].slice(d + 1).join(SEP)))].sort().join("\u0001");
        bySig.set(sig, [...(bySig.get(sig) ?? []), v]);
      }

      for (const [sig, values] of bySig) {
        const leaf = sig === "";
        if (values.length < (leaf ? 4 : 3)) continue;

        // Compare response keys, suffix by suffix, against the busiest value.
        const keysFor = (v: string) => {
          const m = new Map<string, Set<string>>();
          for (const i of byValue.get(v)!) {
            const keys = calls[i].keys;
            if (!keys) continue;
            const suffix = segs[i].slice(d + 1).join(SEP);
            const set = m.get(suffix) ?? new Set<string>();
            keys.forEach((k) => set.add(k));
            m.set(suffix, set);
          }
          return m;
        };
        const ref = [...values].sort((a, b) => byValue.get(b)!.length - byValue.get(a)!.length)[0];
        const refKeys = keysFor(ref);
        const similar = values.filter((v) => {
          if (v === ref) return refKeys.size > 0;
          const mine = keysFor(v);
          const scores: number[] = [];
          for (const [suffix, set] of mine) {
            const other = refKeys.get(suffix);
            if (other) scores.push(jaccard(set, other));
          }
          return scores.length > 0 && scores.reduce((s, x) => s + x, 0) / scores.length >= 0.7;
        });
        // Word-like leaves only merge when the response repeats the path value.
        const merged = leaf ? similar.filter((v) => byValue.get(v)!.some((i) => calls[i].echo?.has(v.toLowerCase()))) : similar;
        if (merged.length < (leaf ? 4 : 3)) continue;
        for (const v of merged) for (const i of byValue.get(v)!) segs[i][d] = PARAM;
      }
    }
  }
  return segs;
}

/** Names the "{}" placeholders: /authors/{}/books/{} → [authorId, bookId]. */
export function paramNames(segs: string[]): string[] {
  const used = new Set<string>();
  const names: string[] = [];
  let lastStatic = "";
  for (const s of segs) {
    if (s !== PARAM) { lastStatic = s; continue; }
    const base = lastStatic ? camel(singular(camel(lastStatic))) : "";
    let name = base ? `${base}Id` : "id";
    let n = 2;
    while (used.has(name)) name = `${base || "id"}${base ? "Id" : ""}${n++}`;
    used.add(name);
    names.push(name);
  }
  return names;
}
