import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { RequestUploadUrlBody } from "@workspace/api-zod";
import { MAX_DOCUMENT_BYTES } from "./document-validation";
import { ImageValidationError, MAX_IMAGE_BYTES, validateImageBytes } from "./image-validation";

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

test("image validation checks PNG, JPEG, WebP, and GIF signatures and content hashes", () => {
  const samples = [
    ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["image/jpeg", [0xff, 0xd8, 0xff]],
    ["image/webp", [...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP")]],
    ["image/gif", [...Buffer.from("GIF89a")]],
  ] as const;
  for (const [contentType, header] of samples) {
    const bytes = Uint8Array.from(header);
    assert.doesNotThrow(() => validateImageBytes(bytes, contentType, hash(bytes)));
  }
  assert.throws(() => validateImageBytes(Uint8Array.from(samples[0][1]), "image/jpeg", hash(Uint8Array.from(samples[0][1]))),
    (error: unknown) => error instanceof ImageValidationError && error.status === 415);
  const png = Uint8Array.from(samples[0][1]);
  assert.throws(() => validateImageBytes(png, "image/png", "0".repeat(64)),
    (error: unknown) => error instanceof ImageValidationError && error.status === 422);
});

test("the binary image limit is inclusive at 10 MiB and rejects larger objects", () => {
  assert.equal(MAX_IMAGE_BYTES, MAX_DOCUMENT_BYTES);
  const exactLimit = new Uint8Array(MAX_IMAGE_BYTES);
  exactLimit.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.doesNotThrow(() => validateImageBytes(exactLimit, "image/png", hash(exactLimit)));
  const tooLarge = new Uint8Array(MAX_IMAGE_BYTES + 1);
  tooLarge.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.throws(() => validateImageBytes(tooLarge, "image/png", hash(tooLarge)),
    (error: unknown) => error instanceof ImageValidationError && error.status === 413);
});

test("the generated upload contract uses the same inclusive 10 MiB binary limit", () => {
  const request = {
    name: "image.png",
    size: MAX_IMAGE_BYTES,
    contentType: "image/png",
    notebookId: "notebook",
    hash: "a".repeat(64),
  };
  assert.equal(RequestUploadUrlBody.safeParse(request).success, true);
  assert.equal(RequestUploadUrlBody.safeParse({ ...request, size: MAX_IMAGE_BYTES + 1 }).success, false);
});
