import { Router, type IRouter } from "express";
import { RunCodeBody, RunCodeResponse, ListRuntimesResponse } from "@workspace/api-zod";
import { requireMember, userId } from "../lib/auth";
import { loadDocFromStore, membership } from "../lib/notebooks";
import * as Y from "yjs";
import { execute, runtimes, SUPPORTED_LANGUAGES } from "../lib/runner";

const router: IRouter = Router();
const locks = new Set<string>();
const rate = new Map<string, number[]>();
router.get("/runtimes", async (_req, res): Promise<void> => {
  try {
    const list = await runtimes();
    const supportedIds = SUPPORTED_LANGUAGES;
    const expanded = list.flatMap(r => [r.language, ...(r.aliases || [])].filter(language => supportedIds.has(language)).map(language => ({ language, version: r.version })));
    const unique = [...new Map(expanded.map(r => [r.language, r])).values()];
    res.json(ListRuntimesResponse.parse({ available: unique.length > 0, runtimes: unique, message: unique.length ? "Connected to Piston" : "The runner has no supported languages installed." }));
  } catch {
    res.json({ available: false, runtimes: [], message: "Code runner unavailable. Check the runner service, RUNNER_DOMAIN, and RUNNER_TOKEN. Your code is saved and remains editable." });
  }
});
router.post("/runs", requireMember, async (req, res): Promise<void> => {
  const input = RunCodeBody.parse(req.body);
  const uid = userId(req);
  const entry = await membership(input.notebookId, uid);
  if (entry.role === "VIEWER" && !entry.notebook.allowViewerRuns) {
    res.status(403).json({ error: "The owner has not enabled runs for viewers." }); return;
  }
  if (entry.role === "VIEWER") {
    const doc = await loadDocFromStore(input.notebookId);
    const element = doc.getMap<Y.Map<any>>("elements").get(input.elementId);
    if (!element || element.get("kind") !== "code") {
      doc.destroy(); res.status(404).json({ error: "This code element no longer exists." }); return;
    }
    const rawPayload = element.get("payload");
    const payload = rawPayload instanceof Y.Map ? rawPayload.toJSON() : rawPayload;
    input.source = String(payload.source || "");
    input.filename = String(payload.filename || "main.py");
    input.language = String(payload.language || "python");
    doc.destroy();
  }
  if (locks.has(uid)) { res.status(409).json({ error: "Wait for your current run to finish." }); return; }
  const recent = (rate.get(uid) || []).filter(t => t > Date.now() - 60_000);
  if (recent.length >= 5) {
    const retryAfter = Math.ceil((recent[0] + 60_000 - Date.now()) / 1000);
    res.set("Retry-After", String(retryAfter)).status(429).json({ error: "Run limit reached. Five runs are allowed per minute.", retryAfter }); return;
  }
  locks.add(uid);
  try {
    // Do not count attempts while the runner is offline.
    await runtimes();
    recent.push(Date.now()); rate.set(uid, recent);
    if (rate.size > 1000) for (const [key, entries] of rate) if (entries.every(t => t < Date.now() - 60_000)) rate.delete(key);
    const output = await execute(input);
    res.set("Cache-Control", "no-store").json(RunCodeResponse.parse(output));
  } catch (err: any) {
    res.status(err.status || 503).json({ error: err.name === "TimeoutError" ? "The code runner did not respond in time. Try again shortly." : err.message || "Code runner unavailable.", code: "RUNNER_OFFLINE" });
  } finally { locks.delete(uid); }
});
export default router;
