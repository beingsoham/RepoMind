// Shared types for the API Reverse Builder: HAR input, JSON Schema output and the endpoint model.

// ---- HAR (the parts we read; everything is optional because HAR files come from many tools) ----
export interface HarHeader { name: string; value: string }
export interface HarEntry {
  _resourceType?: string;
  _error?: string;
  request?: {
    method?: string;
    url?: string;
    headers?: HarHeader[];
    queryString?: HarHeader[];
    cookies?: HarHeader[];
    postData?: { mimeType?: string; text?: string; params?: { name: string; value?: string; fileName?: string }[] };
  };
  response?: {
    status?: number;
    statusText?: string;
    headers?: HarHeader[];
    content?: { mimeType?: string; text?: string; encoding?: string };
  };
}
export interface Har { log: { entries: HarEntry[] } }

// ---- JSON Schema subset (OpenAPI 3.1) ----
export interface Schema {
  type?: string | string[];
  format?: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: (string | number | boolean)[];
}

// ---- Endpoint model ----
export interface Param { name: string; in: "path" | "query" | "header"; required: boolean; schema: Schema; example?: string }
export interface BodyInfo { mime: string; schema?: Schema; example?: unknown; samples: number }
export interface ResponseInfo { status: number; description: string; calls: number; bodies: BodyInfo[] }
export interface Endpoint {
  method: string;
  /** Template such as /books/{bookId}, relative to the model's basePath. */
  path: string;
  operationId: string;
  summary: string;
  tag: string;
  calls: number;
  params: Param[];
  requestBodies: BodyInfo[];
  responses: ResponseInfo[];
  /** Names of security schemes seen on at least half of the calls. */
  auth: string[];
  /** A real path from the capture, e.g. /books/42 (used for cURL and Postman). */
  examplePath: string;
  /** Example query string values, e.g. limit=10 */
  exampleQuery: [string, string][];
}
export type SecurityScheme =
  | { type: "http"; scheme: "bearer" | "basic"; bearerFormat?: string }
  | { type: "apiKey"; in: "header" | "cookie"; name: string };

export interface GraphqlOperation { name: string; kind: string; calls: number }
export interface GraphqlInfo { path: string; operations: GraphqlOperation[] }
export interface HostInfo { host: string; origin: string; calls: number }

export interface ApiModel {
  host: string;
  origin: string;
  /** Common prefix such as /api/v1, removed from every endpoint path and added to the server URL. */
  basePath: string;
  title: string;
  endpoints: Endpoint[];
  securitySchemes: Record<string, SecurityScheme>;
  graphql: GraphqlInfo[];
  hosts: HostInfo[];
  stats: { entries: number; apiCalls: number; staticIgnored: number; trackersIgnored: number; otherIgnored: number; withResponseBodies: number };
  warnings: string[];
  examples: "redacted" | "none";
}
