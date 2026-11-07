import * as Y from "yjs";
import { pool } from "@workspace/db";

type Reader = Pick<typeof pool, "query">;
const cached = new Map<string, { doc: Y.Doc; seq: number }>();
export function invalidateStoredDoc(id: string) {
  cached.get(id)?.doc.destroy();
  cached.delete(id);
}
export function storeCache(id: string, doc: Y.Doc, seq: number) {
  const old = cached.get(id);
  if (old && old.doc !== doc) old.doc.destroy();
  cached.delete(id);
  cached.set(id, { doc, seq });
  // Strict document-count bound. Each accepted document is at most 10 MB encoded.
  while (cached.size > 4) invalidateStoredDoc(cached.keys().next().value!);
}
export function mergeStoredUpdates(snapshot: string, updates: { seq: number; update: string }[]) {
  const doc = new Y.Doc();
  try {
    if (snapshot) Y.applyUpdate(doc, Buffer.from(snapshot, "base64"));
    for (const row of updates) Y.applyUpdate(doc, Buffer.from(row.update, "base64"));
    return doc;
  } catch (error) { doc.destroy(); throw error; }
}
// Caller holds the notebook row lock. The cache is only an optimization, never
// authorization or a source of truth; other instances' commits invalidate by seq.
export async function readStoredDoc(conn: Reader, id: string, seq: number): Promise<Y.Doc> {
  const entry = cached.get(id);
  if (entry?.seq === seq) return entry.doc;
  const doc = await loadDocFromStore(id, conn);
  storeCache(id, doc, seq);
  return doc;
}
export async function loadDocFromStore(id: string, reader: Reader = pool): Promise<Y.Doc> {
  // One statement gives snapshot + tail a single MVCC view, even if compaction
  // or a concurrent save commits while a new SSE client connects.
  const result = await reader.query(
    `SELECT n.yjs_snapshot, n.snapshot_seq, u.seq, u."update"
     FROM comata_notebooks n LEFT JOIN comata_notebook_updates u
       ON u.notebook_id=n.id AND u.seq>n.snapshot_seq
     WHERE n.id=$1 ORDER BY u.seq`, [id]);
  if (!result.rows.length) throw Object.assign(new Error("Notebook not found."), { status: 404 });
  return mergeStoredUpdates(result.rows[0].yjs_snapshot, result.rows.filter(r => r.seq !== null));
}
export async function updateForNotice(id: string, seq: number): Promise<string> {
  const result = await pool.query('SELECT "update" FROM comata_notebook_updates WHERE notebook_id=$1 AND seq=$2', [id, seq]);
  if (result.rows[0]) return result.rows[0].update;
  // A compaction may remove the delta before LISTEN consumes the notification.
  const doc = await loadDocFromStore(id);
  try { return Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"); }
  finally { doc.destroy(); }
}
