import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://demo.supabase.co/";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role";
process.env.SUPABASE_STORAGE_BUCKET = "comata";

const storage = await import("./supabase-storage");
const originalFetch = globalThis.fetch;

function mock(body: unknown, status = 200) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

test.after(() => { globalThis.fetch = originalFetch; });

test("builds a signed upload URL under the configured bucket", async () => {
  const calls = mock({ url: "/object/upload/sign/comata/uploads/nb/hash?token=abc" });
  const url = await storage.createSupabaseUploadUrl("/objects/uploads/nb/hash");
  assert.equal(url, "https://demo.supabase.co/storage/v1/object/upload/sign/comata/uploads/nb/hash?token=abc");
  assert.deepEqual(calls, ["https://demo.supabase.co/storage/v1/object/upload/sign/comata/uploads/nb/hash"]);
});

test("reads the Storage info response shape", async () => {
  mock({ size: 42, content_type: "image/png" });
  assert.deepEqual(await storage.supabaseObjectInfo("/objects/uploads/nb/hash"), { size: 42, contentType: "image/png" });
});

test("builds a signed download URL", async () => {
  mock({ signedURL: "/object/sign/comata/uploads/nb/hash?token=abc" });
  assert.equal(
    await storage.createSupabaseDownloadUrl("/objects/uploads/nb/hash"),
    "https://demo.supabase.co/storage/v1/object/sign/comata/uploads/nb/hash?token=abc",
  );
});

test("rejects an object larger than the read limit", async () => {
  globalThis.fetch = (async () => new Response("", { status: 200, headers: { "content-length": "11" } })) as typeof fetch;
  await assert.rejects(() => storage.downloadSupabaseObject("/objects/uploads/nb/hash", 10), /10 MiB/);
});
