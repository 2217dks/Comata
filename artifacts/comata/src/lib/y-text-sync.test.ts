import assert from "node:assert/strict";
import test from "node:test";
import * as Y from "yjs";
import { anchorTextInput, applyAnchoredTextInput, applyTextDelta, diffText, resolveTextInput } from "./y-text-sync";

test("minimal text diff isolates an insertion, replacement, or deletion", () => {
  assert.deepEqual(diffText("alpha", "alXpha"), { from: 2, to: 2, insert: "X" });
  assert.deepEqual(diffText("alpha", "alXha"), { from: 2, to: 3, insert: "X" });
  assert.deepEqual(diffText("alpha", "alha"), { from: 2, to: 3, insert: "" });
  assert.deepEqual(diffText("a😀b", "a😃b"), { from: 1, to: 3, insert: "😃" });
});

test("remote text deltas preserve and shift textarea selection offsets", () => {
  const applied = applyTextDelta("hello world", [
    { retain: 5 },
    { insert: " brave" },
    { retain: 6 },
  ]);
  assert.equal(applied.value, "hello brave world");
  assert.equal(applied.selection(11), 17);
  assert.equal(applied.selection(2), 2);
});

test("concurrent insertions into the same Y.Text both survive merging", () => {
  const left = new Y.Doc();
  const right = new Y.Doc();
  const initial = new Y.Text("ab");
  left.getMap("elements").set("text", initial);
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left));

  left.getMap<Y.Text>("elements").get("text")!.insert(1, "L");
  right.getMap<Y.Text>("elements").get("text")!.insert(1, "R");
  const leftUpdate = Y.encodeStateAsUpdate(left);
  const rightUpdate = Y.encodeStateAsUpdate(right);
  Y.applyUpdate(left, rightUpdate);
  Y.applyUpdate(right, leftUpdate);

  const leftValue = left.getMap<Y.Text>("elements").get("text")!.toString();
  const rightValue = right.getMap<Y.Text>("elements").get("text")!.toString();
  assert.equal(leftValue, rightValue);
  assert.equal(leftValue.length, 4);
  assert.ok(leftValue.includes("L") && leftValue.includes("R"));
  left.destroy();
  right.destroy();
});

for (const field of ["text", "source"]) {
  test(`concurrent ${field} editor inserts converge and undo remains local`, () => {
    const left = new Y.Doc();
    const right = new Y.Doc();
    const makeText = (doc: Y.Doc) => {
      const payload = new Y.Map<unknown>();
      const text = new Y.Text("ab");
      payload.set(field, text);
      doc.getMap("elements").set("editor", payload);
      return text;
    };
    const leftText = makeText(left);
    Y.applyUpdate(right, Y.encodeStateAsUpdate(left));
    const rightText = right.getMap<Y.Map<Y.Text>>("elements").get("editor")!.get(field)!;
    const undo = new Y.UndoManager(leftText, { trackedOrigins: new Set(["local"]) });

    left.transact(() => leftText.insert(1, "L"), "local");
    right.transact(() => rightText.insert(1, "R"), "local");
    const leftUpdate = Y.encodeStateAsUpdate(left);
    const rightUpdate = Y.encodeStateAsUpdate(right);
    Y.applyUpdate(left, rightUpdate, "remote");
    Y.applyUpdate(right, leftUpdate, "remote");
    assert.equal(leftText.toString(), rightText.toString());
    assert.ok(leftText.toString().includes("L") && leftText.toString().includes("R"));

    undo.undo();
    Y.applyUpdate(right, Y.encodeStateAsUpdate(left), "remote");
    assert.equal(leftText.toString(), "aRb");
    assert.equal(rightText.toString(), "aRb");
    undo.destroy();
    left.destroy();
    right.destroy();
  });
}

