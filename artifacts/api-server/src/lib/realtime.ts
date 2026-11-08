import type { Response } from "express";
import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { logger } from "./logger";
import { isLocalNotice, noticeForMetadata, type NotebookNotice } from "./realtime-protocol";
import { updateForNotice } from "./notebook-store";
import { expirePresence, joinPresence, leavePresence, listPeers, patchPresence, readPeer, touchPresence, type Peer } from "./shared-presence";
import { pruneLimits } from "./shared-limits";

interface Subscriber {
  res: Response; peer: Peer; connectionId: string;
  initializingPresence: boolean; pendingPeers: Map<string, unknown>;
}
const rooms = new Map<string, Set<Subscriber>>();
export function sendEvent(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  if (!res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) res.end();
}
export function broadcast(id: string, event: string, data: unknown) {
  for (const subscriber of rooms.get(id) || []) {
    if (event === "peer" && subscriber.initializingPresence) {
      const key = data as { userId: string; clientId: string };
      subscriber.pendingPeers.set(JSON.stringify([key.userId, key.clientId]), data);
    } else sendEvent(subscriber.res, event, data);
  }
}
export async function subscribe(id: string, res: Response, peer: Peer) {
  if (!isRealtimeReady()) {
    throw Object.assign(new Error("Collaboration is reconnecting. Please retry shortly."), { status: 503 });
  }
  const room = rooms.get(id) || new Set<Subscriber>();
  // Bound concurrent sockets per account (tabs are independent clients).
  const own = [...room].filter(s => s.peer.userId === peer.userId);
  if (own.length >= 8) { own[0].res.end(); room.delete(own[0]); }
  const connectionId = randomUUID();
  const key = { id, userId: peer.userId, clientId: peer.clientId };
  const subscriber: Subscriber = { res, peer, connectionId, initializingPresence: true, pendingPeers: new Map() };
  room.add(subscriber); rooms.set(id, room);
  let closed = false;
  let refreshing = false;
  const heartbeat = setInterval(() => {
    if (closed || refreshing) return;
    refreshing = true;
    void touchPresence(key, connectionId).then(async alive => {
      if (!alive) {
        const { rowCount } = await pool.query("SELECT 1 FROM comata_notebook_members WHERE notebook_id=$1 AND user_id=$2", [id, peer.userId]);
        sendEvent(res, rowCount ? "reconnect" : "removed", {}); res.end();
      }
    }).catch(() => res.end()).finally(() => { refreshing = false; });
  }, 10_000);
  heartbeat.unref();
  const unsubscribe = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    room.delete(subscriber);
    if (!room.size) rooms.delete(id);
    void leavePresence(key, connectionId).catch(() => logger.warn("Could not remove expired peer; TTL will recover it"));
  };
  res.once("close", unsubscribe);
  try {
    await joinPresence(id, peer, connectionId);
    if (closed) { await leavePresence(key, connectionId); return unsubscribe; }
    sendEvent(res, "presence", await listPeers(id));
    subscriber.initializingPresence = false;
    for (const delta of subscriber.pendingPeers.values()) sendEvent(res, "peer", delta);
    subscriber.pendingPeers.clear();
    return unsubscribe;
  } catch (error) { unsubscribe(); throw error; }
}
export async function updatePresence(id: string, userId: string, clientId: string, data: Partial<Peer>) {
  await patchPresence({ id, userId, clientId }, data);
}
let listening = false;
let listenerReady = false;
export function isRealtimeReady() { return listenerReady; }
let maintenanceStarted = false;
// Coalesce cursor bursts while a read is in flight; no queue of promises per move.
const pendingPeerReads = new Map<string, boolean>();
async function refreshPeer(notice: Extract<NotebookNotice, { event: "presence" }>) {
  const key = JSON.stringify([notice.id, notice.userId, notice.clientId]);
  if (pendingPeerReads.has(key)) { pendingPeerReads.set(key, true); return; }
  pendingPeerReads.set(key, true);
  try {
    do {
      pendingPeerReads.set(key, false);
      const peer = await readPeer(notice);
      broadcast(notice.id, "peer", { userId: notice.userId, clientId: notice.clientId, peer });
    } while (pendingPeerReads.get(key) && rooms.has(notice.id));
  } finally { pendingPeerReads.delete(key); }
}
export async function notifyMetadata(id: string, event: "metadata" | "removed" = "metadata") {
  broadcast(id, event, {});
  if (event === "removed") for (const s of rooms.get(id) || []) s.res.end();
  await pool.query("SELECT pg_notify('comata_notebook_changes', $1)", [JSON.stringify(noticeForMetadata(id, event))]);
}
// Only identifiers travel in NOTIFY; delta bytes stay in the update log.
export async function startRealtime() {
  if (!maintenanceStarted) {
    maintenanceStarted = true;
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void Promise.all([expirePresence(), pruneLimits()]).catch(() => logger.warn("Shared coordination cleanup failed"))
        .finally(() => { busy = false; });
    }, 10_000);
    timer.unref();
  }
  if (listening) return;
  listening = true;
  let release: (() => void) | undefined;
  let reconnecting = false;
  const reconnect = () => {
    if (reconnecting) return;
    reconnecting = true;
    listenerReady = false;
    listening = false;
    // NOTIFY is not durable. No stream may survive or open during a gap.
    for (const room of rooms.values()) for (const s of room) {
      sendEvent(s.res, "reconnect", {}); s.res.end();
    }
    release?.();
    setTimeout(() => void startRealtime(), 2000).unref();
  };
  try {
    const conn = await pool.connect();
    release = () => conn.release(true);
    conn.on("error", reconnect);
    conn.on("end", reconnect);
    conn.on("notification", async message => {
      try {
        const notice = JSON.parse(message.payload || "{}") as NotebookNotice;
        if (!notice.id || !rooms.has(notice.id)) return;
        if (notice.event === "presence") {
          await refreshPeer(notice);
          return;
        }
        if (isLocalNotice(notice)) return;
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
    if (reconnecting) return;
    listenerReady = true;
    logger.info("Comata realtime notification listener started");
  } catch {
    logger.warn("Realtime notification listener reconnecting");
    reconnect();
  }
}
