export const MAX_2D_SAMPLES = 2048;
export const MAX_CONTOUR_CELLS = 60_000;
export const SLIDER_GEOMETRY_DEBOUNCE_MS = 120;

export function boundedDevicePixelRatio(dpr: number): number {
  return Number.isFinite(dpr) ? Math.min(2, Math.max(1, dpr)) : 1;
}

export function plotSampleCount(width: number, dpr: number): number {
  return Math.max(2, Math.min(MAX_2D_SAMPLES, Math.ceil(Math.max(0, width) * boundedDevicePixelRatio(dpr))));
}

export function contourGridSize(width: number, height: number, dpr: number): { columns: number; rows: number } {
  const ratio = boundedDevicePixelRatio(dpr);
  let columns = Math.max(2, Math.ceil(Math.max(0, width) * ratio / 7));
  let rows = Math.max(2, Math.ceil(Math.max(0, height) * ratio / 7));
  const cells = columns * rows;
  if (cells > MAX_CONTOUR_CELLS) {
    const reduction = Math.sqrt(MAX_CONTOUR_CELLS / cells);
    columns = Math.max(2, Math.floor(columns * reduction));
    rows = Math.max(2, Math.floor(rows * reduction));
    while (columns * rows > MAX_CONTOUR_CELLS) {
      if (columns >= rows) columns--;
      else rows--;
    }
  }
  return { columns, rows };
}

export function implicitSurfaceResolution(adjusting: boolean): number {
  return adjusting ? 12 : 26;
}

export function explicitSurfaceResolution(adjusting: boolean): number {
  return adjusting ? 32 : 64;
}
