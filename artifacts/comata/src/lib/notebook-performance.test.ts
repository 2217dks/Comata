import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { elementMap, projectElements, type ComataElement } from './notebook';

test('cached projection preserves unchanged identities through nested edits, undo and deletion', () => {
  const doc = new Y.Doc();
  const elements = doc.getMap<Y.Map<any>>('elements');
  const cache = new WeakMap<Y.Map<any>, ComataElement>();
  const a: ComataElement = { id: 'a', kind: 'text', x: 0, y: 0, w: 100, h: 50, rotation: 0, z: 1, pageId: null, payload: { text: 'hello' } };
  elements.set('a', elementMap(a));
  elements.set('b', elementMap({ ...a, id: 'b', z: 2 }));
  doc.on('update', (_bytes, _origin, _doc, tx) => {
    tx.changedParentTypes.forEach((_events, type) => cache.delete(type as Y.Map<any>));
  });
  const undo = new Y.UndoManager(elements);
  const first = projectElements(doc, cache);
  (elements.get('a')!.get('payload').get('text') as Y.Text).insert(5, ' world');
  const next = projectElements(doc, cache);
  assert.notEqual(next[0], first[0]);
  assert.equal(next[0].payload.text, 'hello world');
  assert.equal(next[1], first[1]);
  undo.undo();
  assert.equal(projectElements(doc, cache)[0].payload.text, 'hello');
  elements.delete('a');
  assert.deepEqual(projectElements(doc, cache).map(e => e.id), ['b']);
  undo.destroy(); doc.destroy();
});

test('projection benchmark: full serialization versus cached unchanged elements', () => {
  const doc = new Y.Doc();
  const elements = doc.getMap<Y.Map<any>>('elements');
  doc.transact(() => {
    for (let i = 0; i < 1000; i++) elements.set(String(i), elementMap({
      id: String(i), kind: 'custom', x: i, y: i, w: 300, h: 250, rotation: 0, z: i, pageId: null,
      payload: { prompt: 'benchmark', spec: { html: '<div>' + 'content '.repeat(250) + '</div>' }, status: 'ready' },
    }));
  });
  const cache = new WeakMap<Y.Map<any>, ComataElement>();
  projectElements(doc, cache);
  const measure = (cached: boolean) => {
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      // Simulate a drag: one changed element, 999 unchanged neighbours.
      const changed = elements.get('0')!;
      changed.set('x', i);
      cache.delete(changed);
      projectElements(doc, cached ? cache : undefined);
    }
    return performance.now() - start;
  };
  // Warm both paths before measuring; no timing assertions on shared CI hardware.
  measure(false); measure(true);
  const fullMs = measure(false), cachedMs = measure(true);
  console.log(JSON.stringify({ elements: 1000, projections: 100, fullMs: +fullMs.toFixed(2), cachedMs: +cachedMs.toFixed(2), speedup: +(fullMs / cachedMs).toFixed(2) }));
  doc.destroy();
});
