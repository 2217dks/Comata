import assert from "node:assert/strict";
import test from "node:test";
import { instanceId, isLocalNotice, noticeForMetadata, noticeForUpdate } from "./realtime-protocol";

test("document updates remain update notices and are not converted into metadata invalidations", () => {
  const notice = noticeForUpdate("notebook", 4, "client");
  assert.equal(notice.event, "update");
  assert.equal(isLocalNotice(notice), true);
  assert.equal(isLocalNotice({ ...notice, origin: "another-instance" }), false);
});

test("same-instance metadata notices deduplicate after the local broadcast", () => {
  const metadata = noticeForMetadata("notebook");
  const removed = noticeForMetadata("notebook", "removed");
  assert.deepEqual(metadata, { id: "notebook", event: "metadata", origin: instanceId });
  assert.equal(isLocalNotice(metadata), true);
  assert.equal(isLocalNotice(removed), true);
  assert.equal(isLocalNotice({ ...metadata, origin: "another-instance" }), false);
});
