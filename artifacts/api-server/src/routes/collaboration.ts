import { Router, type IRouter } from "express";
import { AuthorizeCollaborationResponse } from "@workspace/api-zod";
import { identity, requireMember, userId } from "../lib/auth";
import { membership } from "../lib/notebooks";
import { checkpointNotebook, liveblocks, seedNotebookRoom } from "../lib/liveblocks";
import { claimLimit } from "../lib/shared-limits";

const router: IRouter = Router();
router.post("/notebooks/:id/collaboration/auth", requireMember, async (req, res): Promise<void> => {
  res.set("Cache-Control", "no-store");
  const id = String(req.params.id);
  const entry = await membership(id, userId(req));
  const who = await identity(req);
  try {
    const roomId = await seedNotebookRoom(id);
    const colors = ["#3a7661", "#ce7452", "#7472b4", "#ba7f22", "#4d87ab"];
    const color = colors[Array.from(who.id).reduce((sum, c) => sum + c.charCodeAt(0), 0) % colors.length];
    const session = liveblocks().prepareSession(who.id, { userInfo: { name: who.name, color } });
    session.allow(roomId, entry.role === "VIEWER" ? ["room:read", "room:presence:write"] : session.FULL_ACCESS);
    const { status, body } = await session.authorize();
    if (status !== 200) {
      req.log.warn({ providerStatus: status }, "Liveblocks authorization failed");
      res.status(503).json({ error: "Live collaboration is unavailable. Please retry shortly." }); return;
    }
    res.json(AuthorizeCollaborationResponse.parse(JSON.parse(body)));
  } catch {
    req.log.warn("Could not initialize Liveblocks room");
    res.status(503).json({ error: "Unable to connect to Liveblocks. Check the API key and project availability." });
  }
});
router.post("/notebooks/:id/collaboration/checkpoint", requireMember, async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const uid = userId(req);
  await membership(id, uid, true);
  await claimLimit("update", uid);
  await checkpointNotebook(id, uid);
  res.sendStatus(204);
});
export default router;
