import type { Response } from "express";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { instanceId, type NotebookNotice } from "./realtime-protocol";
import { updateForNotice } from "./notebook-store";

interface Peer { clientId: string; userId: string; name: string; color: string; x?: number; y?: number; pageId?: string | null; selection?: { elementId: string; anchor: number; head: number; kind: "text" | "code" } | null }
interface Subscriber { res: Response; peer: Peer }
const rooms = new Map<string, Set<Subscriber>>();
export function sendEvent(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  if (!res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) res.end();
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
export async function notifyMetadata(id: string, event: "metadata" | "removed" = "metadata") {
  broadcast(id, event, {});
  if (event === "removed") for (const s of rooms.get(id) || []) s.res.end();
  await pool.query("SELECT pg_notify('comata_notebook_changes', $1)", [JSON.stringify({ id, event, origin: instanceId })]);
}
// Only identifiers travel in NOTIFY; delta bytes stay in the update log.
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
      try {
        const notice = JSON.parse(message.payload || "{}") as NotebookNotice;
        if (!notice.id || notice.origin === instanceId || !rooms.has(notice.id)) return;
        if (notice.event === "update") {
          const update = await updateForNotice(notice.id, notice.seq);
          broadcast(notice.id, "update", { update, clientId: notice.clientId });
        } else if (notice.event === "metadata" || notice.event === "removed") {
          broadcast(notice.id, notice.event, {});
          if (notice.event === "removed") for (const s of rooms.get(notice.id) || []) s.res.end();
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
