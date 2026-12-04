const url = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const bucket = process.env.SUPABASE_STORAGE_BUCKET ?? "comata";

export function usingSupabaseStorage() {
  return Boolean(url && key);
}

function authHeaders() {
  return { apikey: key, Authorization: `Bearer ${key}` };
}

/** `/objects/uploads/abc/hash` -> `uploads/abc/hash` */
function storageKey(objectPath: string) {
  return objectPath.replace(/^\/?objects\//, "").replace(/^\/+/, "");
}

function encodedPath(objectPath: string) {
  return storageKey(objectPath).split("/").map(encodeURIComponent).join("/");
}

function unavailable() {
  return Object.assign(new Error("Image storage is unavailable."), { status: 503 });
}

export async function createSupabaseUploadUrl(objectPath: string): Promise<string> {
  const response = await fetch(
    `${url}/storage/v1/object/upload/sign/${bucket}/${encodedPath(objectPath)}`,
    { method: "POST", headers: { ...authHeaders(), "x-upsert": "true" } },
  );
  if (!response.ok) throw unavailable();
  const data = (await response.json()) as { url?: string };
  if (!data.url) throw unavailable();
  return `${url}/storage/v1${data.url}`;
}

export async function supabaseObjectInfo(objectPath: string): Promise<{ size: number; contentType: string }> {
  const response = await fetch(
    `${url}/storage/v1/object/info/${bucket}/${encodedPath(objectPath)}`,
    { headers: authHeaders() },
  );
  if (response.status === 404) {
    throw Object.assign(new Error("Object not found"), { status: 404 });
  }
  if (!response.ok) throw unavailable();
  const data = (await response.json()) as {
    size?: number; content_type?: string; contentType?: string; mimetype?: string;
    metadata?: { mimetype?: string; contentType?: string };
  };
  const size = Number(data.size);
  const contentType = data.content_type ?? data.contentType ?? data.mimetype
    ?? data.metadata?.mimetype ?? data.metadata?.contentType ?? "";
  if (!Number.isSafeInteger(size) || !contentType) throw unavailable();
  return { size, contentType };
}

export async function createSupabaseDownloadUrl(objectPath: string, expiresIn = 3600): Promise<string> {
  const response = await fetch(
    `${url}/storage/v1/object/sign/${bucket}/${encodedPath(objectPath)}`,
    { method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn }) },
  );
  if (!response.ok) throw unavailable();
  const data = (await response.json()) as { signedURL?: string };
  if (!data.signedURL) throw unavailable();
  return `${url}/storage/v1${data.signedURL}`;
}

export async function downloadSupabaseObject(objectPath: string, maxBytes: number): Promise<Buffer> {
  const response = await fetch(
    `${url}/storage/v1/object/${bucket}/${encodedPath(objectPath)}`,
    { headers: authHeaders() },
  );
  if (response.status === 404) {
    throw Object.assign(new Error("Object not found"), { status: 404 });
  }
  if (!response.ok) throw unavailable();
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) {
    throw Object.assign(new Error("Image exceeds the 10 MiB limit."), { status: 413 });
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength > maxBytes) {
    throw Object.assign(new Error("Image exceeds the 10 MiB limit."), { status: 413 });
  }
  return bytes;
}
