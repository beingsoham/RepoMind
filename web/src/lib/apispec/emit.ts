// Generators: OpenAPI 3.1 (JSON/YAML), TypeScript types and client, Postman, cURL and Markdown docs.
//
// The capture is untrusted text, so every value that reaches generated code or a shell command is escaped:
// JSON.stringify for JS/TS strings, single quotes for shell, backtick-free Markdown, and no raw newlines in comments.
import type { ApiModel, BodyInfo, Endpoint, Schema } from "./types";
import { identifier, pascal, propKey } from "./names";

const oneLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, " ");

// ---------------------------------------------------------------------------------------------
// OpenAPI
// ---------------------------------------------------------------------------------------------

const OPENAPI_METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);

const contentOf = (bodies: BodyInfo[]) =>
  Object.fromEntries(bodies.map((b) => [b.mime, { ...(b.schema ? { schema: b.schema } : {}), ...(b.example !== undefined ? { example: b.example } : {}) }]));

export function toOpenApi(model: ApiModel): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const ep of model.endpoints) {
    const method = ep.method.toLowerCase();
    if (!OPENAPI_METHODS.has(method)) continue;
    const op: Record<string, unknown> = {
      operationId: ep.operationId,
      summary: ep.summary,
      description: `Seen ${ep.calls} time${ep.calls === 1 ? "" : "s"} in the capture.`,
      tags: [ep.tag],
    };
    if (ep.params.length) {
      op.parameters = ep.params.map((p) => ({ name: p.name, in: p.in, required: p.required, schema: p.schema, ...(p.example !== undefined ? { example: p.example } : {}) }));
    }
    if (ep.requestBodies.length) op.requestBody = { required: true, content: contentOf(ep.requestBodies) };
    op.responses = Object.fromEntries(ep.responses.map((r) => [String(r.status), { description: r.description, ...(r.bodies.length ? { content: contentOf(r.bodies) } : {}) }]));
    if (ep.auth.length) op.security = ep.auth.map((n) => ({ [n]: [] }));
    (paths[ep.path] ??= {})[method] = op;
  }
  const doc: Record<string, unknown> = {
    openapi: "3.1.0",
    info: {
      title: model.title,
      version: "0.0.0",
      description: `Reverse-engineered by RepoMind from ${model.stats.apiCalls} captured request${model.stats.apiCalls === 1 ? "" : "s"}. It describes what was observed, not necessarily the whole API. Review it before relying on it.`,
    },
    servers: [{ url: model.origin + model.basePath }],
    paths,
  };
  if (Object.keys(model.securitySchemes).length) doc.components = { securitySchemes: model.securitySchemes };
  return doc;
}

// ---------------------------------------------------------------------------------------------
// YAML (small writer; strings that aren't obviously plain are written as JSON, which is valid YAML)
// ---------------------------------------------------------------------------------------------

const RESERVED = /^(true|false|null|yes|no|on|off|y|n|~)$/i;
function yamlString(s: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_.\-]*$/.test(s) && !RESERVED.test(s)) return s;
  // JSON quoting, plus the characters YAML treats as line breaks or forbids.
  return JSON.stringify(s).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
function yamlScalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "null";
  return yamlString(String(v));
}
const isBlock = (v: unknown) => (Array.isArray(v) ? v.length > 0 : !!v && typeof v === "object" && Object.keys(v).length > 0);

function yamlLines(v: unknown, indent: number): string[] {
  const pad = " ".repeat(indent);
  if (Array.isArray(v)) {
    const out: string[] = [];
    for (const item of v) {
      if (!isBlock(item)) out.push(`${pad}- ${inlineEmpty(item)}`);
      else {
        const sub = yamlLines(item, indent + 2);
        out.push(`${pad}- ${sub[0].slice(indent + 2)}`, ...sub.slice(1));
      }
    }
    return out;
  }
  const out: string[] = [];
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (val === undefined) continue;
    if (isBlock(val)) out.push(`${pad}${yamlString(k)}:`, ...yamlLines(val, indent + 2));
    else out.push(`${pad}${yamlString(k)}: ${inlineEmpty(val)}`);
  }
  return out;
}
function inlineEmpty(v: unknown): string {
  if (Array.isArray(v)) return "[]";
  if (v && typeof v === "object") return "{}";
  return yamlScalar(v);
}

