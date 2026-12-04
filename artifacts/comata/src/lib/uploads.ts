import * as Y from "yjs";
import { requestUploadUrl } from "@workspace/api-client-react";
import { sha256 } from "./format";
import { payloadJson, payloadMap } from "./notebook";

const base = import.meta.env.BASE_URL.replace(/\/$/, "");
const types = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export async function uploadImage(file: File, notebookId: string): Promise<{ src: string; assetHash: string }> {
  if (!types.has(file.type) || file.size > 10 * 1024 * 1024 || !file.size) throw new Error("Choose a PNG, JPEG, WebP, or GIF image up to 10 MiB.");
  const assetHash = await sha256(new Uint8Array(await file.arrayBuffer()));
  const signed = await requestUploadUrl({
    notebookId, hash: assetHash, name: file.name, size: file.size,
    contentType: file.type as "image/png" | "image/jpeg" | "image/webp" | "image/gif",
  });
  const response = await fetch(signed.uploadURL, { method: "PUT", body: file, headers: { "Content-Type": file.type, "x-upsert": "true" } });
  if (!response.ok) throw new Error("The image could not be uploaded. Please try again.");
  const verified = await fetch(`${base}/api/storage${signed.objectPath}`, { method: "HEAD" });
  if (!verified.ok) throw new Error("The uploaded file is not a valid PNG, JPEG, WebP, or GIF image, or its size/hash did not match.");
  return { src: `${base}/api/storage${signed.objectPath}`, assetHash };
}
export async function persistImportedImages(doc: Y.Doc, notebookId: string): Promise<void> {
  for (const map of doc.getMap<Y.Map<any>>("elements").values()) {
    if (!(map instanceof Y.Map) || map.get("kind") !== "image") continue;
    const payload = payloadJson(map.get("payload"));
    if (!payload?.src?.startsWith("blob:")) continue;
    const response = await fetch(payload.src);
    if (!response.ok) throw new Error("An imported image could not be read.");
    const blob = await response.blob();
    const file = new File([blob], `image-${payload.assetHash}`, { type: blob.type });
    const uploaded = await uploadImage(file, notebookId);
    const old = payload.src;
    doc.transact(() => map.set("payload", payloadMap({ ...payload, ...uploaded })));
    URL.revokeObjectURL(old);
  }
}
