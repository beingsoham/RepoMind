// Small naming helpers: camelCase, PascalCase and a simple singulariser.

export function words(s: string): string[] {
  return s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
}

export function camel(s: string): string {
  const w = words(s).map((x) => x.toLowerCase());
  const out = w.map((x, i) => (i === 0 ? x : x[0].toUpperCase() + x.slice(1))).join("");
  return /^[0-9]/.test(out) ? `n${out}` : out;
}

export function pascal(s: string): string {
  const c = camel(s);
  return c ? c[0].toUpperCase() + c.slice(1) : c;
}

/** books → book, categories → category, addresses → address, status → status. */
export function singular(w: string): string {
  if (/ies$/i.test(w) && w.length > 4) return w.slice(0, -3) + "y";
  if (/(ss|us|is)$/i.test(w)) return w;
  if (/(sses|xes|ches|shes|zes)$/i.test(w)) return w.slice(0, -2);
  if (/s$/i.test(w) && w.length > 3) return w.slice(0, -1);
  return w;
}

/** Only letters, digits and underscore, never starting with a digit: safe as a TypeScript identifier. */
export function identifier(s: string, fallback = "x"): string {
  const out = s.replace(/[^A-Za-z0-9_]/g, "");
  if (!out) return fallback;
  return /^[0-9]/.test(out) ? `_${out}` : out;
}

/** A property name as it must be written in a TypeScript object type. */
export function propKey(k: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k);
}
