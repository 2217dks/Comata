import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileExpression, createEvaluationScope } from './math-engine';
import { plotSampleCount } from './math-sampling';
import { contour2D, implicitSurface } from './implicit-plot';
import { canRotate, hitTest } from './geometry';
import type { ComataElement } from './notebook';

test('explicit functions and function notation retain their previous meaning', () => {
  for (const expr of ['-x', 'y=-x', 'f(x)=-x', '0-x=y']) {
    const c = compileExpression(expr, '2d');
    if (c.kind === 'explicit') assert.equal(c.fn({ x: 2 }), -2);
    else assert.equal(c.fn({ x: 2, y: -2 }), 0);
    assert.deepEqual(c.params, []);
  }
  assert.equal(compileExpression('f(x,y)=-(x+y)', '3d').fn({ x: 2, y: 3 }), -5);
  assert.equal(compileExpression('pi + x', '2d').fn({ x: 0 }), Math.PI);
  const repeated = compileExpression('a * x + pi', '2d');
  assert.equal(repeated.fn({ a: 2, x: 1 }), 2 + Math.PI);
  assert.equal(repeated.fn({ a: 3, x: 2 }), 6 + Math.PI);
});
test('both sides of implicit equations are evaluated; coordinate symbols are not sliders', () => {
  for (const [expr, mode, scope] of [
    ['x+y=0', '2d', { x: 2, y: -2 }],
    ['x=3', '2d', { x: 3, y: 4 }],
    ['2=y+x', '2d', { x: 3, y: -1 }],
    ['y=x+y', '2d', { x: 0, y: 4 }],
    ['x+y+z=0', '3d', { x: 2, y: 3, z: -5 }],
    ['x^2+y^2+z^2=4', '3d', { x: 0, y: 0, z: 2 }],
  ] as const) {
    const c = compileExpression(expr, mode);
    assert.equal(c.kind, 'implicit', expr);
    assert.deepEqual(c.params, [], expr);
    assert.ok(Math.abs(c.fn(scope)) < 1e-9, expr);
  }
  assert.deepEqual(compileExpression('x+y=a', '2d').params, ['a']);
  assert.equal(compileExpression('-(x+y)', '3d').kind, 'explicit');
});
test('implicit 2D plots contain whole circles and vertical lines', () => {
  const circle = contour2D((x, y) => x*x + y*y - 4, { x:-3, y:-3, w:6, h:6 }, 64, 64);
  assert.ok(circle.length > 100);
  assert.ok(circle.some(([p]) => p[1] > 1.9));
  assert.ok(circle.some(([p]) => p[1] < -1.9));
  const line = contour2D(x => x - 1, { x:-3, y:-3, w:6, h:6 }, 32, 32);
  assert.ok(line.length > 20);
  assert.ok(line.every(segment => segment.every(p => Math.abs(p[0] - 1) < 1e-9)));
  const poles = contour2D(x => 1 / x, { x:-3.1, y:-3, w:6, h:6 }, 32, 32);
  assert.equal(poles.length, 0, 'do not draw asymptotes as solutions');
});
test('3D zero surfaces include planes and both hemispheres, not a single root sheet', () => {
  const plane = implicitSurface((x,y,z) => x+y+z, 4, 12);
  assert.ok(plane.length > 100);
  for (let i=0; i<plane.length; i+=3) assert.ok(Math.abs(plane[i]+plane[i+1]+plane[i+2]) < 1e-8);
  const sphere = implicitSurface((x,y,z) => x*x+y*y+z*z-4, 3, 18);
  assert.ok(sphere.length > 500);
  assert.ok(sphere.some((v,i) => i%3===2 && v>1.9));
  assert.ok(sphere.some((v,i) => i%3===2 && v< -1.9));
});
test('unsafe math ASTs and incomplete equations remain rejected', () => {
  for (const expr of ['x=', 'x=1=2', 'import("x")', 'x.constructor', '[1,2]', 'a=1; b=2', 'f(x)=import("x")']) {
    assert.throws(() => compileExpression(expr, '2d'), expr);
  }
});
test('compiled plots keep a reusable math scope intact and reuse coordinates without per-sample clones', () => {
  const compiled = compileExpression('sin(x) + pi + a', '2d');
  const input = { a: 2 };
  const sampleScope = createEvaluationScope({ ...input, x: 0 });
  const original = { ...sampleScope };
  assert.ok(Number.isFinite(compiled.fn(sampleScope)));
  assert.deepEqual(sampleScope, original, 'mathjs evaluation leaves its scope unchanged');
  const samples = plotSampleCount(1000, 2);
  for (let i = 0; i < samples; i++) {
    sampleScope.x = i / samples;
    assert.ok(Number.isFinite(compiled.fn(sampleScope)));
  }
  assert.deepEqual(input, { a: 2 });
  assert.deepEqual(sampleScope, { ...original, x: (samples - 1) / samples });

  const renders = 20;
  const measure = (reuseScope: boolean) => {
    const start = performance.now();
    const shared = createEvaluationScope(input);
    for (let render = 0; render < renders; render++) {
      for (let i = 0; i < samples; i++) {
        const x = i / samples;
        if (reuseScope) {
          shared.x = x;
          compiled.fn(shared);
        } else {
          compiled.fn({ ...input, x, pi: Math.PI, PI: Math.PI, e: Math.E, E: Math.E, tau: Math.PI * 2, phi: 1.6180339887 });
        }
      }
    }
    return performance.now() - start;
  };
  measure(false); measure(true);
  const copiedScopeMs = measure(false);
  const reusedScopeMs = measure(true);
  console.log(JSON.stringify({
    benchmark: 'math plot scope',
    samplesPerRender: samples,
    renders,
    copiedScopeMs: +copiedScopeMs.toFixed(2),
    reusedScopeMs: +reusedScopeMs.toFixed(2),
    speedup: +(copiedScopeMs / reusedScopeMs).toFixed(2),
  }));
});
test('interactive elements never rotate, including legacy documents', () => {
  for (const kind of ['code', 'math', 'custom'] as const) {
    const el: ComataElement = { id:'test', kind, x:0, y:0, w:200, h:50, rotation:90, z:0, pageId:null, payload:{} };
    assert.equal(canRotate(el), false);
    assert.equal(hitTest(el, {x:190, y:25}, 1), true);
  }
  for (const kind of ['shape','text','sticky','ink','image'] as const) assert.equal(canRotate({ kind }), true);
});
