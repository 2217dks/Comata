import test from "node:test";
import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";

test("two API workers share presence, quotas, fenced leases, expiry and stream bounds", {
  skip: !process.env.COMATA_DB_TEST, timeout: 90_000,
}, async () => {
  const { pool } = await import("@workspace/db");
  const directory = mkdtempSync(join(tmpdir(), "comata-collaboration-"));
  const workerFile = join(directory, "worker.mjs");
  const built = spawnSync("pnpm", ["--filter", "@workspace/api-server", "exec", "esbuild",
    "src/lib/testing/collaboration-worker.ts", "--bundle", "--platform=node", "--format=esm",
    "--banner:js=import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);",
    `--outfile=${workerFile}`], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const createWorker = async (gate = false) => {
    const child = fork(workerFile, [], { env: { ...process.env, NODE_ENV: "production", LOG_LEVEL: "silent", ...(gate ? { COMATA_TEST_LISTENER_GATE: "1" } : {}) }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
    const events: any[] = [];
    const pending = new Map<string, (value: any) => void>();
    let ready!: (port: number) => void;
    const started = new Promise<number>(resolve => { ready = resolve; });
    child.on("message", (message: any) => {
      if (message.ready) ready(message.port);
      else if (message.request) { pending.get(message.request)?.(message); pending.delete(message.request); }
      else events.push(message);
    });
    child.on("exit", () => {
      for (const resolve of pending.values()) resolve({ error: { message: "Worker exited" } });
      pending.clear();
    });
    let port: number;
    try {
      port = await Promise.race([started, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Worker startup timed out")), 15_000).unref())]);
    } catch (error) { child.kill("SIGKILL"); throw error; }
    return {
      child, events, port,
      call: (action: string, args: Record<string, unknown> = {}): Promise<any> => new Promise(resolve => {
        const request = randomUUID(); pending.set(request, resolve); child.send({ request, action, ...args });
      }),
    };
  };
  const workers: Awaited<ReturnType<typeof createWorker>>[] = [];
  const id = `test-${randomUUID()}`, uid = `test-${randomUUID()}`, other = `test-${randomUUID()}`;
  const waitFor = async (predicate: () => boolean, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error("Expected cross-instance event did not arrive");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  try {
    await pool.query("INSERT INTO comata_notebooks(id,owner_id,title,kind,share_token) VALUES($1,$2,'Disposable collaboration fixture','canvas',$3)", [id, uid, randomUUID()]);
    await pool.query("INSERT INTO comata_notebook_members(notebook_id,user_id,role) VALUES($1,$2,'OWNER'),($1,$3,'EDITOR')", [id, uid, other]);
    workers.push(await createWorker());
    workers.push(await createWorker(true));
    const [a, b] = workers;
    for (const worker of workers) {
      const url = `http://127.0.0.1:${worker.port}/api`;
      assert.equal((await fetch(`${url}/notebooks`)).status, 401);
      assert.equal((await fetch(`${url}/runs`, { method: "POST", headers: { Origin: "https://cross-origin.invalid", "Content-Type": "application/json" }, body: "{}" })).status, 403);
    }
    const ok = async (worker: typeof a, action: string, args: Record<string, unknown> = {}) => {
      const result = await worker.call(action, args); assert.equal(result.error, undefined, JSON.stringify(result)); return result.result;
    };
    const waitReady = async (worker: typeof a) => {
      const deadline = Date.now() + 10_000;
      while (!(await ok(worker, "listener-state")).ready) {
        assert.ok(Date.now() < deadline, "Listener did not recover");
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    const snapshotHas = (worker: typeof a, client: string, element: string) => {
      const event = worker.events.find(e => e.event === "snapshot" && e.clientId === client);
      assert.ok(event, "Recovered stream must get a fresh snapshot");
      const doc = new Y.Doc();
      try { Y.applyUpdate(doc, Buffer.from(event.data.update, "base64")); assert.ok(doc.getMap("elements").has(element)); }
      finally { doc.destroy(); }
    };
    await waitReady(a);
    // A second API is already serving HTTP but deliberately held before LISTEN.
    assert.equal((await ok(b, "listener-state")).ready, false);
    assert.equal((await b.call("subscribe", { id, uid, clientId: "startup-gap" })).error.status, 503);
    await ok(a, "save", { id, uid, clientId: "during-startup" });
    await ok(b, "open-listener");
    await waitReady(b);
    await ok(b, "subscribe", { id, uid, clientId: "after-startup" });
    snapshotHas(b, "after-startup", "during-startup");

    // Disconnect with an acquired connection, then fail the first retry's LISTEN.
    await ok(b, "break-listener");
    await waitFor(() => b.events.some(e => e.event === "reconnect" && e.clientId === "after-startup"));
    assert.equal((await b.call("subscribe", { id, uid, clientId: "recovery-gap" })).error.status, 503);
    await ok(a, "save", { id, uid, clientId: "during-failure" });
    const releaseDeadline = Date.now() + 10_000;
    while (!(await ok(b, "listener-state")).failedListenReleased) {
      assert.ok(Date.now() < releaseDeadline, "Failed LISTEN connection was not released");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal((await b.call("subscribe", { id, uid, clientId: "failed-listen-gap" })).error.status, 503);
    await waitReady(b);
    await ok(b, "subscribe", { id, uid, clientId: "after-recovery" });
    snapshotHas(b, "after-recovery", "during-failure");
    await ok(a, "save", { id, uid, clientId: "after-listen" });
    await waitFor(() => b.events.some(e => e.event === "update" && e.clientId === "after-recovery"));
    await ok(b, "close", { clientId: "after-recovery" });

    await ok(a, "subscribe", { id, uid, clientId: "a" });
    await ok(b, "subscribe", { id, uid: other, clientId: "b" });
    await waitFor(() => a.events.some(e => e.event === "peer" && e.data.peer?.clientId === "b"));
    assert.ok(b.events.some(e => e.event === "presence" && e.data.some((p: any) => p.clientId === "a")));
    await new Promise(resolve => setTimeout(resolve, 50));
    // The presence POST may land on a server other than the SSE owner.
    await ok(b, "patch", { id, uid, clientId: "a", patch: { x: 42, y: 99, pageId: "p", selection: { elementId: "text", anchor: 1, head: 3, kind: "text" } } });
    await waitFor(() => b.events.some(e => e.event === "peer" && e.data.peer?.x === 42 && e.data.peer?.selection?.head === 3));
    assert.ok(b.events.filter(e => e.event === "peer").every(e => !Array.isArray(e.data)));

    // One winner even when requests reach both processes concurrently.
    const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => workers[i % 2].call("claim", { scope: "run", uid, consume: false })));
    assert.equal(claims.filter(r => !r.error).length, 1);
    assert.ok(claims.filter(r => r.error).every(r => r.error.status === 409));
    const oldToken = claims.find(r => !r.error).result;
    await ok(a, "release", { scope: "run", uid, token: oldToken });
    const { rows: [offline] } = await pool.query("SELECT attempts FROM comata_limits WHERE scope='run' AND user_id=$1", [uid]);
    assert.deepEqual(offline.attempts, []); // Offline discovery consumes nothing.

    const expired = await ok(a, "claim", { scope: "run", uid, consume: false });
    await pool.query("UPDATE comata_limits SET lease_until=clock_timestamp()-interval '1 second' WHERE user_id=$1 AND scope='run'", [uid]);
    const replacement = await ok(b, "claim", { scope: "run", uid, consume: false });
    await ok(a, "release", { scope: "run", uid, token: expired });
    assert.equal((await a.call("claim", { scope: "run", uid })).error.status, 409);
    await ok(b, "release", { scope: "run", uid, token: replacement });

    for (const [scope, count] of [["run", 5], ["ai", 20]] as const) {
      if (scope === "ai") {
        const token = await ok(a, "claim", { scope, uid, consume: false });
        assert.equal((await b.call("claim", { scope, uid })).error.status, 409);
        await ok(a, "release", { scope, uid, token });
      }
      for (let i = 0; i < count; i++) {
        const worker = workers[i % 2];
        const token = await ok(worker, "claim", { scope, uid });
        await ok(worker, "release", { scope, uid, token });
      }
      const denied = await b.call("claim", { scope, uid });
      assert.equal(denied.error.status, 429); assert.ok(denied.error.retryAfter > 0);
    }
    await pool.query("INSERT INTO comata_limits(scope,user_id,attempts) VALUES('update',$1,$2)", [uid, JSON.stringify(Array(1799).fill(Date.now()))]);
    await ok(b, "claim", { scope: "update", uid });
    assert.equal((await a.call("claim", { scope: "update", uid })).error.status, 429);
    await pool.query("UPDATE comata_limits SET attempts=$2 WHERE user_id=$1 AND scope='update'", [uid, JSON.stringify([Date.now() - 61_000])]);
    await ok(a, "claim", { scope: "update", uid });

    // Shared admission is capped at eight tabs, and replacing a client is fenced.
    for (let i = 0; i < 9; i++) await ok(workers[i % 2], "subscribe", { id, uid, clientId: `tab-${i}` });
    const { rows: [tabs] } = await pool.query("SELECT count(*)::int AS count FROM comata_presence WHERE notebook_id=$1 AND user_id=$2", [id, uid]);
    assert.equal(tabs.count, 8);
    await ok(a, "subscribe", { id, uid: other, clientId: "replace" });
    await ok(b, "subscribe", { id, uid: other, clientId: "replace" });
    await ok(a, "close", { clientId: "replace" });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok((await ok(a, "peers", { id })).some((p: any) => p.clientId === "replace"));

    // Slow streams accept one bounded write then are closed; no queued broadcasts.
    await ok(a, "subscribe", { id, uid, clientId: "slow", slow: true });
    assert.ok(a.events.some(e => e.event === "closed" && e.clientId === "slow"));
    const before = a.events.filter(e => e.clientId === "slow").length;
    for (let i = 0; i < 100; i++) await ok(a, "broadcast", { id });
    assert.equal(a.events.filter(e => e.clientId === "slow").length, before);

    // Expiry queries exclude dead rows at exactly the shared 30-second cutoff.
    await pool.query("UPDATE comata_presence SET updated_at=clock_timestamp()-interval '31 seconds' WHERE notebook_id=$1 AND client_id='b'", [id]);
    assert.ok(!(await ok(a, "peers", { id })).some((p: any) => p.clientId === "b"));
    await ok(a, "expire");
    await waitFor(() => a.events.some(e => e.event === "peer" && e.data.clientId === "b" && e.data.peer === null));

    // Use a live stream, not an expired one, to time access revocation.
    await ok(b, "subscribe", { id, uid: other, clientId: "revoked" });
    const revokedAt = Date.now();
    await pool.query("DELETE FROM comata_notebook_members WHERE notebook_id=$1 AND user_id=$2", [id, other]);
    await waitFor(() => b.events.some(e => e.event === "removed" && e.clientId === "revoked"), 35_000);
    assert.ok(Date.now() - revokedAt <= 60_000);
    assert.ok(b.events.some(e => e.event === "closed" && e.clientId === "revoked"));
    await ok(a, "subscribe", { id, uid, clientId: "delete-a" });
    await ok(b, "subscribe", { id, uid, clientId: "delete-b" });
    await pool.query("DELETE FROM comata_notebooks WHERE id=$1", [id]);
    await ok(a, "remove", { id });
    await waitFor(() => workers.every(w => w.events.some(e => e.event === "removed" && e.clientId.startsWith("delete-"))));
  } finally {
    for (const worker of workers) worker.child.kill("SIGKILL");
    await pool.query("DELETE FROM comata_notebooks WHERE id=$1", [id]);
    await pool.query("DELETE FROM comata_limits WHERE user_id IN ($1,$2)", [uid, other]);
    await pool.end();
    rmSync(directory, { recursive: true, force: true });
  }
});
