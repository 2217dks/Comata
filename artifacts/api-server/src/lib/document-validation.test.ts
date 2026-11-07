import test from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { applyValidatedUpdate, validateDoc, ValidationError } from "./document-validation";

function fixture(count = 1000) {
  const doc = new Y.Doc();
  doc.transact(() => {
    for (let i = 0; i < count; i++) {
      const e = new Y.Map<unknown>();
      for (const [key, value] of Object.entries({ id: `${i}`, kind: "text", x: 0, y: 0, w: 200, h: 60, rotation: 0, z: i, pageId: null })) e.set(key, value);
      const p = new Y.Map<unknown>(); p.set("text", new Y.Text("original")); e.set("payload", p);
      doc.getMap("elements").set(`${i}`, e);
    }
  });
  return doc;
}
test("one nested text change validates exactly one of 1,000 elements", () => {
  const server = fixture();
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(server));
  const before = Y.encodeStateVector(client);
  const e = client.getMap<Y.Map<unknown>>("elements").get("17")!;
  (e.get("payload") as Y.Map<Y.Text>).get("text")!.insert(0, "hello ");
  const touched: string[] = [];
  applyValidatedUpdate(server, Y.encodeStateAsUpdate(client, before), "canvas", id => touched.push(id));
  assert.deepEqual(touched, ["17"]);
  assert.equal((server.getMap<Y.Map<unknown>>("elements").get("17")!.get("payload") as Y.Map<Y.Text>).get("text")!.toString(), "hello original");
  server.destroy(); client.destroy();
});
test("incremental validation rejects malformed root entries, id edits, and page removal", () => {
  const doc = fixture(1);
  assert.throws(() => {
    const before = Y.encodeStateVector(doc);
    const other = new Y.Doc(); Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    other.getMap<Y.Map<unknown>>("elements").get("0")!.set("id", "different");
    try { applyValidatedUpdate(doc, Y.encodeStateAsUpdate(other, before), "canvas"); }
    finally { other.destroy(); }
  }, ValidationError);
  doc.destroy();
  const invalid = new Y.Doc(); invalid.getMap("elements").set("bad", {});
  assert.throws(() => validateDoc(invalid, "canvas"), ValidationError);
  invalid.destroy();
  const presentation = fixture(1);
  presentation.getArray("pages").push([{ id: "p", background: "#ffffff" }]);
  presentation.getMap<Y.Map<unknown>>("elements").get("0")!.set("pageId", "p");
  validateDoc(presentation, "presentation");
  const peer = new Y.Doc(); Y.applyUpdate(peer, Y.encodeStateAsUpdate(presentation));
  const sv = Y.encodeStateVector(peer);
  peer.getArray("pages").delete(0, 1); peer.getArray("pages").push([{ id: "q", background: "#ffffff" }]);
  assert.throws(() => applyValidatedUpdate(presentation, Y.encodeStateAsUpdate(peer, sv), "presentation"), /unknown page/);
  peer.destroy(); presentation.destroy();
});
