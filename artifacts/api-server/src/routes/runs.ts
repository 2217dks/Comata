import { Router, type IRouter } from "express";
import { RunCodeBody, RunCodeResponse, ListRuntimesResponse } from "@workspace/api-zod";
import { requireMember, userId } from "../lib/auth";
import { loadDocFromStore, membership } from "../lib/notebooks";
import { loadLiveNotebook } from "../lib/liveblocks";
import * as Y from "yjs";
import { execute, runtimes, SUPPORTED_LANGUAGES } from "../lib/runner";
import { claimLimit, releaseLimit, SharedLimitError } from "../lib/shared-limits";

const router: IRouter = Router();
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
    const doc = await loadLiveNotebook(input.notebookId);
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
  const lease = await claimLimit("run", uid, false);
  try {
    // Do not count attempts while the runner is offline.
    await runtimes();
    await claimLimit("run", uid, true, lease);
    const output = await execute(input);
    res.set("Cache-Control", "no-store").json(RunCodeResponse.parse(output));
  } catch (err: any) {
    if (err instanceof SharedLimitError) throw err;
    res.status(err.status || 503).json({ error: err.name === "TimeoutError" ? "The code runner did not respond in time. Try again shortly." : err.message || "Code runner unavailable.", code: "RUNNER_OFFLINE" });
  } finally { await releaseLimit("run", uid, lease); }
});
export default router;
