// Schema inference: merge many JSON samples of the same body into one JSON Schema.
// Deterministic and sample-based: a property is "required" only if every sample had it.
import type { Schema } from "./types";

const MAX_DEPTH = 10;
const MAX_PROPS = 200;
const MAX_ENUM_TRACK = 12;

const FORMATS: [string, RegExp][] = [
  ["uuid", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  ["date-time", /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/],
  ["date", /^\d{4}-\d{2}-\d{2}$/],
  ["email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/],
  ["uri", /^https?:\/\/\S+$/],
];

export class Shape {
  count = 0;
  types = new Map<string, number>();
  // Maps (not objects) so a property called "__proto__" is just another key.
  props = new Map<string, Shape>();
  objCount = 0;
  items?: Shape;
  formats = new Map<string, number>();
  strCount = 0;
  strValues = new Map<string, number>();
  strOverflow = false;
  /** Names of properties that were file uploads (multipart). */
  binary = new Set<string>();

  add(value: unknown, depth = 0): void {
    this.count++;
    const t = jsonType(value);
    this.types.set(t, (this.types.get(t) ?? 0) + 1);
    if (t === "string") this.addString(value as string);
    if (depth >= MAX_DEPTH) return;
    if (t === "array") {
      this.items ??= new Shape();
      for (const el of (value as unknown[]).slice(0, 100)) this.items.add(el, depth + 1);
    } else if (t === "object") {
      this.objCount++;
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (!this.props.has(k) && this.props.size >= MAX_PROPS) continue;
        let child = this.props.get(k);
        if (!child) { child = new Shape(); this.props.set(k, child); }
        child.add(v, depth + 1);
      }
    }
  }

  private addString(s: string) {
    this.strCount++;
    const f = FORMATS.find(([, re]) => re.test(s))?.[0] ?? "";
    this.formats.set(f, (this.formats.get(f) ?? 0) + 1);
    if (s.length <= 40 && !this.strOverflow) {
      this.strValues.set(s, (this.strValues.get(s) ?? 0) + 1);
      if (this.strValues.size > MAX_ENUM_TRACK) { this.strOverflow = true; this.strValues.clear(); }
    }
  }

  toSchema(): Schema {
    const s: Schema = {};
    let types = [...this.types.keys()];
    if (types.includes("integer") && types.includes("number")) types = types.filter((t) => t !== "integer");
    const order = ["object", "array", "string", "number", "integer", "boolean", "null"];
    types.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const nonNull = types.filter((t) => t !== "null");
    if (nonNull.length === 0) s.type = "null";
    else if (types.length === 1) s.type = nonNull[0];
    else s.type = types;

    if (this.props.size > 0) {
      s.properties = Object.fromEntries([...this.props].map(([k, v]) => [k, v.toSchema()]));
      const required = [...this.props].filter(([, v]) => v.count === this.objCount).map(([k]) => k);
      if (required.length && this.objCount > 0) s.required = required;
      for (const k of this.binary) if (s.properties[k]) s.properties[k] = { type: "string", format: "binary" };
    }
    if (this.items) s.items = this.items.count > 0 ? this.items.toSchema() : {};
    if (this.strCount > 0) {
      const named = [...this.formats].filter(([f]) => f !== "");
      if (named.length === 1 && named[0][1] === this.strCount) s.format = named[0][0];
      else if (named.length === 0 && !this.strOverflow && this.strCount >= 5 && this.strValues.size >= 2 && this.strValues.size <= 5 && this.strValues.size * 2 <= this.strCount) {
        s.enum = [...this.strValues.keys()].sort();
      }
    }
    return s;
  }
}

export function jsonType(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  switch (typeof v) {
    case "string": return "string";
    case "boolean": return "boolean";
    case "number": return Number.isInteger(v) ? "integer" : "number";
    case "object": return "object";
    default: return "null";
  }
}

/** Query strings and form fields are text: "12" is a number, "true" a boolean. */
export function typedValue(s: string): unknown {
  if (/^-?\d{1,15}$/.test(s)) return Number(s);
  if (/^-?\d{1,15}\.\d+$/.test(s)) return Number(s);
  if (s === "true") return true;
  if (s === "false") return false;
  return s;
}
