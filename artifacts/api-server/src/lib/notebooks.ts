import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, notebookMembersTable, notebooksTable, pool } from "@workspace/db";
import * as Y from "yjs";

export type NotebookRecord = typeof notebooksTable.$inferSelect;
export type Membership = { notebook: NotebookRecord; role: "OWNER" | "EDITOR" | "VIEWER" };
export async function membership(id: string, userId: string, write = false, ownerOnly = false): Promise<Membership> {
  const [entry] = await db.select({ notebook: notebooksTable, role: notebookMembersTable.role })
    .from(notebookMembersTable)
    .innerJoin(notebooksTable, eq(notebookMembersTable.notebookId, notebooksTable.id))
    .where(and(eq(notebookMembersTable.notebookId, id), eq(notebookMembersTable.userId, userId)));
  if (!entry) throw Object.assign(new Error("Notebook not found or you do not have access."), { status: 404 });
  if ((write && entry.role === "VIEWER") || (ownerOnly && entry.role !== "OWNER")) {
    throw Object.assign(new Error(ownerOnly ? "Only the notebook owner can change these settings." : "This notebook is read-only."), { status: 403 });
  }
  return entry as Membership;
}
export function notebookResponse({ notebook: n, role }: Membership) {
  return {
    id: n.id, title: n.title, kind: n.kind, background: n.background, role,
    ownerId: n.ownerId, createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString(),
    allowViewerRuns: n.allowViewerRuns, shareRole: n.shareRole,
    shareToken: role === "OWNER" && n.shareRole !== "disabled" ? n.shareToken : null,
  };
}
export function newDoc(kind: string, background = "light"): Y.Doc {
  const doc = new Y.Doc();
  if (kind === "presentation") doc.getArray("pages").push([{ id: randomUUID(), background: background === "dark" ? "#172722" : "#ffffff" }]);
  return doc;
}
export function loadDoc(snapshot: string): Y.Doc {
  const doc = new Y.Doc();
  if (snapshot) Y.applyUpdate(doc, Buffer.from(snapshot, "base64"));
  return doc;
}
const kinds = new Set(["shape", "ink", "text", "sticky", "code", "math", "custom", "image"]);
const safeColor = /^(#[\da-fA-F]{3,8}|rgba?\([\d., %]+\)|transparent)$/;
export function validateDoc(doc: Y.Doc, kind: string) {
  const elements = doc.getMap<Y.Map<unknown>>("elements");
  const pages = doc.getArray<{ id: string; background: string }>("pages").toArray();
  if (elements.size > 5000 || pages.length > 300) throw new Error("Notebook size limit exceeded.");
  if (kind === "presentation" && !pages.length) throw new Error("A presentation notebook must have at least one page.");
  const pageIds = new Set<string>();
  for (const p of pages) {
    if (!p || typeof p.id !== "string" || p.id.length > 100 || pageIds.has(p.id) || !safeColor.test(p.background)) throw new Error("Invalid page record.");
    pageIds.add(p.id);
  }
  for (const [id, raw] of elements) {
    if (!(raw instanceof Y.Map)) throw new Error("Invalid element record.");
    const e = raw.toJSON();
    if (e.id !== id || id.length > 100 || !kinds.has(e.kind)) throw new Error("Invalid element kind.");
    for (const field of ["x", "y", "w", "h", "rotation", "z"]) {
      if (!Number.isFinite(e[field]) || Math.abs(e[field]) > 10_000_000) throw new Error("Invalid element geometry.");
    }
    if (kind === "presentation" && !pageIds.has(e.pageId)) throw new Error("Element references an unknown page.");
    if (kind === "canvas" && e.pageId != null) throw new Error("Canvas elements cannot belong to pages.");
    if (!e.payload || typeof e.payload !== "object" || Array.isArray(e.payload)) throw new Error("Invalid element payload.");
    if (JSON.stringify(e.payload).length > 250_000) throw new Error("Element payload is too large.");
    if (e.kind === "ink" && (!Array.isArray(e.payload.points) || e.payload.points.length > 40000 || e.payload.points.some((p: unknown) => typeof p !== "number" || !Number.isFinite(p)))) throw new Error("Invalid ink points.");
  }
}
// Row locking makes independent API instances merge against the latest snapshot,
// rather than overwriting a peer's changes with a stale in-memory document.
export async function persistUpdate(id: string, userId: string, bytes: Uint8Array) {
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    const result = await conn.query("SELECT n.kind, n.yjs_snapshot, m.role FROM comata_notebooks n JOIN comata_notebook_members m ON m.notebook_id=n.id WHERE n.id=$1 AND m.user_id=$2 FOR UPDATE OF n", [id, userId]);
    const row = result.rows[0];
    if (!row) throw Object.assign(new Error("Notebook access was removed."), { status: 404 });
    if (row.role === "VIEWER") throw Object.assign(new Error("This notebook is read-only."), { status: 403 });
    const doc = loadDoc(row.yjs_snapshot);
    try {
      Y.applyUpdate(doc, bytes);
      validateDoc(doc, row.kind);
      const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
      if (snapshot.length > 15_000_000) throw Object.assign(new Error("Notebook exceeds the 10 MB document limit."), { status: 413 });
      const updateResult = await conn.query("UPDATE comata_notebooks SET yjs_snapshot=$2, updated_at=now() WHERE id=$1 RETURNING updated_at", [id, snapshot]);
      await conn.query("SELECT pg_notify('comata_notebook_changes', $1)", [id]);
      await conn.query("COMMIT");
      return { savedAt: new Date(updateResult.rows[0].updated_at).toISOString() };
    } finally { doc.destroy(); }
  } catch (err) {
    await conn.query("ROLLBACK");
    throw err;
  } finally { conn.release(); }
}
