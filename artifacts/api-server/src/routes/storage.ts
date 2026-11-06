import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, notebookAssetsTable } from "@workspace/db";
import { RequestUploadUrlBody } from "@workspace/api-zod";
import { requireMember, userId } from "../lib/auth";
import { membership } from "../lib/notebooks";
import { ObjectStorageService } from "../lib/objectStorage";

const router: IRouter = Router();
const storage = new ObjectStorageService();
router.use("/storage", requireMember);
router.post("/storage/uploads/request-url", async (req, res): Promise<void> => {
  const input = RequestUploadUrlBody.parse(req.body);
  await membership(input.notebookId, userId(req), true);
  const objectPath = `/objects/uploads/${input.notebookId}/${input.hash}`;
  const root = storage.getPrivateObjectDir().replace(/\/$/, "");
  const full = `${root}${objectPath.slice("/objects".length)}`.replace(/^\//, "");
  const [bucketName, ...parts] = full.split("/");
  const response = await fetch("http://127.0.0.1:1106/object-storage/signed-object-url", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bucket_name: bucketName, object_name: parts.join("/"),
      method: "PUT", expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw Object.assign(new Error("Image storage is unavailable."), { status: 503 });
  const signed = await response.json() as { signed_url: string };
  await db.insert(notebookAssetsTable).values({
    objectPath, notebookId: input.notebookId, hash: input.hash, size: input.size, contentType: input.contentType,
  }).onConflictDoNothing();
  res.json({ uploadURL: signed.signed_url, objectPath });
});
router.get("/storage/objects/*path", async (req, res): Promise<void> => {
  const path = req.params.path;
  const objectPath = `/objects/${Array.isArray(path) ? path.join("/") : path}`;
  const [asset] = await db.select().from(notebookAssetsTable).where(eq(notebookAssetsTable.objectPath, objectPath));
  if (!asset) { res.status(404).json({ error: "Image not found." }); return; }
  await membership(asset.notebookId, userId(req));
  try {
    const file = await storage.getObjectEntityFile(objectPath);
    const [metadata] = await file.getMetadata();
    if (Number(metadata.size) !== asset.size || Number(metadata.size) > 10 * 1024 * 1024) {
      res.status(400).json({ error: "Image upload size did not match its metadata." }); return;
    }
    res.set({
      "Content-Type": asset.contentType, "Content-Length": String(metadata.size),
      "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
    });
    file.createReadStream().on("error", () => res.destroy()).pipe(res);
  } catch {
    if (!res.headersSent) res.status(404).json({ error: "This image has not finished uploading." });
  }
});
export default router;
