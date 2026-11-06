import { pgTable, text, boolean, timestamp, integer, primaryKey } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const notebooksTable = pgTable("comata_notebooks", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  background: text("background").notNull().default("light"),
  snapshot: text("yjs_snapshot").notNull().default(""),
  allowViewerRuns: boolean("allow_viewer_runs").notNull().default(false),
  shareRole: text("share_role").notNull().default("disabled"),
  shareToken: text("share_token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const notebookMembersTable = pgTable("comata_notebook_members", {
  notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull(),
  role: text("role").notNull(),
}, t => [primaryKey({ columns: [t.notebookId, t.userId] })]);
export const aiAccessTable = pgTable("comata_ai_access", {
  email: text("email").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const generatedElementsTable = pgTable("comata_generated_elements", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  prompt: text("prompt").notNull(),
  html: text("html").notNull(),
  specVersion: integer("spec_version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const notebookAssetsTable = pgTable("comata_notebook_assets", {
  objectPath: text("object_path").primaryKey(),
  notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
});
export const insertNotebookSchema = createInsertSchema(notebooksTable).omit({ createdAt: true, updatedAt: true });
export type InsertNotebook = z.infer<typeof insertNotebookSchema>;
