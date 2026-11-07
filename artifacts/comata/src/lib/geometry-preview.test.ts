import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { commitGeometry, type GeometryPatch } from "./geometry-preview";
test("100 geometry previews make no CRDT writes; release is one undoable transaction", () => {
  const doc = new Y.Doc();
  const element = new Y.Map<number>();
  element.set("x", 0); element.set("y", 0); doc.getMap("elements").set("a", element);
  const local = "local";
  const undo = new Y.UndoManager(doc.getMap("elements"), { trackedOrigins: new Set([local]) });
  let updates = 0;
  doc.on("update", () => updates++);
  let preview = new Map<string, GeometryPatch>();
  for (let i = 1; i <= 100; i++) preview = new Map([["a", { x: i, y: i }]]);
  assert.equal(updates, 0);
  commitGeometry(preview, fn => doc.transact(fn, local), (_id, patch) => {
    for (const [field, value] of Object.entries(patch)) element.set(field, value);
  });
  assert.equal(updates, 1);
  assert.equal(undo.undoStack.length, 1);
  undo.undo();
  assert.equal(element.get("x"), 0);
  doc.destroy();
});
