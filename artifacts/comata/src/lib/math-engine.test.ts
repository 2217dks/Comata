import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileExpression } from './math-engine';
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
test('interactive elements never rotate, including legacy documents', () => {
  for (const kind of ['code', 'math', 'custom'] as const) {
    const el: ComataElement = { id:'test', kind, x:0, y:0, w:200, h:50, rotation:90, z:0, pageId:null, payload:{} };
    assert.equal(canRotate(el), false);
    assert.equal(hitTest(el, {x:190, y:25}, 1), true);
  }
  for (const kind of ['shape','text','sticky','ink','image'] as const) assert.equal(canRotate({ kind }), true);
});
