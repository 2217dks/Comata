import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { elementMap, projectElements, syncMathExpressions, type ComataElement } from "./notebook";

test("editing an existing equation syncs every character, including invalid drafts", () => {
  const local = new Y.Doc();
  const peer = new Y.Doc();
  const element: ComataElement = {
    id: "math-1",
    kind: "math",
    x: 0, y: 0, w: 400, h: 250, rotation: 0, z: 1, pageId: null,
    payload: { expressions: [{ id: "expr-1", expression: "y = x", color: "#ec5a3b", visible: true }] },
  };
  local.getMap<Y.Map<any>>("elements").set(element.id, elementMap(element));
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(local));
  const payload = local.getMap<Y.Map<any>>("elements").get(element.id)!.get("payload") as Y.Map<any>;
  let updates = 0;
  local.on("update", () => updates++);

  local.transact(() => syncMathExpressions(payload, [
    { ...element.payload.expressions[0], expression: "y = sin(" },
  ]), "local");
  assert.equal(updates, 1);
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(local), "remote");
  assert.equal(projectElements(peer)[0].payload.expressions[0].expression, "y = sin(");

  // Reapplying the same shared value is a no-op rather than a sync loop.
  local.transact(() => syncMathExpressions(payload, [
    { ...element.payload.expressions[0], expression: "y = sin(" },
  ]), "local");
  assert.equal(updates, 1);
  local.destroy();
  peer.destroy();
});

test("new, removed, and changed equations retain stable collaborative identities", () => {
  const doc = new Y.Doc();
  const element: ComataElement = {
    id: "math-2",
    kind: "math",
    x: 0, y: 0, w: 400, h: 250, rotation: 0, z: 1, pageId: null,
    payload: { expressions: [{ id: "expr-a", expression: "x", color: "#111111", visible: true }] },
  };
  doc.getMap<Y.Map<any>>("elements").set(element.id, elementMap(element));
  const payload = doc.getMap<Y.Map<any>>("elements").get(element.id)!.get("payload") as Y.Map<any>;
  const originalText = (payload.get("expressions") as Y.Array<Y.Map<any>>).get(0).get("expression");

  doc.transact(() => syncMathExpressions(payload, [
    { id: "expr-a", expression: "x + 1", color: "#111111", visible: true },
    { id: "expr-b", expression: "x^2", color: "#222222", visible: true },
  ]), "local");
  const expressions = (payload.get("expressions") as Y.Array<Y.Map<any>>).toArray();
  assert.equal(expressions.length, 2);
  assert.equal(expressions[0].get("expression"), originalText);
  assert.deepEqual(projectElements(doc)[0].payload.expressions.map((expression: any) => expression.id), ["expr-a", "expr-b"]);

  doc.transact(() => syncMathExpressions(payload, [
    { id: "expr-b", expression: "x^2", color: "#222222", visible: true },
  ]), "local");
  assert.deepEqual(projectElements(doc)[0].payload.expressions.map((expression: any) => expression.id), ["expr-b"]);
  doc.destroy();
});
