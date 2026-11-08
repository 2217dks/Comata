import { randomBytes, randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, notebookMembersTable, notebooksTable, notebookMetaColumns, aiAccessTable } from "@workspace/db";
import {
  CreateNotebookBody, CreateNotebookResponse, GetNotebookResponse, ListNotebooksResponse,
  UpdateNotebookBody, UpdateNotebookResponse, SyncNotebookBody, SendPresenceBody,
  JoinNotebookBody, GetProfileResponse,
} from "@workspace/api-zod";
import * as Y from "yjs";
import { identity, requireMember, userId } from "../lib/auth";
import { loadDoc, loadDocFromStore, membership, newDoc, notebookResponse, persistUpdate, validateDoc } from "../lib/notebooks";
import { broadcast, sendEvent, subscribe, updatePresence, notifyMetadata, isRealtimeReady } from "../lib/realtime";
import { LimitError, MAX_DOCUMENT_BYTES, ValidationError } from "../lib/document-validation";
import { claimLimit } from "../lib/shared-limits";
import { broadcastNotebookMetadata, deleteNotebookRoom, liveblocks, notebookRoomId } from "../lib/liveblocks";

const router: IRouter = Router();
router.use(["/profile", "/notebooks", "/join"], requireMember);
router.get("/profile", async (req, res): Promise<void> => {
  const who = await identity(req);
  const [access] = await db.select().from(aiAccessTable).where(eq(aiAccessTable.email, who.email));
  res.json(GetProfileResponse.parse({ ...who, canGenerate: who.isAdmin || !!access }));
});
router.get("/notebooks", async (req, res): Promise<void> => {
  const entries = await db.select({ notebook: notebookMetaColumns, role: notebookMembersTable.role })
    .from(notebookMembersTable)
    .innerJoin(notebooksTable, eq(notebookMembersTable.notebookId, notebooksTable.id))
    .where(eq(notebookMembersTable.userId, userId(req))).orderBy(desc(notebooksTable.updatedAt));
  res.json(ListNotebooksResponse.parse(entries.map(notebookResponse)));
});
router.post("/notebooks", async (req, res): Promise<void> => {
  const input = CreateNotebookBody.parse(req.body);
  let doc: Y.Doc;
  try { doc = input.initialUpdate ? loadDoc(input.initialUpdate) : newDoc(input.kind, input.background); }
  catch { throw new ValidationError("Invalid initial notebook document."); }
  let snapshot: string;
  let documentBytes: number;
  try {
    validateDoc(doc, input.kind);
    const encoded = Y.encodeStateAsUpdate(doc);
    documentBytes = encoded.byteLength;
    if (documentBytes > MAX_DOCUMENT_BYTES) throw new LimitError("Notebook exceeds the 10 MiB binary document limit.");
    snapshot = Buffer.from(encoded).toString("base64");
  } finally { doc.destroy(); }
  const id = randomUUID();
  const ownerId = userId(req);
  const record = await db.transaction(async tx => {
    const [n] = await tx.insert(notebooksTable).values({
      id, ownerId, title: input.title.trim() || "Untitled notebook", kind: input.kind,
      background: input.background, snapshot, documentBytes, shareToken: randomBytes(32).toString("hex"),
    }).returning(notebookMetaColumns);
    await tx.insert(notebookMembersTable).values({ notebookId: id, userId: ownerId, role: "OWNER" });
    return n;
  });
  res.status(201).json(CreateNotebookResponse.parse(notebookResponse({ notebook: record, role: "OWNER" })));
});
router.get("/notebooks/:id", async (req, res): Promise<void> => {
  const entry = await membership(String(req.params.id), userId(req));
  res.json(GetNotebookResponse.parse(notebookResponse(entry)));
});
router.patch("/notebooks/:id", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const input = UpdateNotebookBody.parse(req.body);
  const entry = await membership(id, userId(req), true);
  if (entry.role !== "OWNER" && (input.allowViewerRuns !== undefined || input.shareRole !== undefined)) {
    res.status(403).json({ error: "Only the notebook owner can change notebook settings." }); return;
  }
  const [n] = await db.update(notebooksTable).set({
    ...input, ...(input.title === undefined ? {} : { title: input.title.trim() || "Untitled notebook" }),
    ...(input.shareRole !== undefined && input.shareRole !== entry.notebook.shareRole ? { shareToken: randomBytes(32).toString("hex") } : {}),
    updatedAt: new Date(),
  }).where(eq(notebooksTable.id, id)).returning(notebookMetaColumns);
  await notifyMetadata(id);
  await broadcastNotebookMetadata(id);
  res.json(UpdateNotebookResponse.parse(notebookResponse({ notebook: n, role: entry.role })));
});
router.delete("/notebooks/:id", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  await membership(id, userId(req), true, true);
  // Delete the realtime room before the database record so connected clients
  // lose access and the service does not retain deleted notebook content.
  await deleteNotebookRoom(id);
  await db.delete(notebooksTable).where(eq(notebooksTable.id, id));
  await notifyMetadata(id, "removed");
  res.sendStatus(204);
});
router.post("/notebooks/:id/updates", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const input = SyncNotebookBody.parse(req.body);
  await membership(id, userId(req), true);
  await claimLimit("update", userId(req));
  const bytes = Buffer.from(input.update, "base64");
  const saved = await persistUpdate(id, userId(req), bytes, input.clientId);
  // Fast path for this process; Postgres NOTIFY also reaches other processes.
  broadcast(id, "update", { update: input.update, clientId: input.clientId });
  res.json(saved);
});
router.get("/notebooks/:id/events", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  await membership(id, userId(req));
  const who = await identity(req);
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId.slice(0, 100) : randomUUID();
  if (!isRealtimeReady()) {
    res.set("Retry-After", "2").status(503).json({ error: "Collaboration is reconnecting. Please retry shortly." }); return;
  }
  res.set({
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive", "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const colors = ["#3a7661", "#ce7452", "#7472b4", "#ba7f22", "#4d87ab"];
  const color = colors[Array.from(who.id).reduce((s, c) => s + c.charCodeAt(0), 0) % colors.length];
  let unsubscribe: () => void;
  try { unsubscribe = await subscribe(id, res, { clientId, userId: who.id, name: who.name, color }); }
  catch { res.end(); return; }
  if (res.destroyed || res.writableEnded) { unsubscribe(); return; }
  // Subscribe before reading the final snapshot so a write between membership
  // lookup and stream setup cannot be missed.
  try {
    const doc = await loadDocFromStore(id);
    try { sendEvent(res, "snapshot", { update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") }); }
    finally { doc.destroy(); }
  } catch { unsubscribe(); res.end(); return; }
  // Recheck metadata periodically so an expired session does not keep a stream
  // alive indefinitely; reconnects are authenticated by Clerk again.
  const keepAlive = setInterval(() => {
    if (!res.destroyed && !res.write(": heartbeat\n\n")) res.end();
  }, 15_000);
  const recheck = setInterval(() => {
    void membership(id, who.id).catch((error: unknown) => {
      if (error instanceof Error && "status" in error && (error.status === 403 || error.status === 404)) {
        sendEvent(res, "removed", {}); res.end();
      }
    });
  }, 30_000);
  const lifetime = setTimeout(() => { sendEvent(res, "reconnect", {}); res.end(); }, 60 * 60_000);
  const cleanup = () => { clearInterval(keepAlive); clearInterval(recheck); clearTimeout(lifetime); unsubscribe(); };
  res.on("close", cleanup);
  if (res.destroyed || res.writableEnded) cleanup();
});
router.post("/notebooks/:id/presence", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const uid = userId(req);
  const input = SendPresenceBody.parse(req.body);
  await membership(id, uid);
  const presence: { x?: number; y?: number; pageId?: string | null; selection?: { elementId: string; anchor: number; head: number; kind: "text" | "code" } | null } = {};
  if (input.x !== undefined) presence.x = input.x;
  if (input.y !== undefined) presence.y = input.y;
  if (input.pageId !== undefined) presence.pageId = input.pageId;
  if (input.selection !== undefined) presence.selection = input.selection;
  await updatePresence(id, uid, input.clientId, presence);
  res.sendStatus(204);
});
router.post("/join", async (req, res): Promise<void> => {
  const { token } = JoinNotebookBody.parse(req.body);
  const uid = userId(req);
  const [notebook] = await db.select(notebookMetaColumns).from(notebooksTable).where(eq(notebooksTable.shareToken, token));
  if (!notebook || notebook.shareRole === "disabled") { res.status(404).json({ error: "This share link is disabled or no longer valid." }); return; }
  await db.insert(notebookMembersTable).values({ notebookId: notebook.id, userId: uid, role: notebook.shareRole })
    .onConflictDoNothing();
  const entry = await membership(notebook.id, uid);
  res.json(notebookResponse(entry));
});
export default router;
