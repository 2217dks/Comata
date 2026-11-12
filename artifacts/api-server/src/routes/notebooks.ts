import { randomBytes, randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, notebookMembersTable, notebooksTable, notebookMetaColumns, aiAccessTable, aiSettingsTable } from "@workspace/db";
import {
  CreateNotebookBody, CreateNotebookResponse, GetNotebookResponse, ListNotebooksResponse,
  UpdateNotebookBody, UpdateNotebookResponse, JoinNotebookBody, GetProfileResponse,
} from "@workspace/api-zod";
import * as Y from "yjs";
import { identity, requireMember, userId } from "../lib/auth";
import { loadDoc, membership, newDoc, notebookResponse, validateDoc } from "../lib/notebooks";
import { LimitError, MAX_DOCUMENT_BYTES, ValidationError } from "../lib/document-validation";
import { broadcastNotebookMetadata, deleteNotebookRoom } from "../lib/liveblocks";
import { canGenerateCustomElements } from "../lib/ai-access";

const router: IRouter = Router();
router.use(["/profile", "/notebooks", "/join"], requireMember);
router.get("/profile", async (req, res): Promise<void> => {
  const who = await identity(req);
  const [[access], [settings]] = await Promise.all([
    db.select().from(aiAccessTable).where(eq(aiAccessTable.email, who.email)),
    db.select().from(aiSettingsTable).where(eq(aiSettingsTable.id, "global")),
  ]);
  res.json(GetProfileResponse.parse({
    ...who,
    canGenerate: canGenerateCustomElements(who.isAdmin, !!access, settings?.allowEveryone ?? false),
  }));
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
  await broadcastNotebookMetadata(id, "removed");
  res.sendStatus(204);
});
router.post("/notebooks/:id/updates", async (_req, res): Promise<void> => {
  res.status(410).json({ error: "Notebook sync has moved to Liveblocks. Reload the notebook to reconnect." });
});
router.get("/notebooks/:id/events", async (_req, res): Promise<void> => {
  res.status(410).json({ error: "Notebook sync has moved to Liveblocks. Reload the notebook to reconnect." });
});
router.post("/notebooks/:id/presence", async (_req, res): Promise<void> => {
  res.status(410).json({ error: "Notebook presence has moved to Liveblocks. Reload the notebook to reconnect." });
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
