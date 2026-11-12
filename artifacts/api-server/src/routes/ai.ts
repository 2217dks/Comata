import { randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { db, aiAccessTable, aiSettingsTable, generatedElementsTable } from "@workspace/db";
import {
  GenerateElementBody, GrantAiAccessBody, UpdateAiAccessSettingsBody,
  GenerateElementResponse, ListGeneratedElementsResponse, GetAiAccessSettingsResponse, UpdateAiAccessSettingsResponse,
} from "@workspace/api-zod";
import { identity, requireMember, userId } from "../lib/auth";
import { membership } from "../lib/notebooks";
import { generateWidget } from "../lib/generation";
import { claimLimit, releaseLimit } from "../lib/shared-limits";
import { canGenerateCustomElements } from "../lib/ai-access";

const router: IRouter = Router();
router.use("/ai", requireMember);
router.get("/ai/library", async (req, res): Promise<void> => {
  const rows = await db.select().from(generatedElementsTable).where(eq(generatedElementsTable.userId, userId(req))).orderBy(desc(generatedElementsTable.createdAt)).limit(300);
  res.json(ListGeneratedElementsResponse.parse(rows.map(r => ({ ...r, createdAt: r.createdAt.toISOString() }))));
});
router.get("/ai/settings", async (req, res): Promise<void> => {
  const who = await identity(req);
  if (!who.isAdmin) { res.status(403).json({ error: "Only the configured AI administrator can manage access." }); return; }
  const [settings] = await db.select().from(aiSettingsTable).where(eq(aiSettingsTable.id, "global"));
  res.json(GetAiAccessSettingsResponse.parse({ allowEveryone: settings?.allowEveryone ?? false }));
});
router.patch("/ai/settings", async (req, res): Promise<void> => {
  const who = await identity(req);
  if (!who.isAdmin) { res.status(403).json({ error: "Only the configured AI administrator can manage access." }); return; }
  const input = UpdateAiAccessSettingsBody.parse(req.body);
  const [settings] = await db.insert(aiSettingsTable)
    .values({ id: "global", allowEveryone: input.allowEveryone })
    .onConflictDoUpdate({
      target: aiSettingsTable.id,
      set: { allowEveryone: input.allowEveryone, updatedAt: new Date() },
    })
    .returning({ allowEveryone: aiSettingsTable.allowEveryone });
  res.json(UpdateAiAccessSettingsResponse.parse(settings));
});
router.post("/ai/generate", async (req, res): Promise<void> => {
  const input = GenerateElementBody.parse(req.body);
  const who = await identity(req);
  await membership(input.notebookId, who.id, true);
  const [[access], [settings]] = await Promise.all([
    db.select().from(aiAccessTable).where(eq(aiAccessTable.email, who.email)),
    db.select().from(aiSettingsTable).where(eq(aiSettingsTable.id, "global")),
  ]);
  if (!canGenerateCustomElements(who.isAdmin, !!access, settings?.allowEveryone ?? false)) {
    res.status(403).json({ error: "AI Create is restricted. Ask the administrator to grant your email access." }); return;
  }
  const lease = await claimLimit("ai", who.id);
  try {
    const generated = await generateWidget(input.prompt, input.previousHtml, input);
    const [record] = await db.insert(generatedElementsTable).values({
      id: randomUUID(), userId: who.id, prompt: input.prompt, ...generated,
      specVersion: 3,
    }).returning();
    res.json(GenerateElementResponse.parse({ ...record, createdAt: record.createdAt.toISOString() }));
  } catch (err: any) {
    // No SDK error objects are logged: those can include request headers.
    req.log.warn("AI generation did not complete");
    res.status(err.status || 502).json({ error: err.status ? err.message : "AI generation failed. Check the Gemini key's access and quota, then retry." });
  } finally { await releaseLimit("ai", who.id, lease); }
});
router.get("/ai/access", async (req, res): Promise<void> => {
  const who = await identity(req);
  if (!who.isAdmin) { res.status(403).json({ error: "Only the configured AI administrator can manage access." }); return; }
  const entries = await db.select().from(aiAccessTable).orderBy(desc(aiAccessTable.createdAt));
  res.json(entries.map(e => ({ email: e.email, createdAt: e.createdAt.toISOString() })));
});
router.post("/ai/access", async (req, res): Promise<void> => {
  const who = await identity(req);
  if (!who.isAdmin) { res.status(403).json({ error: "Only the configured AI administrator can manage access." }); return; }
  const input = GrantAiAccessBody.parse(req.body);
  const email = input.email.toLowerCase().trim();
  await db.insert(aiAccessTable).values({ email }).onConflictDoNothing();
  const [entry] = await db.select().from(aiAccessTable).where(eq(aiAccessTable.email, email));
  res.json({ email, createdAt: entry.createdAt.toISOString() });
});
router.delete("/ai/access/:email", async (req, res): Promise<void> => {
  const who = await identity(req);
  if (!who.isAdmin) { res.status(403).json({ error: "Only the configured AI administrator can manage access." }); return; }
  await db.delete(aiAccessTable).where(eq(aiAccessTable.email, String(req.params.email).toLowerCase()));
  res.sendStatus(204);
});
export default router;
