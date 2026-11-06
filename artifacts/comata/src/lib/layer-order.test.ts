import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layerPatches, type LayerOperation } from './layer-order';
import type { ComataElement } from './notebook';

const el = (id: string, z: number, x = 0, more: Partial<ComataElement> = {}): ComataElement =>
  ({ id, z, x, y: 0, w: 100, h: 100, rotation: 0, pageId: null, kind: 'shape', payload: {}, ...more });
function order(els: ComataElement[], id: string, op: LayerOperation) {
  const patches = new Map(layerPatches(els, id, op).map(p => [p.id, p.z]));
  return els.map(e => ({ ...e, z: patches.get(e.id) ?? e.z })).sort((a, b) => a.z - b.z).map(e => e.id);
}
test('relative ordering skips non-overlaps and preserves all other relative orders', () => {
  const els = [el('under', 1), el('away', 2, 400), el('selected', 3), el('other-away', 4, 800), el('over', 5)];
  assert.deepEqual(order(els, 'selected', 'backward'), ['selected', 'under', 'away', 'other-away', 'over']);
  assert.deepEqual(order(els, 'selected', 'forward'), ['under', 'away', 'other-away', 'over', 'selected']);
  assert.deepEqual(order(els, 'selected', 'back'), ['selected', 'under', 'away', 'other-away', 'over']);
  assert.deepEqual(order(els, 'selected', 'front'), ['under', 'away', 'other-away', 'over', 'selected']);
});
test('no intersecting neighbour means no step; absolute front/back still move', () => {
  const els = [el('a', 1), el('b', 2, 400), el('c', 3, 800)];
  assert.deepEqual(layerPatches(els, 'b', 'forward'), []);
  assert.deepEqual(layerPatches(els, 'b', 'backward'), []);
  assert.deepEqual(order(els, 'b', 'front'), ['a', 'c', 'b']);
  assert.deepEqual(order(els, 'b', 'back'), ['b', 'a', 'c']);
});
test('nearest overlap only, tied stacks, normalized negative sizes and rotated bounds', () => {
  const els = [el('a', 0), el('b', 0), el('c', 0), el('d', 0)];
  assert.deepEqual(order(els, 'b', 'forward'), ['a', 'c', 'b', 'd']);
  assert.deepEqual(order(els, 'c', 'backward'), ['a', 'c', 'b', 'd']);
  assert.equal(layerPatches([el('a', 0), el('b', 1, 150, { w: -100 })], 'b', 'backward').length, 1);
  assert.equal(layerPatches([el('a', 0), el('b', 1, 120, { rotation: 45 })], 'b', 'backward').length, 1);
});
