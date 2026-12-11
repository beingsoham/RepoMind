// Data Model parsers (7 formats) and the Codebase Tour.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

process.env.NODE_ENV = "test";
process.env.REPOMIND_DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-data-"));
const { openRepo } = await import("../server/repo.ts");
const { dataModel } = await import("../server/tools/datamodel.ts");
const { codebaseTour, toCodeTour } = await import("../server/tools/tour.ts");

let dir = "";
const files: Record<string, string> = {
  "README.md": "# Shop\n\nA shop.",
  "package.json": JSON.stringify({ dependencies: { express: "4" } }),
  "prisma/schema.prisma": `model User {\n  id    Int    @id @default(autoincrement())\n  email String @unique\n  posts Post[]\n}\n\nmodel Post {\n  id       Int   @id\n  author   User  @relation(fields: [authorId], references: [id])\n  authorId Int\n  title    String?\n}\n\nenum Role { USER ADMIN }`,
  "db/001_init.sql": `CREATE TABLE IF NOT EXISTS "orders" (\n  id SERIAL PRIMARY KEY,\n  customer_id INTEGER NOT NULL REFERENCES customers(id),\n  total NUMERIC(10, 2)\n);\nCREATE TABLE customers (id SERIAL, name TEXT NOT NULL, PRIMARY KEY (id));\n-- CREATE TABLE ignored (x int);`,
  "shop/models.py": `from django.db import models\n\nclass Category(models.Model):\n    name = models.CharField(max_length=50, unique=True)\n\nclass Product(models.Model):\n    title = models.CharField(max_length=100)\n    category = models.ForeignKey(Category, on_delete=models.CASCADE)\n    tags = models.ManyToManyField("Tag")\n\nclass Tag(models.Model):\n    label = models.CharField(max_length=20)`,
  "api/models.py": `from sqlalchemy import Column, Integer, ForeignKey\nclass Account(Base):\n    __tablename__ = "accounts"\n    id = Column(Integer, primary_key=True)\n\nclass Invoice(Base):\n    __tablename__ = "invoices"\n    id = Column(Integer, primary_key=True)\n    account_id = Column(Integer, ForeignKey("accounts.id"))`,
  "src/models/review.js": `const mongoose = require("mongoose");\nconst reviewSchema = new mongoose.Schema({\n  text: { type: String, required: true },\n  author: { type: mongoose.Schema.Types.ObjectId, ref: "Member" },\n  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: "Member" }],\n});\nmodule.exports = mongoose.model("Review", reviewSchema);\nconst memberSchema = new Schema({ name: String });\nmongoose.model("Member", memberSchema);`,
  "src/entity/Photo.ts": `@Entity()\nexport class Photo {\n  @PrimaryGeneratedColumn()\n  id: number;\n  @Column({ nullable: true })\n  caption: string;\n  @ManyToOne(() => Album, (a) => a.photos)\n  album: Album;\n}\n@Entity()\nexport class Album {\n  @PrimaryGeneratedColumn()\n  id: number;\n}`,
  "src/db/schema.ts": `export const teams = pgTable("teams", {\n  id: serial("id").primaryKey(),\n});\nexport const players = pgTable("players", {\n  id: serial("id").primaryKey(),\n  teamId: integer("team_id").notNull().references(() => teams.id),\n});`,
  "src/index.js": `const db = require("./db");\nconst app = express();\napp.get("/health", ok);\napp.listen(3000);`,
  "src/db.js": `module.exports = {};`,
  "src/util.js": `const db = require("./db");`,
  "src/index.test.js": `require("./db");`,
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "repomind-dm-"));
  for (const [p, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), body);
  }
  await openRepo(dir);
});
after(() => fs.rm(dir, { recursive: true, force: true }));

const rel = (rs: any[], from: string, to: string) => rs.find((r) => r.from === from && r.to === to);

test("Prisma: models, keys, optional fields, relations; enums aren't entities", async () => {
  const { entities, relations } = await dataModel();
  const user = entities.find((e) => e.name === "User")!;
  assert.equal(user.fields.find((f) => f.name === "id")!.pk, true);
  assert.equal(user.fields.find((f) => f.name === "email")!.unique, true);
  assert.equal(entities.find((e) => e.name === "Post")!.fields.find((f) => f.name === "title")!.nullable, true);
  assert.equal(rel(relations, "Post", "User")?.kind, "many-to-one");
  assert.ok(!entities.some((e) => e.name === "Role"));
});

test("SQL: inline REFERENCES, table-level PRIMARY KEY, commented-out tables ignored", async () => {
  const { entities, relations } = await dataModel();
  assert.ok(rel(relations, "orders", "customers"));
  assert.equal(entities.find((e) => e.name === "customers")!.fields.find((f) => f.name === "id")!.pk, true);
  assert.ok(!entities.some((e) => e.name === "ignored"));
});

test("Django and SQLAlchemy", async () => {
  const { relations } = await dataModel();
  assert.equal(rel(relations, "Product", "Category")?.kind, "many-to-one");
  assert.equal(rel(relations, "Product", "Tag")?.kind, "many-to-many");
  assert.ok(rel(relations, "Invoice", "Account"), "ForeignKey('accounts.id') resolves to the Account class");
});

test("Mongoose, TypeORM and Drizzle", async () => {
  const { entities, relations, sources } = await dataModel();
  assert.ok(entities.some((e) => e.name === "Review"));
  assert.ok(rel(relations, "Review", "Member"));
  assert.equal(rel(relations, "Photo", "Album")?.kind, "many-to-one");
  assert.ok(rel(relations, "players", "teams"));
  assert.deepEqual([...sources].sort(), ["Django", "Drizzle", "Mongoose", "Prisma", "SQL", "SQLAlchemy", "TypeORM"]);
});

test("ER diagram is valid Mermaid erDiagram syntax", async () => {
  const { mermaid } = await dataModel();
  assert.match(mermaid, /^erDiagram/);
  assert.match(mermaid, /Post \}o--\|\| User : author/);
});

test("tour goes README → manifest → entry point (at the start line) → core → data → test", async () => {
  const { steps } = await codebaseTour();
  const kinds = steps.map((s) => s.kind);
  assert.deepEqual(kinds.slice(0, 3), ["overview", "manifest", "entry"]);
  const entry = steps.find((s) => s.kind === "entry")!;
  assert.equal(entry.file, "src/index.js");
  assert.equal(entry.line, 2, "points at the line that creates/starts the app");
  assert.ok(steps.some((s) => s.kind === "core" && s.file === "src/db.js"));
  assert.ok(steps.some((s) => s.kind === "data"));
  assert.ok(steps.some((s) => s.kind === "test"));
  const ct = toCodeTour("shop", steps);
  assert.equal(ct.$schema, "https://aka.ms/codetour-schema");
  assert.equal(ct.steps.length, steps.length);
});
