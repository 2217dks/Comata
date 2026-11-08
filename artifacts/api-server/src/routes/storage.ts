import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, notebookAssetsTable } from "@workspace/db";
import { RequestUploadUrlBody } from "@workspace/api-zod";
import { requireMember, userId } from "../lib/auth";
import { membership } from "../lib/notebooks";
import { ObjectStorageService } from "../lib/objectStorage";
import { ImageValidationError, MAX_IMAGE_BYTES, validateImageBytes } from "../lib/image-validation";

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
async function getStorageObject(req: import("express").Request, res: import("express").Response): Promise<void> {
  const path = req.params.path;
  const objectPath = `/objects/${Array.isArray(path) ? path.join("/") : path}`;
  const [asset] = await db.select().from(notebookAssetsTable).where(eq(notebookAssetsTable.objectPath, objectPath));
  if (!asset) { res.status(404).json({ error: "Image not found." }); return; }
  await membership(asset.notebookId, userId(req));
  try {
    const file = await storage.getObjectEntityFile(objectPath);
    const [metadata] = await file.getMetadata();
    const size = Number(metadata.size);
    if (!Number.isSafeInteger(size) || size !== asset.size || size > MAX_IMAGE_BYTES) {
      res.status(400).json({ error: "Image upload size did not match its metadata." }); return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of file.createReadStream()) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.byteLength;
      if (total > MAX_IMAGE_BYTES) throw new ImageValidationError("Image exceeds the 10 MiB limit.", 413);
      chunks.push(bytes);
    }
    const bytes = Buffer.concat(chunks, total);
    if (bytes.byteLength !== asset.size) {
      res.status(400).json({ error: "Image upload size did not match its metadata." }); return;
    }
    validateImageBytes(bytes, asset.contentType, asset.hash);
    res.set({
      "Content-Type": asset.contentType, "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") { res.end(); return; }
    res.send(bytes);
  } catch (error) {
    if (res.headersSent) { res.destroy(); return; }
    if (error instanceof ImageValidationError) {
      res.status(error.status).json({ error: error.message }); return;
    }
    res.status(404).json({ error: "This image has not finished uploading." });
  }
}
router.head("/storage/objects/*path", getStorageObject);
router.get("/storage/objects/*path", getStorageObject);
export default router;
