import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";

// Explicit opt-in: this creates/deletes only its own uniquely named DEV fixture.
test("locked update log merges, compacts, reloads and falls back after compaction", { skip: !process.env.COMATA_DB_TEST }, async () => {
  const { pool } = await import("@workspace/db");
  const { membership, persistUpdate, loadDocFromStore } = await import("./notebooks");
  const { updateForNotice, invalidateStoredDoc } = await import("./notebook-store");
  const id = `test-${randomUUID()}`, uid = `test-${randomUUID()}`;
  const doc = new Y.Doc();
  try {
    await pool.query("INSERT INTO comata_notebooks (id,owner_id,title,kind,share_token) VALUES ($1,$2,'Test fixture','canvas',$3)", [id, uid, randomUUID()]);
    await pool.query("INSERT INTO comata_notebook_members (notebook_id,user_id,role) VALUES ($1,$2,'OWNER')", [id, uid]);
    assert.equal("snapshot" in (await membership(id, uid)).notebook, false);
    for (let i = 0; i < 52; i++) {
      const sv = Y.encodeStateVector(doc);
      if (i === 0) {
        const e = new Y.Map<unknown>();
        for (const [key, value] of Object.entries({ id: "a", kind: "text", x: 0, y: 0, w: 200, h: 60, rotation: 0, z: 1, pageId: null })) e.set(key, value);
        const p = new Y.Map<unknown>(); p.set("text", new Y.Text("")); e.set("payload", p); doc.getMap("elements").set("a", e);
      }
      const p = doc.getMap<Y.Map<Y.Map<Y.Text>>>("elements").get("a")!.get("payload")!;
      p.get("text")!.insert(i, "x");
      await persistUpdate(id, uid, Y.encodeStateAsUpdate(doc, sv), "test-client");
    }
    const state = await pool.query("SELECT snapshot_seq,update_seq FROM comata_notebooks WHERE id=$1", [id]);
    assert.equal(state.rows[0].update_seq, 52);
    assert.ok(state.rows[0].snapshot_seq >= 50);
    const pending = await pool.query("SELECT seq FROM comata_notebook_updates WHERE notebook_id=$1 ORDER BY seq", [id]);
    assert.equal(pending.rows.length, 52 - state.rows[0].snapshot_seq);
    invalidateStoredDoc(id);
    const loaded = await loadDocFromStore(id);
    assert.deepEqual(loaded.getMap("elements").toJSON(), doc.getMap("elements").toJSON());
    loaded.destroy();
    const fallback = await updateForNotice(id, 1); // Already compacted.
    const recovered = new Y.Doc(); Y.applyUpdate(recovered, Buffer.from(fallback, "base64"));
    assert.deepEqual(recovered.getMap("elements").toJSON(), doc.getMap("elements").toJSON());
    recovered.destroy();
    await assert.rejects(persistUpdate(id, "nonmember", new Uint8Array([0, 0]), "test"), /access/);
  } finally {
    invalidateStoredDoc(id); doc.destroy();
    await pool.query("DELETE FROM comata_notebooks WHERE id=$1", [id]);
    await pool.end();
  }
});
