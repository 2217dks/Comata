import type { ComataElement } from '@/lib/notebook';

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Camera = { ox: number; oy: number; zoom: number };

export const PAGE_W = 1920;
export const PAGE_H = 1080;
export function canRotate(el: Pick<ComataElement, 'kind'>) {
  return !['code', 'math', 'custom'].includes(el.kind);
}

export function isLine(el: ComataElement) {
  return el.kind === 'shape' && (el.payload?.shape === 'line' || el.payload?.shape === 'arrow');
}

/** Normalized (positive size) bounding box, ignoring rotation. */
export function bboxOf(el: Pick<ComataElement, 'x' | 'y' | 'w' | 'h'>): Box {
  return {
    x: Math.min(el.x, el.x + el.w),
    y: Math.min(el.y, el.y + el.h),
    w: Math.abs(el.w),
    h: Math.abs(el.h),
  };
}

export function rotatePt(p: Pt, c: Pt, deg: number): Pt {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

/** Axis-aligned bounds of a possibly rotated element. */
export function aabbOf(el: ComataElement): Box {
  const b = bboxOf(el);
  if (!canRotate(el) || !el.rotation || isLine(el)) return b;
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const pts = [
    { x: b.x, y: b.y },
    { x: b.x + b.w, y: b.y },
    { x: b.x, y: b.y + b.h },
    { x: b.x + b.w, y: b.y + b.h },
  ].map((p) => rotatePt(p, c, el.rotation));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const b of boxes) {
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export function boxesTouch(a: Box, b: Box) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

export function pointInBox(p: Pt, b: Box, slack = 0) {
  return p.x >= b.x - slack && p.x <= b.x + b.w + slack && p.y >= b.y - slack && p.y <= b.y + b.h + slack;
}

export function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  let t = len ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = a.x + t * dx;
  const qy = a.y + t * dy;
  return Math.hypot(p.x - qx, p.y - qy);
}

/** Shape-aware hit test. Ink is click-immune and never answers. */
export function hitTest(el: ComataElement, p: Pt, zoom: number): boolean {
  if (el.kind === 'ink') return false;
  if (isLine(el)) {
    const sw = Number(el.payload?.strokeWidth ?? 3);
    return segDist(p, { x: el.x, y: el.y }, { x: el.x + el.w, y: el.y + el.h }) <= sw / 2 + 7 / zoom;
  }
  const b = bboxOf(el);
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const local = canRotate(el) && el.rotation ? rotatePt(p, c, -el.rotation) : p;
  return pointInBox(local, b);
}

export function pointInPolygon(p: Pt, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function lassoHits(el: ComataElement, poly: Pt[]) {
  const b = aabbOf(el);
  const pts = [
    { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h },
    { x: b.x + b.w, y: b.y + b.h }, { x: b.x + b.w / 2, y: b.y + b.h / 2 },
  ];
  return pts.some((q) => pointInPolygon(q, poly));
}

export function hexLuminance(color: string): number {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color === 'dark' ? 0.05 : 0.9;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export const SURFACE_LIGHT = '#f6f1e6';
export const SURFACE_DARK = '#18202e';
export const INK_ON_LIGHT = '#1d2638';
export const INK_ON_DARK = '#eef0e6';

export function surfaceColor(bg: string) {
  if (bg === 'light') return SURFACE_LIGHT;
  if (bg === 'dark') return SURFACE_DARK;
  return bg;
}

export function defaultInkFor(surface: string) {
  return hexLuminance(surfaceColor(surface)) > 0.35 ? INK_ON_LIGHT : INK_ON_DARK;
}

export function isDarkSurface(surface: string) {
  return hexLuminance(surfaceColor(surface)) <= 0.35;
}

export function screenToWorld(cam: Camera, sx: number, sy: number): Pt {
  return { x: (sx - cam.ox) / cam.zoom, y: (sy - cam.oy) / cam.zoom };
}

export function worldToScreen(cam: Camera, p: Pt): Pt {
  return { x: p.x * cam.zoom + cam.ox, y: p.y * cam.zoom + cam.oy };
}

/** SVG path for a flat [x,y,x,y...] point list. */
export function inkPath(points: number[]): string {
  if (points.length < 2) return '';
  if (points.length <= 4) {
    return `M ${points[0]} ${points[1]} L ${points[points.length - 2] + 0.01} ${points[points.length - 1]}`;
  }
  let d = `M ${points[0]} ${points[1]}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const mx = (points[i] + points[i + 2]) / 2;
    const my = (points[i + 1] + points[i + 3]) / 2;
    d += ` Q ${points[i]} ${points[i + 1]} ${mx} ${my}`;
  }
  d += ` L ${points[points.length - 2]} ${points[points.length - 1]}`;
  return d;
}

export function pointsBounds(points: number[]) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    x1 = Math.min(x1, points[i]); x2 = Math.max(x2, points[i]);
    y1 = Math.min(y1, points[i + 1]); y2 = Math.max(y2, points[i + 1]);
  }
  if (!isFinite(x1)) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: x1, y: y1, w: Math.max(x2 - x1, 0.01), h: Math.max(y2 - y1, 0.01) };
}
