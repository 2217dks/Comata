import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import pdfRendererWorkerUrl from "pdfjs-dist/build/pdf.renderer.min.mjs?url";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
GlobalWorkerOptions.rendererSrc = pdfRendererWorkerUrl;

export const MAX_PDF_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_PDF_PAGES = 50;
const MAX_PAGE_RENDER_DIMENSION = 2400;
const MAX_PAGE_IMAGE_BYTES = 10 * 1024 * 1024;

export type PdfImportProgress = {
  pageNumber: number;
  totalPages: number;
  phase: "rendering" | "uploading";
};

export type RenderedPdfPage = {
  file: File;
  pageNumber: number;
  totalPages: number;
  pageWidth: number;
  pageHeight: number;
};

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("This browser could not encode a PDF page image.")),
      "image/jpeg",
      quality,
    );
  });
}

async function encodePageImage(source: HTMLCanvasElement): Promise<Blob> {
  const scaleFactors = [1, 0.8, 0.64, 0.512, 0.4096];
  const qualities = [0.92, 0.84, 0.76];

  for (const scale of scaleFactors) {
    const canvas = scale === 1 ? source : document.createElement("canvas");
    if (scale !== 1) {
      canvas.width = Math.max(1, Math.floor(source.width * scale));
      canvas.height = Math.max(1, Math.floor(source.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not prepare a PDF page image.");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    }

    try {
      for (const quality of qualities) {
        const blob = await canvasToJpeg(canvas, quality);
        if (blob.size <= MAX_PAGE_IMAGE_BYTES) return blob;
      }
    } finally {
      if (canvas !== source) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  throw new Error("A PDF page is too large to store as an image. Try a lower-resolution PDF.");
}

function invalidPdfMessage(error: unknown): string {
  if (error && typeof error === "object" && "name" in error && error.name === "PasswordException") {
    return "This PDF is password-protected. Unlock it before importing.";
  }
  return "Could not read this PDF. Check that it is a valid, unprotected PDF.";
}

export async function processPdfFile(
  file: File,
  onPage: (page: RenderedPdfPage) => Promise<void>,
  onProgress: (progress: PdfImportProgress) => void,
): Promise<number> {
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    throw new Error("Choose a PDF file to import.");
  }
  if (file.size <= 0) throw new Error("This PDF is empty.");
  if (file.size > MAX_PDF_FILE_BYTES) {
    throw new Error("PDF files must be 50 MiB or smaller.");
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = getDocument({ data, enableXfa: false });
  let pdf;
  try {
    pdf = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy().catch(() => {});
    throw new Error(invalidPdfMessage(error));
  }

  if (pdf.numPages > MAX_PDF_PAGES) {
    await loadingTask.destroy().catch(() => {});
    throw new Error(`PDFs can have up to ${MAX_PDF_PAGES} pages for this import flow.`);
  }

  const totalPages = pdf.numPages;
  const safeName = file.name.replace(/\.pdf$/i, "").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 72) || "document";
  try {
    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
      onProgress({ pageNumber, totalPages, phase: "rendering" });
      const page = await pdf.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(3, MAX_PAGE_RENDER_DIMENSION / Math.max(baseViewport.width, baseViewport.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));

      let image: File;
      try {
        const context = canvas.getContext("2d");
        if (!context) throw new Error("This browser could not render a PDF page.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" }).promise;
        const blob = await encodePageImage(canvas);
        image = new File([blob], `${safeName}-page-${pageNumber}.jpg`, { type: "image/jpeg" });
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Unknown rendering error.";
        throw new Error(`Could not render PDF page ${pageNumber}: ${detail}`);
      } finally {
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }

      onProgress({ pageNumber, totalPages, phase: "uploading" });
      await onPage({
        file: image,
        pageNumber,
        totalPages,
        pageWidth: baseViewport.width,
        pageHeight: baseViewport.height,
      });
    }
  } finally {
    await loadingTask.destroy().catch(() => {});
  }

  return totalPages;
}
