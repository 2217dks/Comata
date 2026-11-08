// Test-only IPC driver. Not imported by the application or exposed as a route.
import { EventEmitter } from "node:events";
import type { Response } from "express";
import { pool } from "@workspace/db";
import { membership } from "../notebooks";
import { loadDocFromStore, persistUpdate } from "../notebooks";
import * as Y from "yjs";
import { startRealtime, subscribe, updatePresence, broadcast, notifyMetadata, isRealtimeReady, sendEvent } from "../realtime";
import { claimLimit, releaseLimit } from "../shared-limits";
import { expirePresence, listPeers } from "../shared-presence";
import app from "../../app";

// Fault injection is confined to this test driver, never the application.
let openListenerGate: () => void = () => {};
const listenerGate = process.env.COMATA_TEST_LISTENER_GATE
  ? new Promise<void>(resolve => { openListenerGate = resolve; }) : Promise.resolve();
let failNextListen = false;
let failedListenReleased = 0;
let breakListener: () => void = () => { throw new Error("Listener not acquired"); };
const wrapped = new WeakSet<object>();
pool.connect = new Proxy(pool.connect, {
  apply(target, receiver, args) {
    const result = Reflect.apply(target, receiver, args);
    if (args.length) return result; // Preserve pg's callback overload.
    return result.then((conn: any) => {
      if (wrapped.has(conn)) return conn;
      wrapped.add(conn);
      let failed = false;
      conn.query = new Proxy(conn.query, {
        apply(query, client, values) {
          if (values[0] !== "LISTEN comata_notebook_changes") return Reflect.apply(query, client, values);
          breakListener = () => conn.emit("error", new Error("Injected listener disconnect"));
          return listenerGate.then(() => {
            if (failNextListen) {
              failNextListen = false; failed = true;
              throw new Error("Injected LISTEN failure");
            }
            return Reflect.apply(query, client, values);
          });
        },
      });
      conn.release = new Proxy(conn.release, {
        apply(release, client, values) {
          if (failed) { failedListenReleased++; failed = false; }
          return Reflect.apply(release, client, values);
        },
      });
      return conn;
    });
  },
});

class Stream extends EventEmitter {
  writableEnded = false;
  destroyed = false;
  constructor(readonly clientId: string, readonly slow: boolean) { super(); }
  write(frame: string) {
    const [event, data] = frame.trim().split("\n");
    process.send?.({ event: event.slice(7), data: JSON.parse(data.slice(6)), clientId: this.clientId });
    return !this.slow;
  }
  end() {
    if (this.writableEnded) return;
    this.writableEnded = true;
    this.emit("close");
    process.send?.({ event: "closed", clientId: this.clientId });
  }
}
const streams = new Map<string, Stream>();
process.on("message", async (message: any) => {
  const { request, action, id, uid, clientId, scope, token } = message;
  try {
    let result: unknown;
    if (action === "subscribe") {
      await membership(id, uid);
      const stream = new Stream(clientId, !!message.slow);
      streams.set(clientId, stream);
      await subscribe(id, stream as unknown as Response, { clientId, userId: uid, name: "Fixture", color: "#123456" });
      const doc = await loadDocFromStore(id);
      try { sendEvent(stream as unknown as Response, "snapshot", { update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") }); }
      finally { doc.destroy(); }
    } else if (action === "patch") {
      await membership(id, uid);
      await updatePresence(id, uid, clientId, message.patch);
    } else if (action === "claim") result = await claimLimit(scope, uid, message.consume ?? true, token);
    else if (action === "release") await releaseLimit(scope, uid, token);
    else if (action === "peers") result = await listPeers(id);
    else if (action === "expire") await expirePresence();
    else if (action === "broadcast") broadcast(id, "probe", {});
    else if (action === "remove") await notifyMetadata(id, "removed");
    else if (action === "close") streams.get(clientId)?.end();
    else if (action === "listener-state") result = { ready: isRealtimeReady(), failedListenReleased };
    else if (action === "open-listener") openListenerGate();
    else if (action === "break-listener") { failNextListen = true; breakListener(); }
    else if (action === "save") {
      const doc = await loadDocFromStore(id);
      try {
        const vector = Y.encodeStateVector(doc);
        const element = new Y.Map<unknown>();
        for (const [key, value] of Object.entries({ id: clientId, kind: "text", x: 0, y: 0, w: 200, h: 60, rotation: 0, z: 1, pageId: null })) element.set(key, value);
        const payload = new Y.Map<unknown>(); payload.set("text", new Y.Text("Saved during a listener gap"));
        element.set("payload", payload); doc.getMap("elements").set(clientId, element);
        await persistUpdate(id, uid, Y.encodeStateAsUpdate(doc, vector), clientId);
      } finally { doc.destroy(); }
    }
    else throw new Error("Unknown worker command");
    process.send?.({ request, result });
  } catch (error: any) {
    process.send?.({ request, error: { message: error.message, status: error.status, retryAfter: error.retryAfter } });
  }
});
// Match production: HTTP can start before LISTEN finishes (including failures).
void startRealtime();
const server = app.listen(0, "127.0.0.1", () => {
  const address = server.address();
  process.send?.({ ready: true, port: typeof address === "object" ? address?.port : undefined });
});
