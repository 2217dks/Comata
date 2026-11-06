import { randomUUID } from "node:crypto";
import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { db, aiAccessTable, generatedElementsTable } from "@workspace/db";
import { GenerateElementBody, GrantAiAccessBody, GenerateElementResponse, ListGeneratedElementsResponse } from "@workspace/api-zod";
import { identity, requireMember, userId } from "../lib/auth";
import { membership } from "../lib/notebooks";
import { generateWidget } from "../lib/generation";

const router: IRouter = Router();
router.use("/ai", requireMember);
const locks = new Set<string>();
const generationRate = new Map<string, number[]>();
router.get("/ai/library", async (req, res): Promise<void> => {
  const rows = await db.select().from(generatedElementsTable).where(eq(generatedElementsTable.userId, userId(req))).orderBy(desc(generatedElementsTable.createdAt)).limit(300);
  res.json(ListGeneratedElementsResponse.parse(rows.map(r => ({ ...r, createdAt: r.createdAt.toISOString() }))));
});
router.post("/ai/generate", async (req, res): Promise<void> => {
  const input = GenerateElementBody.parse(req.body);
  const who = await identity(req);
  await membership(input.notebookId, who.id, true);
  const [access] = await db.select().from(aiAccessTable).where(eq(aiAccessTable.email, who.email));
  if (!access && !who.isAdmin) { res.status(403).json({ error: "AI Create is restricted. Ask the administrator to grant your email access." }); return; }
  if (locks.has(who.id)) { res.status(409).json({ error: "Wait for your current element to finish generating." }); return; }
  const recent = (generationRate.get(who.id) || []).filter(t => t > Date.now() - 3600_000);
  if (recent.length >= 20) {
    const retryAfter = Math.ceil((recent[0] + 3600_000 - Date.now()) / 1000);
    res.set("Retry-After", String(retryAfter)).status(429).json({ error: "AI Create is limited to 20 generations per hour.", retryAfter }); return;
  }
  locks.add(who.id);
  recent.push(Date.now()); generationRate.set(who.id, recent);
  try {
    const generated = await generateWidget(input.prompt, input.previousHtml);
    const [record] = await db.insert(generatedElementsTable).values({
      id: randomUUID(), userId: who.id, prompt: input.prompt, ...generated,
      specVersion: input.previousHtml ? 2 : 1,
    }).returning();
    res.json(GenerateElementResponse.parse({ ...record, createdAt: record.createdAt.toISOString() }));
  } catch (err: any) {
    // No SDK error objects are logged: those can include request headers.
    req.log.warn("AI generation did not complete");
    res.status(err.status || 502).json({ error: err.status ? err.message : "AI generation failed. Check the Gemini key's access and quota, then retry." });
  } finally { locks.delete(who.id); }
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
