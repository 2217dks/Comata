import type { Response } from "express";
import { db, pool, notebooksTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";

interface Peer { clientId: string; userId: string; name: string; color: string; x?: number; y?: number; pageId?: string | null }
interface Subscriber { res: Response; peer: Peer }
const rooms = new Map<string, Set<Subscriber>>();
export function sendEvent(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
export function broadcast(id: string, event: string, data: unknown) {
  for (const subscriber of rooms.get(id) || []) sendEvent(subscriber.res, event, data);
}
function sendPeers(id: string) {
  broadcast(id, "presence", Array.from(rooms.get(id) || []).map(s => s.peer));
}
export function subscribe(id: string, res: Response, peer: Peer) {
  const room = rooms.get(id) || new Set<Subscriber>();
  // Bound concurrent sockets per account (tabs are independent clients).
  const own = [...room].filter(s => s.peer.userId === peer.userId);
  if (own.length >= 8) { own[0].res.end(); room.delete(own[0]); }
  const subscriber = { res, peer };
  room.add(subscriber); rooms.set(id, room); sendPeers(id);
  return () => {
    room.delete(subscriber);
    if (!room.size) rooms.delete(id); else sendPeers(id);
  };
}
export function updatePresence(id: string, userId: string, clientId: string, data: Partial<Peer>) {
  for (const subscriber of rooms.get(id) || []) {
    if (subscriber.peer.userId === userId && subscriber.peer.clientId === clientId) {
      Object.assign(subscriber.peer, data); sendPeers(id); break;
    }
  }
}
let listening = false;
// Postgres notifications fan updates across instances; only a notebook id travels
// in NOTIFY. The document itself stays in its opaque Yjs snapshot.
export async function startRealtime() {
  if (listening) return;
  listening = true;
  try {
    const conn = await pool.connect();
    const reconnect = () => {
      listening = false;
      conn.release(true);
      setTimeout(() => void startRealtime(), 2000).unref();
    };
    conn.on("error", reconnect);
    conn.on("notification", async message => {
      const id = message.payload;
      if (!id || !rooms.has(id)) return;
      try {
        const [n] = await db.select().from(notebooksTable).where(eq(notebooksTable.id, id));
        if (!n) {
          broadcast(id, "removed", {});
          for (const s of rooms.get(id) || []) s.res.end();
        } else {
          broadcast(id, "update", { update: n.snapshot });
          broadcast(id, "metadata", { updatedAt: n.updatedAt.toISOString() });
        }
      } catch { logger.warn("Could not refresh a realtime notebook."); }
    });
    await conn.query("LISTEN comata_notebook_changes");
    logger.info("Comata realtime notification listener started");
  } catch {
    listening = false;
    logger.warn("Realtime notification listener reconnecting");
    setTimeout(() => void startRealtime(), 2000).unref();
  }
}
