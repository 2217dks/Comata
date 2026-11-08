import { Liveblocks } from "@liveblocks/node";
import * as Y from "yjs";
import { pool } from "@workspace/db";
import { loadDocFromStore, invalidateStoredDoc } from "./notebook-store";
import { applyValidatedUpdate, MAX_DOCUMENT_BYTES, LimitError } from "./document-validation";
import { logger } from "./logger";

let client: Liveblocks | undefined;
export function liveblocks() {
  if (!process.env.LIVEBLOCKS_SECRET_KEY) {
    throw Object.assign(new Error("Live collaboration is not configured. Add LIVEBLOCKS_SECRET_KEY to the API server."), { status: 503 });
  }
  return client ??= new Liveblocks({ secret: process.env.LIVEBLOCKS_SECRET_KEY });
}
export function notebookRoomId(id: string) {
  return `comata:${process.env.NODE_ENV === "production" ? "production" : "development"}:${id}`;
}
const requestOptions = () => ({ signal: AbortSignal.timeout(15_000) });
export async function seedNotebookRoom(id: string) {
  const lb = liveblocks();
  const roomId = notebookRoomId(id);
  await lb.getOrCreateRoom(roomId, { defaultAccesses: [] }, requestOptions());
  const doc = await loadDocFromStore(id);
  try {
    // Only send CRDT operations the room is missing. Repeating authorization
    // after reconnect does not re-upload the whole notebook or duplicate data.
    const remoteBytes = new Uint8Array(await lb.getYjsDocumentAsBinaryUpdate(roomId, undefined, requestOptions()));
    const remoteDoc = new Y.Doc();
    try {
      Y.applyUpdate(remoteDoc, remoteBytes);
      const missing = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(remoteDoc));
      if (missing.byteLength > 2) {
        await lb.sendYjsBinaryUpdate(roomId, missing, undefined, requestOptions());
      }
    } finally { remoteDoc.destroy(); }
  } finally { doc.destroy(); }
  return roomId;
}
export async function loadLiveNotebook(id: string): Promise<Y.Doc> {
  try {
    const bytes = await liveblocks().getYjsDocumentAsBinaryUpdate(notebookRoomId(id), undefined, requestOptions());
    const doc = new Y.Doc();
    try { Y.applyUpdate(doc, new Uint8Array(bytes)); return doc; }
    catch (error) { doc.destroy(); throw error; }
  } catch (error: any) {
    // An unopened legacy notebook has no room yet. Never mask service outages
    // by silently running stale code from the checkpoint.
    if (error.status === 404) return loadDocFromStore(id);
    throw error;
  }
}
export async function checkpointNotebook(id: string, userId: string) {
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    const { rows } = await conn.query(
      `SELECT n.kind, n.update_seq, m.role FROM comata_notebooks n
       JOIN comata_notebook_members m ON m.notebook_id=n.id
       WHERE n.id=$1 AND m.user_id=$2 FOR UPDATE OF n`, [id, userId]);
    if (!rows[0]) throw Object.assign(new Error("Notebook access was removed."), { status: 404 });
    if (rows[0].role === "VIEWER") throw Object.assign(new Error("This notebook is read-only."), { status: 403 });
    // Fetch inside the row lock so concurrent API instances cannot checkpoint
    // an older state over a newer checkpoint.
    const bytes = new Uint8Array(await liveblocks().getYjsDocumentAsBinaryUpdate(notebookRoomId(id), undefined, requestOptions()));
    if (bytes.byteLength > MAX_DOCUMENT_BYTES) throw new LimitError("Notebook exceeds the 10 MiB binary document limit.");
    const doc = await loadDocFromStore(id, conn);
    try {
      const before = Buffer.from(Y.encodeStateAsUpdate(doc));
      applyValidatedUpdate(doc, bytes, rows[0].kind);
      const encoded = Buffer.from(Y.encodeStateAsUpdate(doc));
      if (!before.equals(encoded)) {
        const seq = rows[0].update_seq + 1;
        await conn.query(
          `UPDATE comata_notebooks SET yjs_snapshot=$2, snapshot_seq=$3,
           update_seq=$3, document_bytes=$4, updated_at=now() WHERE id=$1`,
          [id, encoded.toString("base64"), seq, encoded.byteLength]);
        await conn.query("DELETE FROM comata_notebook_updates WHERE notebook_id=$1 AND seq<=$2", [id, seq]);
      }
    } finally { doc.destroy(); }
    await conn.query("COMMIT");
    invalidateStoredDoc(id);
  } catch (error) {
    await conn.query("ROLLBACK");
    throw error;
  } finally { conn.release(); }
}
export async function broadcastNotebookMetadata(id: string, event: "metadata" | "removed" = "metadata") {
  try {
    await liveblocks().broadcastEvent(notebookRoomId(id), { type: event }, requestOptions());
  } catch (error: any) {
    if (error.status !== 404) logger.warn("Could not notify Liveblocks of notebook metadata changes; clients will refresh periodically");
  }
}
export async function deleteNotebookRoom(id: string) {
  try { await liveblocks().deleteRoom(notebookRoomId(id), requestOptions()); }
  catch (error: any) { if (error.status !== 404) throw error; }
}