test("local text undo removes only the local edit and keeps a remote insertion", () => {
  const doc = new Y.Doc();
  const elements = doc.getMap<Y.Map<unknown>>("elements");
  const payload = new Y.Map<unknown>();
  const text = new Y.Text();
  payload.set("text", text);
  const element = new Y.Map<unknown>();
  element.set("payload", payload);
  elements.set("note", element);
  const undo = new Y.UndoManager(elements, { trackedOrigins: new Set(["local"]) });

  doc.transact(() => text.insert(0, "local"), "local");
  doc.transact(() => text.insert(0, "remote "), "remote");
  undo.undo();
  assert.equal(text.toString(), "remote ");
  undo.destroy();
  doc.destroy();
});

test("a buffered composition resolves against remote insertions without overwriting them", () => {
  const doc = new Y.Doc();
  const text = doc.getText("source");
  text.insert(0, "base");
  const composition = anchorTextInput(text, "base", 4);
  // The native editor owns its composing value; only the remote operation has
  // reached Y.Text before the composed string is committed.
  text.insert(0, "remote:");
  assert.equal(text.toString(), "remote:base");
  const change = resolveTextInput(text, composition, "base日本");
  assert.deepEqual(change, { from: 11, insert: "日本", deletes: [] });
  applyAnchoredTextInput(text, composition, "base日本");
  assert.equal(text.toString(), "remote:base日本");
  doc.destroy();
});

test("a remote insertion at the composition caret survives the composed insertion", () => {
  const doc = new Y.Doc();
  const text = doc.getText("text");
  text.insert(0, "ab");
  const composition = anchorTextInput(text, "ab", 1);
  text.insert(1, "R");
  applyAnchoredTextInput(text, composition, "aLb");
  assert.equal(text.toString(), "aRLb");
  doc.destroy();
});

for (const field of ["text", "source"]) {
  test(`${field} selection replacement and composition preserve a peer insertion inside the replaced range`, () => {
    for (const replacement of ["X", "日本"]) {
      const local = new Y.Doc();
      const peer = new Y.Doc();
      const text = new Y.Text("abcd");
      const payload = new Y.Map<unknown>();
      payload.set(field, text);
      local.getMap("elements").set("note", payload);
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(local));
      const peerText = peer.getMap<Y.Map<Y.Text>>("elements").get("note")!.get(field)!;
      const pendingInput = anchorTextInput(text, "abcd", 3);
      const undo = new Y.UndoManager(text, { trackedOrigins: new Set(["local"]) });

      // While local replaces/composes over "bc", a genuinely independent peer
      // inserts between those original characters.
      peerText.insert(2, "R");
      Y.applyUpdate(local, Y.encodeStateAsUpdate(peer), "remote");
      assert.equal(text.toString(), "abRcd");
      let caret = 0;
      local.transact(() => { caret = applyAnchoredTextInput(text, pendingInput, `a${replacement}d`); }, "local");
      assert.equal(text.toString(), `a${replacement}Rd`);
      assert.equal(caret, 1 + replacement.length);
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(local), "remote");
      assert.equal(peerText.toString(), text.toString());

      undo.undo();
      assert.equal(text.toString(), "abRcd");
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(local), "remote");
      assert.equal(peerText.toString(), "abRcd");
      undo.destroy(); local.destroy(); peer.destroy();
    }
  });
}

test("identity-based deletion survives peer deletes and an edit extending before the initial caret", () => {
  const local = new Y.Doc();
  const peer = new Y.Doc();
  const text = local.getText("text");
  text.insert(0, "abcd");
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(local));
  const pending = anchorTextInput(text, "abcd", 3);
  peer.getText("text").delete(1, 1);
  peer.getText("text").insert(1, "R");
  Y.applyUpdate(local, Y.encodeStateAsUpdate(peer), "remote");
  applyAnchoredTextInput(text, pending, "ad");
  assert.equal(text.toString(), "aRd");
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(local));
  assert.equal(peer.getText("text").toString(), "aRd");
  local.destroy(); peer.destroy();
});

test("cancelled composition retains its anchored caret rather than jumping to the end", () => {
  const doc = new Y.Doc();
  const text = doc.getText("text");
  text.insert(0, "abcd");
  const pending = anchorTextInput(text, "abcd", 2);
  text.insert(0, "R");
  assert.equal(applyAnchoredTextInput(text, pending, "abcd"), 3);
  assert.equal(text.toString(), "Rabcd");
  doc.destroy();
});
