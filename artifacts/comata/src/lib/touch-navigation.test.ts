import assert from "node:assert/strict";
import test from "node:test";
import { cameraForTouchGesture } from "./touch-navigation";

test("pinch zoom keeps the canvas anchored under the two-finger midpoint", () => {
  const camera = cameraForTouchGesture(
    { ox: 100, oy: 80, zoom: 2 },
    50,
    100,
    { x: 100, y: 100 },
    { x: 100, y: 100 },
  );
  assert.deepEqual(camera, { ox: 100, oy: 60, zoom: 4 });
});

test("two-finger movement pans while preserving zoom", () => {
  const camera = cameraForTouchGesture(
    { ox: 100, oy: 80, zoom: 2 },
    50,
    50,
    { x: 100, y: 100 },
    { x: 140, y: 130 },
  );
  assert.deepEqual(camera, { ox: 140, oy: 110, zoom: 2 });
});

test("pinch zoom preserves existing canvas limits", () => {
  const start = { x: 100, y: 100 };
  assert.equal(cameraForTouchGesture({ ox: 0, oy: 0, zoom: 7 }, 50, 100, start, start).zoom, 8);
  assert.equal(cameraForTouchGesture({ ox: 0, oy: 0, zoom: 0.1 }, 100, 10, start, start).zoom, 0.08);
});
