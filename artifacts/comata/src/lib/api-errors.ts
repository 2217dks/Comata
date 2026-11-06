export function errorStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err) {
    const s = (err as { status: unknown }).status;
    return typeof s === 'number' ? s : null;
  }
  return null;
}

export function errorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (!err) return fallback;
  const data = (err as { data?: unknown }).data;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    const m = d.message ?? d.error ?? d.detail;
    if (typeof m === 'string' && m) return m;
  }
  if (err instanceof Error && err.message) return err.message.replace(/^HTTP \d+ [^:]*:?\s*/, '') || fallback;
  return fallback;
}

export function retryAfterSeconds(err: unknown, fallback = 60): number {
  const data = (err as { data?: unknown })?.data;
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>;
    const v = d.retryAfter ?? d.retry_after ?? d.retryAfterSeconds;
    if (typeof v === 'number' && v > 0) return Math.ceil(v);
  }
  return fallback;
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
