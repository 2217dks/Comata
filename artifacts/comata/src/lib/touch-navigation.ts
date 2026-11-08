import { screenToWorld, type Camera, type Pt } from "./geometry";

export function cameraForTouchGesture(
  startCamera: Camera,
  startDistance: number,
  currentDistance: number,
  startMidpoint: Pt,
  currentMidpoint: Pt,
): Camera {
  if (startDistance <= 0 || !Number.isFinite(currentDistance)) return startCamera;
  const anchor = screenToWorld(startCamera, startMidpoint.x, startMidpoint.y);
  const zoom = Math.min(8, Math.max(0.08, startCamera.zoom * currentDistance / startDistance));
  return {
    zoom,
    ox: currentMidpoint.x - anchor.x * zoom,
    oy: currentMidpoint.y - anchor.y * zoom,
  };
}
