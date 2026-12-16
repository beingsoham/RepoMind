// A built-in sample capture ("Bookshelf API") so people can try the tool without exporting anything.
// All values are made up. The token and session cookie are assembled at run time so no secret-looking
// string sits in the source (and so secret scanners have nothing to flag).
import type { Har, HarEntry } from "./types";

const b64u = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const FAKE_JWT = [b64u(JSON.stringify({ alg: "HS256", typ: "JWT" })), b64u(JSON.stringify({ sub: "7", name: "Sample Reader" })), b64u("not-a-real-signature")].join(".");
const FAKE_SESSION = ["sess", "9f3a1c7e2b", "d84410aa6c0e5b7d"].join("_");

const API = "https://api.bookshelf.dev/v1";

interface Spec {
  method?: string;
  url: string;
  type?: string;
  status?: number;
  req?: unknown;
  reqMime?: string;
  res?: unknown;
  resMime?: string;
  auth?: boolean;
}

function entry(s: Spec): HarEntry {
  const headers = [
    { name: "Accept", value: "application/json" },
    { name: "User-Agent", value: "Mozilla/5.0 (sample)" },
    { name: "X-Client-Version", value: "web-2.4.1" },
  ];
  if (s.auth) headers.push({ name: "Authorization", value: `Bearer ${FAKE_JWT}` }, { name: "Cookie", value: `session=${FAKE_SESSION}` });
  const u = new URL(s.url);
  return {
    _resourceType: s.type ?? "fetch",
    request: {
      method: s.method ?? "GET",
      url: s.url,
      headers,
      queryString: [...u.searchParams.entries()].map(([name, value]) => ({ name, value })),
      cookies: s.auth ? [{ name: "session", value: FAKE_SESSION }] : [],
      ...(s.req !== undefined ? { postData: { mimeType: s.reqMime ?? "application/json", text: JSON.stringify(s.req) } } : {}),
    },
    response: {
      status: s.status ?? 200,
      statusText: "",
      headers: [{ name: "Content-Type", value: s.resMime ?? "application/json; charset=utf-8" }],
      content: { mimeType: s.resMime ?? "application/json", ...(s.res !== undefined ? { text: typeof s.res === "string" ? s.res : JSON.stringify(s.res) } : {}) },
    },
  };
}

const book = (id: number, title: string, author: [number, string], price: number, status: string) => ({
  id, title, author: { id: author[0], name: author[1] }, price, status, published: `20${10 + (id % 10)}-0${1 + (id % 9)}-1${id % 9}`, createdAt: `2026-03-0${1 + (id % 9)}T10:${10 + (id % 40)}:00Z`,
});
const BOOKS = [
  book(12, "The Silent Orchard", [7, "Mira Okafor"], 14.5, "in_stock"),
  book(15, "Letters to the Sea", [9, "Jonas Lindqvist"], 9, "in_stock"),
  book(21, "A Map of Small Hours", [7, "Mira Okafor"], 18.25, "sold_out"),
  book(33, "Paper Lanterns", [11, "Aiko Tanaka"], 12, "in_stock"),
  book(34, "The Long Way Round", [9, "Jonas Lindqvist"], 16.75, "preorder"),
  book(35, "Salt and Ember", [11, "Aiko Tanaka"], 11, "in_stock"),
];
const author = (id: number, name: string, books: number) => ({ id, name, bio: id === 9 ? null : "Writes about places and people.", booksCount: books, website: `https://author${id}.example.com` });

