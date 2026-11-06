import { randomBytes, randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, notebookMembersTable, notebooksTable, pool, aiAccessTable } from "@workspace/db";
import {
  CreateNotebookBody, CreateNotebookResponse, GetNotebookResponse, ListNotebooksResponse,
  UpdateNotebookBody, UpdateNotebookResponse, SyncNotebookBody, SendPresenceBody,
  JoinNotebookBody, GetProfileResponse,
} from "@workspace/api-zod";
import * as Y from "yjs";
import { identity, requireMember, userId } from "../lib/auth";
import { loadDoc, membership, newDoc, notebookResponse, persistUpdate, validateDoc } from "../lib/notebooks";
import { broadcast, sendEvent, subscribe, updatePresence } from "../lib/realtime";

const router: IRouter = Router();
router.use(["/profile", "/notebooks", "/join"], requireMember);
router.get("/profile", async (req, res): Promise<void> => {
  const who = await identity(req);
  const [access] = await db.select().from(aiAccessTable).where(eq(aiAccessTable.email, who.email));
  res.json(GetProfileResponse.parse({ ...who, canGenerate: who.isAdmin || !!access }));
});
router.get("/notebooks", async (req, res): Promise<void> => {
  const entries = await db.select({ notebook: notebooksTable, role: notebookMembersTable.role })
    .from(notebookMembersTable)
    .innerJoin(notebooksTable, eq(notebookMembersTable.notebookId, notebooksTable.id))
    .where(eq(notebookMembersTable.userId, userId(req))).orderBy(desc(notebooksTable.updatedAt));
  res.json(ListNotebooksResponse.parse(entries.map(e => notebookResponse(e as any))));
});
router.post("/notebooks", async (req, res): Promise<void> => {
  const input = CreateNotebookBody.parse(req.body);
  const doc = input.initialUpdate ? loadDoc(input.initialUpdate) : newDoc(input.kind, input.background);
  try { validateDoc(doc, input.kind); }
  catch (err) { doc.destroy(); throw Object.assign(err as Error, { status: 400 }); }
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64");
  doc.destroy();
  const id = randomUUID();
  const ownerId = userId(req);
  const record = await db.transaction(async tx => {
    const [n] = await tx.insert(notebooksTable).values({
      id, ownerId, title: input.title.trim() || "Untitled notebook", kind: input.kind,
      background: input.background, snapshot, shareToken: randomBytes(32).toString("hex"),
    }).returning();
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
  }).where(eq(notebooksTable.id, id)).returning();
  await pool.query("SELECT pg_notify('comata_notebook_changes', $1)", [id]);
  res.json(UpdateNotebookResponse.parse(notebookResponse({ notebook: n, role: entry.role })));
});
router.delete("/notebooks/:id", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  await membership(id, userId(req), true, true);
  await db.delete(notebooksTable).where(eq(notebooksTable.id, id));
  await pool.query("SELECT pg_notify('comata_notebook_changes', $1)", [id]);
  res.sendStatus(204);
});
router.post("/notebooks/:id/updates", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const input = SyncNotebookBody.parse(req.body);
  const bytes = Buffer.from(input.update, "base64");
  let saved;
  try { saved = await persistUpdate(id, userId(req), bytes); }
  catch (err: any) {
    if (!err.status) err.status = 400;
    throw err;
  }
  // Fast path for this process; Postgres NOTIFY also reaches other processes.
  broadcast(id, "update", { update: input.update, clientId: input.clientId });
  res.json(saved);
});
router.get("/notebooks/:id/events", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const entry = await membership(id, userId(req));
  const who = await identity(req);
  const clientId = typeof req.query.clientId === "string" ? req.query.clientId.slice(0, 100) : randomUUID();
  res.set({
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
    "Connection": "keep-alive", "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const colors = ["#3a7661", "#ce7452", "#7472b4", "#ba7f22", "#4d87ab"];
  const color = colors[Array.from(who.id).reduce((s, c) => s + c.charCodeAt(0), 0) % colors.length];
  const unsubscribe = subscribe(id, res, { clientId, userId: who.id, name: who.name, color });
  // Subscribe before reading the final snapshot so a write between membership
  // lookup and stream setup cannot be missed.
  const [latest] = await db.select({ snapshot: notebooksTable.snapshot }).from(notebooksTable).where(eq(notebooksTable.id, id));
  sendEvent(res, "snapshot", { update: latest?.snapshot || entry.notebook.snapshot });
  // Recheck metadata periodically so an expired session does not keep a stream
  // alive indefinitely; reconnects are authenticated by Clerk again.
  const keepAlive = setInterval(() => { if (!res.destroyed) res.write(": heartbeat\n\n"); }, 15_000);
  const lifetime = setTimeout(() => res.end(), 10 * 60_000);
  res.on("close", () => { clearInterval(keepAlive); clearTimeout(lifetime); unsubscribe(); });
});
const presenceLimits = new Map<string, number>();
router.post("/notebooks/:id/presence", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const uid = userId(req);
  const input = SendPresenceBody.parse(req.body);
  const key = `${id}:${uid}:${input.clientId}`;
  if ((presenceLimits.get(key) || 0) + 35 > Date.now()) { res.sendStatus(204); return; }
  presenceLimits.set(key, Date.now());
  if (presenceLimits.size > 5000) for (const [k, t] of presenceLimits) if (t < Date.now() - 60_000) presenceLimits.delete(k);
  await membership(id, uid);
  updatePresence(id, uid, input.clientId, { x: input.x, y: input.y, pageId: input.pageId });
  res.sendStatus(204);
});
router.post("/join", async (req, res): Promise<void> => {
  const { token } = JoinNotebookBody.parse(req.body);
  const uid = userId(req);
  const [notebook] = await db.select().from(notebooksTable).where(eq(notebooksTable.shareToken, token));
  if (!notebook || notebook.shareRole === "disabled") { res.status(404).json({ error: "This share link is disabled or no longer valid." }); return; }
  await db.insert(notebookMembersTable).values({ notebookId: notebook.id, userId: uid, role: notebook.shareRole })
    .onConflictDoNothing();
  const entry = await membership(notebook.id, uid);
  res.json(notebookResponse(entry));
});
export default router;
