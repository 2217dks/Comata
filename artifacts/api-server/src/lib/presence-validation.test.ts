import assert from "node:assert/strict";
import test from "node:test";
import { SendPresenceBody } from "@workspace/api-zod";

test("presence accepts a per-element text or code selection", () => {
  const selection = {
    elementId: "code-1",
    anchor: 17,
    head: 23,
    kind: "code" as const,
  };
  assert.deepEqual(SendPresenceBody.parse({ clientId: "client-1", selection }).selection, selection);
  assert.equal(SendPresenceBody.parse({
    clientId: "client-1",
    selection: { elementId: "note-1", anchor: 0, head: 0, kind: "text" },
  }).selection?.kind, "text");
  assert.throws(() => SendPresenceBody.parse({
    clientId: "client-1",
    selection: { elementId: "note-1", anchor: -1, head: 0, kind: "text" },
  }));
});