export function sampleHar(): Har {
  const e: HarEntry[] = [];
  // Page load: static files and a tracker, which the tool ignores.
  e.push(entry({ url: "https://bookshelf.dev/", type: "document", res: "<!doctype html><title>Bookshelf</title>", resMime: "text/html" }));
  e.push(entry({ url: "https://bookshelf.dev/assets/app.js", type: "script", res: "console.log(1)", resMime: "application/javascript" }));
  e.push(entry({ url: "https://bookshelf.dev/assets/app.css", type: "stylesheet", res: "body{}", resMime: "text/css" }));
  e.push(entry({ url: "https://bookshelf.dev/assets/logo.png", type: "image", res: "", resMime: "image/png" }));
  e.push(entry({ url: "https://www.google-analytics.com/g/collect?v=2", type: "ping", status: 204, resMime: "text/plain" }));
  e.push({ ...entry({ method: "OPTIONS", url: `${API}/books`, type: "preflight", status: 204 }) });

  // Auth
  e.push(entry({ method: "POST", url: `${API}/auth/login`, req: { email: "reader@example.com", password: "hunter2-not-real" }, res: { token: FAKE_JWT, expiresIn: 3600, user: { id: 7, name: "Sample Reader", email: "reader@example.com" } } }));
  e.push(entry({ method: "POST", url: `${API}/auth/login`, status: 401, req: { email: "reader@example.com", password: "wrong" }, res: { error: "invalid_credentials", message: "Email or password is wrong." } }));

  // Books: list, detail, create, update, delete
  e.push(entry({ url: `${API}/books?limit=10&offset=0`, auth: true, res: { items: BOOKS.slice(0, 3), total: 6, limit: 10, offset: 0 } }));
  e.push(entry({ url: `${API}/books?limit=10&offset=10&status=in_stock`, auth: true, res: { items: BOOKS.slice(3), total: 6, limit: 10, offset: 10 } }));
  e.push(entry({ url: `${API}/books?limit=3&offset=0&q=lantern`, auth: true, res: { items: [BOOKS[3]], total: 1, limit: 3, offset: 0 } }));
  for (const b of BOOKS.slice(0, 4)) e.push(entry({ url: `${API}/books/${b.id}`, auth: true, res: { ...b, description: `About ${b.title}.`, isbn: `978-0-00-${100000 + b.id}-0`, tags: ["fiction", "new"] } }));
  e.push(entry({ url: `${API}/books/999`, auth: true, status: 404, res: { error: "not_found", message: "No such book." } }));
  e.push(entry({ method: "POST", url: `${API}/books`, auth: true, status: 201, req: { title: "Tidewater", authorId: 9, price: 13, status: "preorder", tags: ["fiction"] }, res: { ...BOOKS[4], id: 36, title: "Tidewater" } }));
  e.push(entry({ method: "POST", url: `${API}/books`, auth: true, status: 201, req: { title: "Quiet Rooms", authorId: 7, price: 10.5, status: "in_stock" }, res: { ...BOOKS[0], id: 37, title: "Quiet Rooms" } }));
  e.push(entry({ method: "PUT", url: `${API}/books/12`, auth: true, req: { title: "The Silent Orchard", price: 15, status: "in_stock" }, res: BOOKS[0] }));
  e.push(entry({ method: "DELETE", url: `${API}/books/21`, auth: true, status: 204 }));

  // Authors and their books
  for (const [id, name, n] of [[7, "Mira Okafor", 2], [9, "Jonas Lindqvist", 2], [11, "Aiko Tanaka", 2]] as const) {
    e.push(entry({ url: `${API}/authors/${id}`, auth: true, res: author(id, name, n) }));
    e.push(entry({ url: `${API}/authors/${id}/books`, auth: true, res: { items: BOOKS.filter((b) => b.author.id === id), total: n } }));
  }

  // Genres: word-like names that are really one parameter (same response shape each time)
  for (const [slug, n] of [["fantasy", 128], ["scifi", 97], ["mystery", 143], ["romance", 210]] as const) {
    e.push(entry({ url: `${API}/genres/${slug}`, auth: true, res: { name: slug, count: n, topBooks: BOOKS.slice(0, 2).map((b) => ({ id: b.id, title: b.title })) } }));
  }

  // Search and me: different resources that must stay separate
  e.push(entry({ url: `${API}/search?q=ember&type=book`, auth: true, res: { query: "ember", results: [{ kind: "book", id: 35, title: "Salt and Ember" }], took: 12 } }));
  e.push(entry({ url: `${API}/search?q=mira&type=author`, auth: true, res: { query: "mira", results: [{ kind: "author", id: 7, title: "Mira Okafor" }], took: 9 } }));
  e.push(entry({ url: `${API}/me`, auth: true, res: { id: 7, name: "Sample Reader", email: "reader@example.com", plan: "free", createdAt: "2026-01-15T08:00:00Z" } }));
  return { log: { entries: e } };
}
