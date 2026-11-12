import { pgSchema, pgTable, text, boolean, timestamp, integer, primaryKey, bigserial, uniqueIndex, index, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { databaseSchema } from "./config";

export const comataSchema = databaseSchema === "public" ? null : pgSchema(databaseSchema);
const comataTable: typeof pgTable = comataSchema
  ? comataSchema.table.bind(comataSchema) as unknown as typeof pgTable
  : pgTable;

export const notebooksTable = comataTable("comata_notebooks", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  background: text("background").notNull().default("light"),
  snapshot: text("yjs_snapshot").notNull().default(""),
  snapshotSeq: integer("snapshot_seq").notNull().default(0),
  updateSeq: integer("update_seq").notNull().default(0),
  documentBytes: integer("document_bytes").notNull().default(0),
  allowViewerRuns: boolean("allow_viewer_runs").notNull().default(false),
  shareRole: text("share_role").notNull().default("disabled"),
  shareToken: text("share_token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
// Explicit projection: authorization and metadata must never fetch document bytes.
export const notebookMetaColumns = {
  id: notebooksTable.id, ownerId: notebooksTable.ownerId, title: notebooksTable.title,
  kind: notebooksTable.kind, background: notebooksTable.background,
  allowViewerRuns: notebooksTable.allowViewerRuns, shareRole: notebooksTable.shareRole,
  shareToken: notebooksTable.shareToken, createdAt: notebooksTable.createdAt, updatedAt: notebooksTable.updatedAt,
};
export const notebookUpdatesTable = comataTable("comata_notebook_updates", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  update: text("update").notNull(),
  userId: text("user_id").notNull(),
  clientId: text("client_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("comata_notebook_updates_nb_seq").on(t.notebookId, t.seq)]);
export const notebookMembersTable = comataTable("comata_notebook_members", {
  notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  role: text("role").notNull(),
}, t => [primaryKey({ columns: [t.notebookId, t.userId] })]);
export const aiAccessTable = comataTable("comata_ai_access", {
  email: text("email").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const aiSettingsTable = comataTable("comata_ai_settings", {
  id: text("id").primaryKey(),
  allowEveryone: boolean("allow_everyone").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const generatedElementsTable = comataTable("comata_generated_elements", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  prompt: text("prompt").notNull(),
  html: text("html").notNull(),
  specVersion: integer("spec_version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const notebookAssetsTable = comataTable("comata_notebook_assets", {
  objectPath: text("object_path").primaryKey(),
  notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
});
export const insertNotebookSchema = createInsertSchema(notebooksTable).omit({ createdAt: true, updatedAt: true });
export type InsertNotebook = z.infer<typeof insertNotebookSchema>;

// Ephemeral shared coordination, never document state or execution inputs.
export const presenceTable = comataTable("comata_presence", {
  notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  clientId: text("client_id").notNull(),
  connectionId: text("connection_id").notNull(),
  peer: jsonb("peer").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.notebookId, t.userId, t.clientId] }), index("comata_presence_expiry").on(t.updatedAt)]);

export const limitsTable = comataTable("comata_limits", {
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  attempts: jsonb("attempts").$type<number[]>().notNull().default([]),
  leaseToken: text("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.scope, t.userId] }), index("comata_limits_expiry").on(t.updatedAt)]);
