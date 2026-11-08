import { createHash } from "node:crypto";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_CONTENT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageContentType = typeof IMAGE_CONTENT_TYPES[number];

export class ImageValidationError extends Error {
  constructor(message: string, readonly status: 413 | 415 | 422) {
    super(message);
  }
}

export function validateImageBytes(bytes: Uint8Array, contentType: string, expectedHash: string): void {
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ImageValidationError("Image exceeds the 10 MiB limit.", 413);
  }
  const matches = contentType === "image/png"
    ? bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
      bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
    : contentType === "image/jpeg"
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : contentType === "image/webp"
        ? bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP"
        : contentType === "image/gif"
          ? bytes.length >= 6 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a")
          : false;
  if (!matches) {
    throw new ImageValidationError("Image bytes do not match a supported image type.", 415);
  }
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== expectedHash) {
    throw new ImageValidationError("Image content hash did not match its upload metadata.", 422);
  }
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}
