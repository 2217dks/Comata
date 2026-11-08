import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, notebookMembersTable, notebooksTable, notebookMetaColumns, pool } from "@workspace/db";
import * as Y from "yjs";
import { AccessError, applyValidatedUpdate, LimitError, MAX_DOCUMENT_BYTES } from "./document-validation";
import { noticeForUpdate } from "./realtime-protocol";
import { loadDocFromStore, readStoredDoc, storeCache, invalidateStoredDoc } from "./notebook-store";
export { loadDocFromStore };
export { validateDoc } from "./document-validation";

export type NotebookRecord = Omit<typeof notebooksTable.$inferSelect, "snapshot" | "snapshotSeq" | "updateSeq" | "documentBytes">;
export type Membership = { notebook: NotebookRecord; role: string };
export async function membership(id: string, userId: string, write = false, ownerOnly = false): Promise<Membership> {
  const [entry] = await db.select({ notebook: notebookMetaColumns, role: notebookMembersTable.role })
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
// Row locking makes independent API instances merge against the latest snapshot,
// rather than overwriting a peer's changes with a stale in-memory document.
export async function persistUpdate(id: string, userId: string, bytes: Uint8Array, clientId: string) {
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) throw new LimitError("Notebook exceeds the 10 MiB binary document limit.");
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    // Lock a small metadata row first. Snapshot bytes are loaded only on cache miss.
    const result = await conn.query("SELECT n.kind, n.snapshot_seq, n.update_seq, n.document_bytes, m.role FROM comata_notebooks n JOIN comata_notebook_members m ON m.notebook_id=n.id WHERE n.id=$1 AND m.user_id=$2 FOR UPDATE OF n", [id, userId]);
    const row = result.rows[0];
    if (!row) throw new AccessError("Notebook access was removed.", 404);
    if (row.role === "VIEWER") throw new AccessError("This notebook is read-only.", 403);
    const doc = await readStoredDoc(conn, id, row.update_seq);
    applyValidatedUpdate(doc, bytes, row.kind);
    const seq = row.update_seq + 1;
    // Upper bound between checkpoints avoids encoding the full doc per save.
    // At the boundary compact early to measure the actual encoded document.
    const estimatedBytes = row.document_bytes + bytes.byteLength;
    const compact = row.document_bytes === 0 || seq - row.snapshot_seq >= 50 || estimatedBytes > MAX_DOCUMENT_BYTES;
    let snapshot: string | undefined;
    let documentBytes = estimatedBytes;
    if (compact) {
      const encoded = Y.encodeStateAsUpdate(doc);
      documentBytes = encoded.byteLength;
      if (documentBytes > MAX_DOCUMENT_BYTES) throw new LimitError("Notebook exceeds the 10 MiB binary document limit.");
      snapshot = Buffer.from(encoded).toString("base64");
    }
    await conn.query("INSERT INTO comata_notebook_updates (notebook_id, seq, \"update\", user_id, client_id) VALUES ($1,$2,$3,$4,$5)",
      [id, seq, Buffer.from(bytes).toString("base64"), userId, clientId]);
    const updated = snapshot === undefined
      ? await conn.query("UPDATE comata_notebooks SET update_seq=$2, document_bytes=$3, updated_at=now() WHERE id=$1 RETURNING updated_at", [id, seq, documentBytes])
      : await conn.query("UPDATE comata_notebooks SET yjs_snapshot=$2, snapshot_seq=$3, update_seq=$3, document_bytes=$4, updated_at=now() WHERE id=$1 RETURNING updated_at", [id, snapshot, seq, documentBytes]);
    if (compact) await conn.query("DELETE FROM comata_notebook_updates WHERE notebook_id=$1 AND seq <= $2", [id, seq]);
    await conn.query("SELECT pg_notify('comata_notebook_changes', $1)", [JSON.stringify(noticeForUpdate(id, seq, clientId))]);
    await conn.query("COMMIT");
    storeCache(id, doc, seq);
    return { savedAt: new Date(updated.rows[0].updated_at).toISOString() };
  } catch (err) {
    invalidateStoredDoc(id);
    await conn.query("ROLLBACK");
    throw err;
  } finally { conn.release(); }
}
