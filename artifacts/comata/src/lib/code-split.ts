export const MIN_EDITOR_HEIGHT = 120;
export const MIN_OUTPUT_HEIGHT = 80;
export const DEFAULT_OUTPUT_RATIO = 0.32;
export const SPLIT_STORAGE_PREFIX = "comata.codeSplit.";

export function clampOutputHeight(requested: number, available: number) {
  const max = Math.max(MIN_OUTPUT_HEIGHT, available - MIN_EDITOR_HEIGHT);
  return Math.max(MIN_OUTPUT_HEIGHT, Math.min(max, requested));
}

export function defaultOutputHeight(available: number) {
  return clampOutputHeight(Math.round(available * DEFAULT_OUTPUT_RATIO), available);
}

export function outputHeightAfterDrag(start: number, screenDeltaY: number, effectiveScale: number, available: number) {
  return clampOutputHeight(start - screenDeltaY / (effectiveScale || 1), available);
}

export function outputHeightAfterKey(current: number, key: string, shift: boolean, available: number): number | null {
  const min = MIN_OUTPUT_HEIGHT;
  const max = Math.max(min, available - MIN_EDITOR_HEIGHT);
  const step = shift ? 32 : 8;
  if (key === "ArrowUp") return Math.min(max, current + step);
  if (key === "ArrowDown") return Math.max(min, current - step);
  if (key === "Home") return max;
  if (key === "End") return min;
  return null;
}

export function outputSplitStorageKey(elementId: string) {
  return `${SPLIT_STORAGE_PREFIX}${elementId}`;
}

export function parseStoredOutputHeight(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= MIN_OUTPUT_HEIGHT ? parsed : null;
}

export function effectiveElementScale(rectHeight: number, offsetHeight: number) {
  return rectHeight / offsetHeight || 1;
}
