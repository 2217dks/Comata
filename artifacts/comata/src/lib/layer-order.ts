import type { ComataElement } from './notebook';
import { aabbOf, boxesTouch } from './geometry';

export type LayerOperation = 'forward' | 'backward' | 'front' | 'back';

/** Move across the nearest overlapping neighbour, preserving every other order. */
export function layerPatches(elements: ComataElement[], id: string, op: LayerOperation): { id: string; z: number }[] {
  const ordered = [...elements].sort((a, b) => a.z - b.z);
  const from = ordered.findIndex(e => e.id === id);
  if (from < 0) return [];
  const selected = ordered[from];
  let to = op === 'front' ? ordered.length - 1 : 0;
  if (op === 'forward' || op === 'backward') {
    const step = op === 'forward' ? 1 : -1;
    const box = aabbOf(selected);
    to = from;
    for (let i = from + step; i >= 0 && i < ordered.length; i += step) {
      if (boxesTouch(box, aabbOf(ordered[i]))) { to = i; break; }
    }
  }
  if (to === from) return [];
  ordered.splice(from, 1);
  ordered.splice(to, 0, selected);
  // Use a gap when possible: normally only the selected element changes.
  const lower = ordered[to - 1]?.z;
  const upper = ordered[to + 1]?.z;
  const z = lower === undefined ? upper! - 1 : upper === undefined ? lower + 1 : lower + (upper - lower) / 2;
  if (Number.isFinite(z) && (lower === undefined || z > lower) && (upper === undefined || z < upper)) {
    return [{ id, z }];
  }
  // Imported/merged stacks can contain ties, or exhaust floating-point gaps.
  // Deterministically normalize without changing the order of other elements.
  return ordered.flatMap((el, index) => el.z === index ? [] : [{ id: el.id, z: index }]);
}
