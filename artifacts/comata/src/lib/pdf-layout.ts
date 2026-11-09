import { PAGE_H, PAGE_W, type Box, type Pt } from "./geometry";

export const PDF_CANVAS_PAGE_GAP = 64;

export function fitPdfPageToSlide(pageWidth: number, pageHeight: number): Box {
  if (!Number.isFinite(pageWidth) || !Number.isFinite(pageHeight) || pageWidth <= 0 || pageHeight <= 0) {
    throw new RangeError("PDF page dimensions must be positive finite numbers.");
  }

  const scale = Math.min(PAGE_W / pageWidth, PAGE_H / pageHeight);
  return { x: 0, y: 0, w: pageWidth * scale, h: pageHeight * scale };
}

export function presentationPdfPageBox(pageWidth: number, pageHeight: number): Box {
  const fit = fitPdfPageToSlide(pageWidth, pageHeight);
  return {
    x: (PAGE_W - fit.w) / 2,
    y: (PAGE_H - fit.h) / 2,
    w: fit.w,
    h: fit.h,
  };
}

/** origin is the top-left of the first 16:9-sized printout area on the canvas. */
export function canvasPdfPageBox(pageIndex: number, origin: Pt, pageWidth: number, pageHeight: number): Box {
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) {
    throw new RangeError("PDF page index must be a non-negative integer.");
  }
  const fit = fitPdfPageToSlide(pageWidth, pageHeight);
  return {
    x: origin.x + (PAGE_W - fit.w) / 2,
    y: origin.y + pageIndex * (PAGE_H + PDF_CANVAS_PAGE_GAP),
    w: fit.w,
    h: fit.h,
  };
}
