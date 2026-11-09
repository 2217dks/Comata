import assert from "node:assert/strict";
import test from "node:test";
import { PAGE_H, PAGE_W } from "./geometry";
import { canvasPdfPageBox, fitPdfPageToSlide, PDF_CANVAS_PAGE_GAP, presentationPdfPageBox } from "./pdf-layout";

test("A4 portrait fits the full slide height and is centered with side gaps", () => {
  const page = presentationPdfPageBox(595, 842);
  assert.equal(page.h, PAGE_H);
  assert.ok(page.w < PAGE_W);
  assert.equal(page.x, (PAGE_W - page.w) / 2);
  assert.equal(page.y, 0);
});

test("16:9 pages cover the full slide area", () => {
  assert.deepEqual(presentationPdfPageBox(1600, 900), { x: 0, y: 0, w: PAGE_W, h: PAGE_H });
});

test("canvas printouts preserve page sizing and stack in reading order", () => {
  const first = canvasPdfPageBox(0, { x: 100, y: 200 }, 595, 842);
  const second = canvasPdfPageBox(1, { x: 100, y: 200 }, 1600, 900);
  assert.equal(first.y, 200);
  assert.equal(second.y, 200 + PAGE_H + PDF_CANVAS_PAGE_GAP);
  assert.equal(first.x, 100 + (PAGE_W - first.w) / 2);
  assert.deepEqual({ w: second.w, h: second.h }, { w: PAGE_W, h: PAGE_H });
});

test("invalid page dimensions and indices fail explicitly", () => {
  assert.throws(() => fitPdfPageToSlide(0, 842), /dimensions/);
  assert.throws(() => canvasPdfPageBox(-1, { x: 0, y: 0 }, 595, 842), /index/);
});
