import { pool } from "@workspace/db";

export interface Peer {
  clientId: string; userId: string; name: string; color: string;
  x?: number; y?: number; pageId?: string | null;
  selection?: { elementId: string; anchor: number; head: number; kind: "text" | "code" } | null;
}
export interface PeerKey { id: string; userId: string; clientId: string }
const alive = "updated_at > clock_timestamp() - interval '30 seconds'";
async function notify(conn: { query(text: string, values: unknown[]): Promise<unknown> }, key: PeerKey) {
  await conn.query("SELECT pg_notify('comata_notebook_changes', $1)", [JSON.stringify({ ...key, event: "presence" })]);
}
export async function readPeer({ id, userId, clientId }: PeerKey): Promise<Peer | null> {
  const { rows } = await pool.query(`SELECT peer FROM comata_presence WHERE notebook_id=$1 AND user_id=$2 AND client_id=$3 AND ${alive}`, [id, userId, clientId]);
  return rows[0]?.peer || null;
}
export async function listPeers(id: string): Promise<Peer[]> {
  const { rows } = await pool.query(`SELECT peer FROM comata_presence WHERE notebook_id=$1 AND ${alive}`, [id]);
  return rows.map(r => r.peer);
}
export async function joinPresence(id: string, peer: Peer, connectionId: string) {
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    // Serialize tab admission across servers without locking notebook writes.
    await conn.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [JSON.stringify([id, peer.userId])]);
    await conn.query(`INSERT INTO comata_presence(notebook_id,user_id,client_id,connection_id,peer)
      SELECT $1,$2,$3,$4,$5 WHERE EXISTS (SELECT 1 FROM comata_notebook_members WHERE notebook_id=$1 AND user_id=$2)
      ON CONFLICT (notebook_id,user_id,client_id) DO UPDATE SET connection_id=$4,peer=$5,updated_at=clock_timestamp()`,
    [id, peer.userId, peer.clientId, connectionId, JSON.stringify(peer)]);
    const { rows } = await conn.query(`DELETE FROM comata_presence WHERE notebook_id=$1 AND user_id=$2 AND client_id IN
      (SELECT client_id FROM comata_presence WHERE notebook_id=$1 AND user_id=$2 ORDER BY updated_at DESC,client_id OFFSET 8)
      RETURNING client_id`, [id, peer.userId]);
    for (const row of rows) await notify(conn, { id, userId: peer.userId, clientId: row.client_id });
    await notify(conn, { id, userId: peer.userId, clientId: peer.clientId });
    await conn.query("COMMIT");
  } catch (error) { await conn.query("ROLLBACK"); throw error; }
  finally { conn.release(); }
}
export async function leavePresence(key: PeerKey, connectionId: string) {
  await pool.query(`WITH changed AS (
    DELETE FROM comata_presence WHERE notebook_id=$1 AND user_id=$2 AND client_id=$3 AND connection_id=$4
    RETURNING notebook_id,user_id,client_id)
    SELECT pg_notify('comata_notebook_changes', json_build_object(
      'id',notebook_id,'userId',user_id,'clientId',client_id,'event','presence')::text) FROM changed`,
  [key.id, key.userId, key.clientId, connectionId]);
}
export async function touchPresence(key: PeerKey, connectionId: string): Promise<boolean> {
  const { rowCount } = await pool.query(`UPDATE comata_presence SET updated_at=clock_timestamp()
    WHERE notebook_id=$1 AND user_id=$2 AND client_id=$3 AND connection_id=$4 AND ${alive}
    AND EXISTS (SELECT 1 FROM comata_notebook_members WHERE notebook_id=$1 AND user_id=$2)`,
  [key.id, key.userId, key.clientId, connectionId]);
  return !!rowCount;
}
export async function patchPresence(key: PeerKey, patch: Partial<Peer>) {
  // Shared 35 ms throttle. HTTP updates cannot create or resurrect a socket.
  await pool.query(`WITH changed AS (UPDATE comata_presence SET peer=peer || $4::jsonb,updated_at=clock_timestamp()
    WHERE notebook_id=$1 AND user_id=$2 AND client_id=$3 AND ${alive}
    AND updated_at <= clock_timestamp() - interval '35 milliseconds'
    RETURNING notebook_id,user_id,client_id)
    SELECT pg_notify('comata_notebook_changes', json_build_object(
      'id',notebook_id,'userId',user_id,'clientId',client_id,'event','presence')::text) FROM changed`,
  [key.id, key.userId, key.clientId, JSON.stringify(patch)]);
}
export async function expirePresence() {
  await pool.query(`WITH changed AS (
    DELETE FROM comata_presence WHERE NOT (${alive}) RETURNING notebook_id,user_id,client_id)
    SELECT pg_notify('comata_notebook_changes', json_build_object(
      'id',notebook_id,'userId',user_id,'clientId',client_id,'event','presence')::text) FROM changed`);
}
