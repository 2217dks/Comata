import assert from "node:assert/strict";
import test from "node:test";
import {
  boundedDevicePixelRatio, contourGridSize, explicitSurfaceResolution,
  implicitSurfaceResolution, MAX_2D_SAMPLES, MAX_CONTOUR_CELLS, plotSampleCount,
} from "./math-sampling";

test("2D samples track device pixels up to the fixed safety cap", () => {
  assert.equal(boundedDevicePixelRatio(3), 2);
  assert.equal(plotSampleCount(1000, 2), 2000);
  assert.equal(plotSampleCount(5000, 2), MAX_2D_SAMPLES);
  assert.equal(plotSampleCount(0, 1), 2);
});

test("implicit 2D contour sampling is DPR-aware and caps total grid cells", () => {
  const normal = contourGridSize(1000, 500, 2);
  assert.ok(normal.columns > contourGridSize(1000, 500, 1).columns);
  assert.ok(normal.columns * normal.rows <= MAX_CONTOUR_CELLS);
  const oversized = contourGridSize(20_000, 20_000, 2);
  assert.ok(oversized.columns * oversized.rows <= MAX_CONTOUR_CELLS);
});

test("3D geometry uses lower marching/detail resolution while adjusting", () => {
  assert.equal(implicitSurfaceResolution(true), 12);
  assert.equal(implicitSurfaceResolution(false), 26);
  assert.equal(explicitSurfaceResolution(true), 32);
  assert.equal(explicitSurfaceResolution(false), 64);
});