export function toYaml(value: unknown): string {
  if (!isBlock(value)) return inlineEmpty(value) + "\n";
  return yamlLines(value, 0).join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// TypeScript
// ---------------------------------------------------------------------------------------------

export function schemaToTs(s: Schema | undefined, indent = 0): string {
  if (!s) return "unknown";
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  if (types.length === 0) return "unknown";
  const parts = types.map((t) => {
    switch (t) {
      case "string":
        if (s.format === "binary") return "Blob";
        return s.enum?.length ? s.enum.map((e) => JSON.stringify(e)).join(" | ") : "string";
      case "integer": case "number": return "number";
      case "boolean": return "boolean";
      case "null": return "null";
      case "array": {
        const inner = schemaToTs(s.items, indent);
        return /[|&]/.test(inner) ? `(${inner})[]` : `${inner}[]`;
      }
      case "object": {
        const props = Object.entries(s.properties ?? {});
        if (props.length === 0) return "Record<string, unknown>";
        const pad = "  ".repeat(indent + 1);
        const required = new Set(s.required ?? []);
        const lines = props.map(([k, v]) => `${pad}${propKey(k)}${required.has(k) ? "" : "?"}: ${schemaToTs(v, indent + 1)};`);
        return `{\n${lines.join("\n")}\n${"  ".repeat(indent)}}`;
      }
      default: return "unknown";
    }
  });
  return [...new Set(parts)].join(" | ");
}

interface OpTypes { id: string; query?: string; request?: string; response?: string; requestIsForm: "json" | "form" | "multipart" }

function jsonBody(bodies: BodyInfo[]): BodyInfo | undefined {
  return bodies.find((b) => /json/.test(b.mime) && b.schema) ?? bodies.find((b) => b.schema);
}

function opTypes(ep: Endpoint): { code: string; t: OpTypes } {
  const P = identifier(pascal(ep.operationId), "Operation");
  const lines: string[] = [];
  const t: OpTypes = { id: P, requestIsForm: "json" };

  const query = ep.params.filter((p) => p.in === "query");
  if (query.length) {
    const body = query.map((p) => `  ${propKey(p.name)}${p.required ? "" : "?"}: ${schemaToTs(p.schema, 1)};`).join("\n");
    lines.push(`export type ${P}Query = {\n${body}\n};`);
    t.query = `${P}Query`;
  }
  const req = jsonBody(ep.requestBodies);
  if (req?.schema) {
    t.request = `${P}Request`;
    t.requestIsForm = /multipart/.test(req.mime) ? "multipart" : /x-www-form-urlencoded/.test(req.mime) ? "form" : "json";
    lines.push(`export type ${P}Request = ${schemaToTs(req.schema)};`);
  }
  const ok = ep.responses.find((r) => r.status >= 200 && r.status < 300 && jsonBody(r.bodies)?.schema);
  if (ok) {
    t.response = `${P}Response`;
    lines.push(`export type ${P}Response = ${schemaToTs(jsonBody(ok.bodies)!.schema)};`);
  }
  return { code: lines.join("\n"), t };
}

export function toTypeScriptTypes(model: ApiModel): string {
  const header = `// Types for ${oneLine(model.title)}, generated by RepoMind from a browser capture.\n// They describe what was observed; fields seen in every sample are required, the rest are optional.\n`;
  const blocks = model.endpoints.map((ep) => {
    const { code } = opTypes(ep);
    return code ? `// ${oneLine(ep.method)} ${oneLine(ep.path)}\n${code}` : "";
  }).filter(Boolean);
  return header + "\n" + (blocks.length ? blocks.join("\n\n") : "// (no JSON bodies were captured)") + "\n";
}

export function toTypeScriptClient(model: ApiModel): string {
  const bearer = model.securitySchemes.bearerAuth !== undefined;
  const base = model.origin + model.basePath;
  const types: string[] = [];
  const methods: string[] = [];

  for (const ep of model.endpoints) {
    const { code, t } = opTypes(ep);
    if (code) types.push(`// ${oneLine(ep.method)} ${oneLine(ep.path)}\n${code}`);

    const pathParams = ep.params.filter((p) => p.in === "path");
    const fields = pathParams.map((p) => `${propKey(p.name)}: string | number`);
    const queryRequired = ep.params.some((p) => p.in === "query" && p.required);
    if (t.query) fields.push(`query${queryRequired ? "" : "?"}: ${t.query}`);
    if (t.request) fields.push(`body: ${t.requestIsForm === "multipart" ? "FormData" : t.request}`);
    const allOptional = fields.length > 0 && fields.every((f) => /^query\?/.test(f));
    const args = fields.length ? `args: { ${fields.join("; ")} }${allOptional ? " = {}" : ""}` : "";

    // Build the URL path: static pieces as string literals, parameters URL-encoded.
    const parts: string[] = [];
    let cur = "";
    for (const seg of ep.path.split("/").filter(Boolean)) {
      const m = /^\{(.+)\}$/.exec(seg);
      if (m) {
        parts.push(JSON.stringify(`${cur}/`), `encodeURIComponent(String(args.${identifier(m[1])}))`);
        cur = "";
      } else cur += `/${seg}`;
    }
    if (cur || parts.length === 0) parts.push(JSON.stringify(cur || "/"));
    const pathExpr = parts.join(" + ");

    const init: string[] = [];
    if (t.query) init.push("query: args.query");
    if (t.request) { init.push("body: args.body"); if (t.requestIsForm !== "json") init.push(`bodyType: ${JSON.stringify(t.requestIsForm)}`); }
    const call = `request<${t.response ?? "unknown"}>(${JSON.stringify(ep.method)}, ${pathExpr}${init.length ? `, { ${init.join(", ")} }` : ""})`;
    methods.push(`    /** ${oneLine(ep.method)} ${oneLine(ep.path).replace(/\*\//g, "* /")} */\n    ${identifier(ep.operationId)}: (${args}) => ${call},`);
  }

  return `// Typed fetch client for ${oneLine(model.title)}, generated by RepoMind from a browser capture.
// It was inferred from what was observed: check it against the real API before relying on it.

${types.join("\n\n")}

export class ApiError extends Error {
  constructor(public status: number, public body: unknown) {
    super(\`HTTP \${status}\`);
    this.name = "ApiError";
  }
}

export interface ClientOptions {
  baseUrl?: string;
  /** Sent with every request. */
  headers?: Record<string, string>;${bearer ? "\n  /** Bearer token, sent as the Authorization header. */\n  token?: string;" : ""}
  fetch?: typeof fetch;
}

export function createClient(options: ClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? ${JSON.stringify(base)}).replace(/\\/+$/, "");
  const doFetch = options.fetch ?? fetch;

  async function request<T>(
    method: string,
    path: string,
    init: { query?: object; body?: unknown; bodyType?: "json" | "form" | "multipart" } = {},
  ): Promise<T> {
    const url = new URL(baseUrl + path);
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value === undefined || value === null) continue;
      for (const v of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(v));
    }
    const headers: Record<string, string> = { Accept: "application/json", ...options.headers };${bearer ? "\n    if (options.token) headers.Authorization = `Bearer ${options.token}`;" : ""}
    let body: string | URLSearchParams | FormData | undefined;
    if (init.body !== undefined) {
      if (init.bodyType === "multipart") body = init.body as FormData;
      else if (init.bodyType === "form") {
        body = new URLSearchParams(Object.entries(init.body as Record<string, unknown>).map(([k, v]): [string, string] => [k, String(v)]));
      } else {
        body = JSON.stringify(init.body);
        headers["Content-Type"] = "application/json";
      }
    }
    const res = await doFetch(url, { method, headers, body });
    const text = await res.text();
    const data = text ? ((res.headers.get("content-type") ?? "").includes("json") ? JSON.parse(text) : text) : undefined;
    if (!res.ok) throw new ApiError(res.status, data);
    return data as T;
  }

  return {
${methods.join("\n")}
  };
}
`;
}

// ---------------------------------------------------------------------------------------------
// Postman collection (v2.1)
// ---------------------------------------------------------------------------------------------

export function toPostman(model: ApiModel): Record<string, unknown> {
  const hasBearer = model.securitySchemes.bearerAuth !== undefined;
  const byTag = new Map<string, Endpoint[]>();
  for (const ep of model.endpoints) byTag.set(ep.tag, [...(byTag.get(ep.tag) ?? []), ep]);

  const request = (ep: Endpoint) => {
    const segs = ep.path.split("/").filter(Boolean).map((s) => (/^\{.+\}$/.test(s) ? `:${s.slice(1, -1)}` : s));
    const query = ep.exampleQuery.map(([key, value]) => ({ key, value }));
    const variable = ep.params.filter((p) => p.in === "path").map((p) => ({ key: p.name, value: p.example ?? "1" }));
    const header: { key: string; value: string }[] = [];
    for (const name of ep.auth) {
      const s = model.securitySchemes[name];
      if (s?.type === "apiKey") header.push({ key: s.in === "cookie" ? "Cookie" : s.name, value: s.in === "cookie" ? `${s.name}={{cookie}}` : "{{apiKey}}" });
    }
    const body = ep.requestBodies[0];
    let bodyOut: Record<string, unknown> | undefined;
    if (body) {
      if (/json/.test(body.mime)) {
        header.push({ key: "Content-Type", value: "application/json" });
        bodyOut = { mode: "raw", raw: JSON.stringify(body.example ?? {}, null, 2), options: { raw: { language: "json" } } };
      } else if (/x-www-form-urlencoded/.test(body.mime) || /multipart/.test(body.mime)) {
        const obj = (body.example && typeof body.example === "object" ? body.example : {}) as Record<string, unknown>;
        const items = Object.entries(obj).map(([key, value]) => ({ key, value: String(value), type: "text" }));
        bodyOut = { mode: /multipart/.test(body.mime) ? "formdata" : "urlencoded", [/multipart/.test(body.mime) ? "formdata" : "urlencoded"]: items };
      }
    }
    const raw = `{{baseUrl}}/${segs.join("/")}${query.length ? "?" + query.map((q) => `${encodeURIComponent(q.key)}=${encodeURIComponent(q.value)}`).join("&") : ""}`;
    return {
      name: ep.summary,
      request: { method: ep.method, header, url: { raw, host: ["{{baseUrl}}"], path: segs, query, variable }, ...(bodyOut ? { body: bodyOut } : {}) },
    };
  };

  const variables: { key: string; value: string }[] = [{ key: "baseUrl", value: model.origin + model.basePath }];
  if (hasBearer) variables.push({ key: "token", value: "" });
  return {
    info: { name: model.title, schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", description: "Generated by RepoMind from a browser capture." },
    ...(hasBearer ? { auth: { type: "bearer", bearer: [{ key: "token", value: "{{token}}", type: "string" }] } } : {}),
    variable: variables,
    item: [...byTag].map(([name, eps]) => ({ name, item: eps.map(request) })),
  };
}

// ---------------------------------------------------------------------------------------------
// cURL
// ---------------------------------------------------------------------------------------------

/** Single-quote for a POSIX shell. */
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function toCurl(model: ApiModel): string {
  const out: string[] = [
    `# ${oneLine(model.title)}: generated by RepoMind from a browser capture.`,
    `# Set BASE (and TOKEN / API_KEY / COOKIE if the API needs them) before running a command.`,
    `BASE=${sq(model.origin + model.basePath)}`,
    "",
  ];
  for (const ep of model.endpoints) {
    const query = ep.exampleQuery.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const url = `"$BASE"${sq(ep.examplePath + (query ? `?${query}` : ""))}`;
    const args: string[] = ["curl", "-sS"];
    if (ep.method !== "GET") args.push(`-X ${sq(ep.method)}`);
    for (const name of ep.auth) {
      const s = model.securitySchemes[name];
      if (!s) continue;
      if (s.type === "http" && s.scheme === "bearer") args.push(`-H "Authorization: Bearer $TOKEN"`);
      else if (s.type === "http") args.push(`-u "$USERNAME:$PASSWORD"`);
      else if (s.in === "cookie") args.push(`-H ${sq(`Cookie: ${s.name}=`)}"$COOKIE"`);
      else args.push(`-H ${sq(`${s.name}: `)}"$API_KEY"`);
    }
    const body = ep.requestBodies[0];
    if (body) {
      if (/json/.test(body.mime)) args.push("-H 'Content-Type: application/json'", `--data-raw ${sq(JSON.stringify(body.example ?? {}))}`);
      else if (/x-www-form-urlencoded/.test(body.mime)) {
        for (const [k, v] of Object.entries((body.example ?? {}) as Record<string, unknown>)) args.push(`--data-urlencode ${sq(`${k}=${String(v)}`)}`);
      } else if (/multipart/.test(body.mime)) {
        for (const [k, v] of Object.entries((body.example ?? {}) as Record<string, unknown>)) {
          // --form-string never treats "@" or "<" as "read this local file".
          args.push(v === "(file)" ? `-F ${sq(`${k}=@./file`)}` : `--form-string ${sq(`${k}=${String(v)}`)}`);
        }
      }
    }
    args.push(url);
    out.push(`# ${oneLine(ep.summary)}: ${oneLine(ep.method)} ${oneLine(ep.path)}`);
    out.push(args.join(" \\\n  "), "");
  }
  return out.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Markdown docs
// ---------------------------------------------------------------------------------------------

const code = (s: string) => "`" + oneLine(s).replace(/`/g, "'") + "`";
const cell = (s: string) => oneLine(s).replace(/\|/g, "\\|").replace(/`/g, "'");
const fenced = (lang: string, body: string) => "```" + lang + "\n" + body.replace(/`{3,}/g, "``\u200b`") + "\n```";

export function toMarkdown(model: ApiModel): string {
  const lines: string[] = [`# ${oneLine(model.title)}`, "", `> Reverse-engineered by RepoMind from ${model.stats.apiCalls} captured requests. It describes what was observed, not necessarily the whole API.`, ""];
  lines.push(`**Base URL:** ${code(model.origin + model.basePath)}`, "");
  const schemes = Object.entries(model.securitySchemes);
  if (schemes.length) {
    lines.push("## Authentication", "");
    for (const [name, s] of schemes) {
      lines.push(`- ${code(name)}: ${s.type === "http" ? `HTTP ${s.scheme}` : `API key in ${s.in} ${code(s.name)}`}`);
    }
    lines.push("");
  }
  lines.push("## Endpoints", "", "| Method | Path | Calls | Auth |", "|---|---|---|---|");
  for (const ep of model.endpoints) lines.push(`| ${cell(ep.method)} | ${code(ep.path)} | ${ep.calls} | ${ep.auth.length ? "yes" : "no"} |`);
  lines.push("");
  for (const ep of model.endpoints) {
    lines.push(`### ${cell(ep.method)} ${code(ep.path)}`, "", `${ep.summary}. Seen ${ep.calls} time${ep.calls === 1 ? "" : "s"}.`, "");
    if (ep.params.length) {
      lines.push("| Parameter | In | Required | Type |", "|---|---|---|---|");
      for (const p of ep.params) lines.push(`| ${code(p.name)} | ${p.in} | ${p.required ? "yes" : "no"} | ${code(schemaToTs(p.schema))} |`);
      lines.push("");
    }
    const req = jsonBody(ep.requestBodies);
    if (req?.schema) lines.push("**Request body**", "", fenced("ts", schemaToTs(req.schema)), "");
    for (const r of ep.responses) {
      const b = jsonBody(r.bodies);
      lines.push(`**Response ${r.status}** ${cell(r.description)}`, "");
      if (b?.schema) lines.push(fenced("ts", schemaToTs(b.schema)), "");
      if (b?.example !== undefined) lines.push(fenced("json", JSON.stringify(b.example, null, 2)), "");
    }
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Bundle
// ---------------------------------------------------------------------------------------------

export interface Outputs {
  openapi: Record<string, unknown>;
  openapiYaml: string;
  openapiJson: string;
  types: string;
  client: string;
  postman: string;
  curl: string;
  markdown: string;
}

export function generateAll(model: ApiModel): Outputs {
  const openapi = toOpenApi(model);
  return {
    openapi,
    openapiYaml: toYaml(openapi),
    openapiJson: JSON.stringify(openapi, null, 2) + "\n",
    types: toTypeScriptTypes(model),
    client: toTypeScriptClient(model),
    postman: JSON.stringify(toPostman(model), null, 2) + "\n",
    curl: toCurl(model),
    markdown: toMarkdown(model),
  };
}
