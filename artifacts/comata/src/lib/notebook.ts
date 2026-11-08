import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as Y from "yjs";
import { createNotebookConnection } from "./collaboration";

export type ElementKind = "shape" | "text" | "sticky" | "ink" | "code" | "math" | "image" | "custom";
export interface ComataElement {
  id: string; kind: ElementKind; x: number; y: number; w: number; h: number;
  rotation: number; z: number; pageId: string | null; payload: Record<string, any>;
}
export interface ComataPage { id: string; background: string }
export type PeerSelection = { elementId: string; anchor: number; head: number; kind: "text" | "code" };
export interface Peer { clientId: string; userId: string; name: string; color: string; x?: number; y?: number; pageId?: string | null; selection?: PeerSelection | null }
export type NotebookStatus = "connecting" | "saved" | "saving" | "offline" | "demo" | "error";
const LOCAL = "comata-local";
const REMOTE = "comata-remote";
const api = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;

export function encodeUpdate(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
export function decodeUpdate(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}
export function elementMap(e: ComataElement): Y.Map<any> {
  const m = new Y.Map<any>();
  for (const [k, v] of Object.entries(e)) m.set(k, k === "payload" ? payloadMap(v as Record<string, any>) : v);
  return m;
}
function mathExpressionMap(expression: Record<string, any>): Y.Map<any> {
  const map = new Y.Map<any>();
  for (const [key, value] of Object.entries(expression)) {
    map.set(key, key === "expression" && typeof value === "string" ? new Y.Text(value) : value);
  }
  return map;
}
function writeMathExpression(map: Y.Map<any>, expression: Record<string, any>) {
  for (const [key, value] of Object.entries(expression)) {
    const current = map.get(key);
    if (key === "expression" && typeof value === "string") {
      if (current instanceof Y.Text) updateText(current, value);
      else if (current !== value) map.set(key, new Y.Text(value));
    } else if (current !== value) {
      map.set(key, value);
    }
  }
}
export function syncMathExpressions(payload: Y.Map<any>, expressions: Record<string, any>[]) {
  let list = payload.get("expressions");
  if (!(list instanceof Y.Array)) {
    const legacy = Array.isArray(list) ? list : [];
    list = new Y.Array<Y.Map<any>>();
    if (legacy.length) list.insert(0, legacy.map(mathExpressionMap));
    payload.set("expressions", list);
  }
  const array = list as Y.Array<Y.Map<any>>;
  const wantedIds = new Set(expressions.map((expression) => expression.id));
  for (let index = array.length - 1; index >= 0; index--) {
    const existing = array.get(index);
    if (!(existing instanceof Y.Map) || !wantedIds.has(existing.get("id"))) array.delete(index, 1);
  }
  for (let target = 0; target < expressions.length; target++) {
    const expression = expressions[target];
    let existing = array.get(target);
    if (!(existing instanceof Y.Map) || existing.get("id") !== expression.id) {
      const found = array.toArray().findIndex((candidate, index) => index > target && candidate instanceof Y.Map && candidate.get("id") === expression.id);
      if (found >= 0) {
        array.delete(found, 1);
        existing = mathExpressionMap(expression);
        array.insert(target, [existing]);
      } else {
        existing = mathExpressionMap(expression);
        array.insert(target, [existing]);
      }
    }
    if (existing instanceof Y.Map) writeMathExpression(existing, expression);
  }
  if (array.length > expressions.length) array.delete(expressions.length, array.length - expressions.length);
}
export function payloadMap(payload: Record<string, any>): Y.Map<any> {
  const map = new Y.Map<any>();
  for (const [key, value] of Object.entries(payload)) {
    if (key === "expressions" && Array.isArray(value)) {
      const expressions = new Y.Array<Y.Map<any>>();
      if (value.length) expressions.insert(0, value.map(mathExpressionMap));
      map.set(key, expressions);
    } else {
      map.set(key, (key === "source" || key === "text") && typeof value === "string" ? new Y.Text(value) : value);
    }
  }
  return map;
}
export function payloadJson(value: any): Record<string, any> {
  return value instanceof Y.Map ? value.toJSON() : value || {};
}
function updateText(text: Y.Text, next: string) {
  const current = text.toString();
  if (current === next) return;
  let start = 0;
  while (start < current.length && start < next.length && current[start] === next[start]) start++;
  let end = 0;
  while (end < current.length - start && end < next.length - start && current[current.length - end - 1] === next[next.length - end - 1]) end++;
  const remove = current.length - start - end;
  if (remove) text.delete(start, remove);
  const insert = next.slice(start, next.length - end);
  if (insert) text.insert(start, insert);
}
export function projectElements(doc: Y.Doc, cache?: WeakMap<Y.Map<any>, ComataElement>): ComataElement[] {
  return Array.from(doc.getMap<Y.Map<any>>("elements").values())
    .filter(v => v instanceof Y.Map)
    .map(v => {
      const cached = cache?.get(v);
      if (cached) return cached;
      const element = v.toJSON() as ComataElement;
      cache?.set(v, element);
      return element;
    })
    .sort((a, b) => a.z - b.z);
}

function seedDemo(doc: Y.Doc) {
  const elements: ComataElement[] = [
    { id: "demo-title", kind: "text", x: 100, y: 66, w: 950, h: 78, rotation: 0, z: 1, pageId: null, payload: { text: "The shape of a function", fontSize: 48, bold: true, color: "#253b35" } },
    { id: "demo-subtitle", kind: "text", x: 103, y: 154, w: 870, h: 50, rotation: 0, z: 2, pageId: null, payload: { text: "A little code. A little curiosity. A whole new way to see math.", fontSize: 19, color: "#6e7973" } },
    { id: "demo-code", kind: "code", x: 100, y: 252, w: 510, h: 370, rotation: 0, z: 3, pageId: null, payload: { filename: "wave.py", language: "python", source: "import math\n\n# A wave is just a pattern of points.\namplitude = 1\n\nfor x in range(-6, 7):\n    y = amplitude * math.sin(x)\n    print(f\"x = {x:2d}  →  y = {y:.2f}\")" } },
    { id: "demo-math", kind: "math", x: 650, y: 252, w: 560, h: 370, rotation: 0, z: 4, pageId: null, payload: { expressions: [{ id: "wave-expression", expression: "y = a * sin(x)", color: "#d76a48", visible: true }], sliders: { a: 1 }, mode: "2d" } },
    { id: "demo-note", kind: "sticky", x: 901, y: 674, w: 280, h: 174, rotation: -3, z: 5, pageId: null, payload: { text: "Try this together\n\nWhat happens to the wave when you change a?", fontSize: 20, fill: "#f7e4a0", color: "#615129" } },
    { id: "demo-arrow", kind: "shape", x: 653, y: 687, w: 184, h: -40, rotation: 0, z: 6, pageId: null, payload: { shape: "arrow", color: "#d76a48", strokeWidth: 3, fill: "transparent" } },
    { id: "demo-caption", kind: "text", x: 385, y: 696, w: 260, h: 60, rotation: -3, z: 7, pageId: null, payload: { text: "Same idea, different language.", fontSize: 20, italic: true, color: "#d76a48" } },
  ];
  doc.transact(() => {
    const map = doc.getMap<Y.Map<any>>("elements");
    elements.forEach(e => map.set(e.id, elementMap(e)));
  }, REMOTE);
}

export function useNotebookDoc(id: string, options: { demo?: boolean; readOnly?: boolean; memberKey?: string | null } = {}) {
  const demo = options.demo === true;
  const readOnly = options.readOnly === true;
  const memberKey = options.memberKey;
  const queryClient = useQueryClient();
  const clientId = useMemo(() => crypto.randomUUID(), [id]);
  const connection = useMemo(
    () => demo || !memberKey ? null : createNotebookConnection(id, clientId),
    [id, demo, clientId, memberKey],
  );
  const doc = useMemo(() => connection?.doc ?? new Y.Doc(), [connection]);
  const projectionCache = useMemo(() => new WeakMap<Y.Map<any>, ComataElement>(), [doc]);
  const undoManager = useMemo(() => new Y.UndoManager([doc.getMap("elements"), doc.getArray("pages")], {
    trackedOrigins: new Set([LOCAL]), captureTimeout: 500,
  }), [doc]);
  const [version, rerender] = useReducer(v => v + 1, 0);
  const [status, setStatus] = useState<NotebookStatus>(demo ? "demo" : "connecting");
  const [error, setError] = useState<string | null>(null);
  const [peers, setPeers] = useState<Peer[]>([]);
  const readonlyRef = useRef(readOnly);
  readonlyRef.current = readOnly;
  const readyRef = useRef(demo);

  useEffect(() => {
    let stopped = false;
    let dirty = false;
    let checkpointing = false;
    let backupError: string | null = null;
    let terminalFailure = false;
    setError(null); setPeers([]); setStatus(demo ? "demo" : "connecting");
    readyRef.current = demo;
    const refreshStatus = () => {
      if (stopped || !connection || terminalFailure) return;
      const state = connection.room.getStatus();
      const sync = connection.provider.getStatus();
      // If a previously synchronized Yjs document is restored from IndexedDB
      // while offline, let its owner keep editing until Liveblocks reconnects.
      if (sync !== "loading") readyRef.current = true;
      if (state === "connected") {
        setStatus(sync === "loading" ? "connecting" : sync === "synchronized" ? "saved" : "saving");
        setError(backupError);
      } else {
        setStatus(readyRef.current ? "offline" : "connecting");
      }
    };
    // Liveblocks is the durable realtime store. Database checkpoints are
    // independent of the typing/cursor path and cannot interrupt the socket.
    const checkpoint = async (keepalive = false) => {
      if (!connection || !dirty || checkpointing || readonlyRef.current || terminalFailure) return;
      if (connection.room.getStatus() !== "connected" || connection.provider.getStatus() !== "synchronized") return;
      dirty = false;
      checkpointing = true;
      try {
        const response = await fetch(`${api}/notebooks/${encodeURIComponent(id)}/collaboration/checkpoint`, {
          method: "POST", credentials: "include", keepalive,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error || "Database checkpoint delayed. Your synced changes remain stored in Liveblocks.");
        }
        backupError = null;
      } catch (err: any) {
        dirty = true;
        backupError = err.message || "Database checkpoint delayed. Your synced changes remain stored in Liveblocks.";
      } finally {
        checkpointing = false;
        refreshStatus();
      }
    };
    const update = (bytes: Uint8Array, origin: any, _doc: Y.Doc, transaction: Y.Transaction) => {
      // Yjs includes changed ancestors, so nested text/payload edits invalidate
      // their element while unchanged elements retain identity for React.memo.
      transaction.changedParentTypes.forEach((_events, type) => projectionCache.delete(type as Y.Map<any>));
      rerender();
      if (demo) {
        if (origin === REMOTE) return;
        try { localStorage.setItem("comata-demo-v1", encodeUpdate(Y.encodeStateAsUpdate(doc))); }
        catch { setError("Demo storage is full. Export your notebook to keep a copy."); }
        return;
      }
      dirty = true;
    };
    doc.on("update", update);
    undoManager.on("stack-item-added", rerender);
    undoManager.on("stack-item-popped", rerender);
    undoManager.on("stack-cleared", rerender);

    if (demo) {
      try {
        const stored = localStorage.getItem("comata-demo-v1");
        if (stored) Y.applyUpdate(doc, decodeUpdate(stored), REMOTE);
        else seedDemo(doc);
      } catch { seedDemo(doc); }
      rerender();
    }
    const unsubscribers: (() => void)[] = [];
    const refreshMetadata = () => {
      void queryClient.invalidateQueries({ queryKey: [`/api/notebooks/${id}`] });
      void queryClient.invalidateQueries({ queryKey: ["/api/notebooks"] });
    };
    if (connection) {
      const { room, provider } = connection;
      provider.on("status", refreshStatus);
      provider.on("sync", refreshStatus);
      unsubscribers.push(() => { provider.off("status", refreshStatus); provider.off("sync", refreshStatus); });
      unsubscribers.push(room.subscribe("status", refreshStatus));
      unsubscribers.push(room.subscribe("lost-connection", event => {
        if (event === "lost") setError("Connection interrupted. Your changes will sync when the connection recovers.");
        if (event === "restored") { refreshStatus(); refreshMetadata(); }
      }));
      unsubscribers.push(room.subscribe("error", event => {
        setError(event.message);
        if (event.context.type === "ROOM_CONNECTION_ERROR" && event.context.code === 4001) {
          terminalFailure = true; readyRef.current = false; setPeers([]); room.disconnect();
          setStatus("error");
        } else if (event.context.type === "ROOM_CONNECTION_ERROR") {
          setStatus("offline");
        }
      }));
      unsubscribers.push(room.subscribe("others", others => {
        setPeers(others.map(peer => ({
          clientId: peer.presence.clientId || String(peer.connectionId),
          userId: peer.id, name: peer.info?.name || "Member", color: peer.info?.color || "#3a7661",
          x: peer.presence.x ?? undefined, y: peer.presence.y ?? undefined,
          pageId: peer.presence.pageId, selection: peer.presence.selection,
        })));
      }));
      unsubscribers.push(room.subscribe("event", ({ event }) => {
        refreshMetadata();
        if (event.type === "removed") {
          terminalFailure = true; readyRef.current = false; room.disconnect();
          setPeers([]); setStatus("error"); setError("This notebook was deleted or your access was removed.");
        }
      }));
      room.connect();
      refreshStatus();
    }
    const checkpoints = demo ? undefined : setInterval(() => void checkpoint(), 10_000);
    const metadataPoll = demo ? undefined : setInterval(refreshMetadata, 30_000);
    const hide = () => { if (document.visibilityState === "hidden") void checkpoint(true); };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      void checkpoint(true);
      stopped = true;
      clearInterval(checkpoints); clearInterval(metadataPoll);
      unsubscribers.forEach(unsubscribe => unsubscribe());
      doc.off("update", update);
      undoManager.off("stack-item-added", rerender);
      undoManager.off("stack-item-popped", rerender);
      undoManager.off("stack-cleared", rerender);
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", hide);
      if (connection) {
        // Give pending edits an opportunity to be acknowledged on route change.
        // Offline support also retains them in IndexedDB for the next visit.
        if (connection.provider.getStatus() === "synchronized") connection.leave();
        else {
          const finish = () => { clearTimeout(timeout); connection.provider.off("status", done); connection.leave(); };
          const done = () => { if (connection.provider.getStatus() === "synchronized") finish(); };
          const timeout = setTimeout(finish, 30_000);
          connection.provider.on("status", done);
        }
      }
    };
  }, [doc, demo, id, connection, undoManager, queryClient, projectionCache]);

  const transact = useCallback((fn: () => void) => {
    if (readonlyRef.current || !readyRef.current) return;
    doc.transact(fn, LOCAL);
  }, [doc]);
  const getText = useCallback((elementId: string, field: "text" | "source"): Y.Text | null => {
    const element = doc.getMap<Y.Map<any>>("elements").get(elementId);
    if (!(element instanceof Y.Map)) return null;
    const payload = element.get("payload");
    if (!(payload instanceof Y.Map)) return null;
    const current = payload.get(field);
    return current instanceof Y.Text ? current : null;
  }, [doc]);
  const editText = useCallback((elementId: string, field: "text" | "source", edit: (text: Y.Text) => void) => {
    if (readonlyRef.current || !readyRef.current) return;
    const text = getText(elementId, field);
    if (!text) return;
    doc.transact(() => edit(text), LOCAL);
  }, [doc, getText]);
  const addElement = useCallback((element: ComataElement) => {
    undoManager.stopCapturing();
    transact(() => doc.getMap<Y.Map<any>>("elements").set(element.id, elementMap(element)));
    undoManager.stopCapturing();
  }, [doc, transact, undoManager]);
  const patchElement = useCallback((elementId: string, patch: Partial<ComataElement>) => {
    transact(() => {
      const e = doc.getMap<Y.Map<any>>("elements").get(elementId);
      if (!e) return;
      Object.entries(patch).forEach(([k, v]) => {
        if (k === "id") return;
        if (k !== "payload") { e.set(k, v); return; }
        let payload = e.get("payload");
        if (!(payload instanceof Y.Map)) {
          payload = payloadMap(payloadJson(payload));
          e.set("payload", payload);
        }
        for (const [key, value] of Object.entries(v as Record<string, any>)) {
          if (key === "expressions" && Array.isArray(value)) {
            syncMathExpressions(payload, value);
            continue;
          }
          const current = payload.get(key);
          if ((key === "source" || key === "text") && typeof value === "string") {
            if (current instanceof Y.Text) updateText(current, value);
            else payload.set(key, new Y.Text(value));
          } else payload.set(key, value);
        }
      });
    });
  }, [doc, transact]);
  const deleteElements = useCallback((ids: string[]) => {
    undoManager.stopCapturing();
    transact(() => ids.forEach(elementId => doc.getMap("elements").delete(elementId)));
    undoManager.stopCapturing();
  }, [doc, transact, undoManager]);
  const addPage = useCallback(() => {
    const pageId = crypto.randomUUID();
    undoManager.stopCapturing();
    transact(() => doc.getArray<ComataPage>("pages").push([{ id: pageId, background: "#ffffff" }]));
    undoManager.stopCapturing();
    return pageId;
  }, [doc, transact, undoManager]);
  const duplicatePage = useCallback((pageId: string) => {
    const newId = crypto.randomUUID();
    undoManager.stopCapturing();
    transact(() => {
      const pages = doc.getArray<ComataPage>("pages");
      const originalIndex = pages.toArray().findIndex(p => p.id === pageId);
      if (originalIndex < 0) return;
      pages.insert(originalIndex + 1, [{ ...pages.get(originalIndex), id: newId }]);
      projectElements(doc).filter(e => e.pageId === pageId).forEach(e => {
        const copy = { ...e, id: crypto.randomUUID(), pageId: newId };
        doc.getMap<Y.Map<any>>("elements").set(copy.id, elementMap(copy));
      });
    });
    undoManager.stopCapturing();
    return newId;
  }, [doc, transact, undoManager]);
  const deletePage = useCallback((pageId: string) => {
    undoManager.stopCapturing();
    transact(() => {
      const pages = doc.getArray<ComataPage>("pages");
      const index = pages.toArray().findIndex(p => p.id === pageId);
      if (index < 0 || pages.length <= 1) return;
      pages.delete(index, 1);
      projectElements(doc).filter(e => e.pageId === pageId).forEach(e => doc.getMap("elements").delete(e.id));
    });
    undoManager.stopCapturing();
  }, [doc, transact, undoManager]);
  const reorderPages = useCallback((ids: string[]) => {
    undoManager.stopCapturing();
    transact(() => {
      const pages = doc.getArray<ComataPage>("pages");
      const records = pages.toArray();
      if (new Set(ids).size !== records.length || ids.some(i => !records.some(p => p.id === i))) return;
      pages.delete(0, pages.length);
      pages.push(ids.map(i => records.find(p => p.id === i)!));
    });
    undoManager.stopCapturing();
  }, [doc, transact, undoManager]);
  const setPageBackground = useCallback((pageId: string, background: string) => {
    transact(() => {
      const pages = doc.getArray<ComataPage>("pages");
      const index = pages.toArray().findIndex(p => p.id === pageId);
      if (index >= 0) { pages.delete(index, 1); pages.insert(index, [{ id: pageId, background }]); }
    });
  }, [doc, transact]);
  const moveToPage = useCallback((ids: string[], pageId: string) => {
    undoManager.stopCapturing();
    transact(() => ids.forEach(i => patchElement(i, { pageId })));
    undoManager.stopCapturing();
  }, [transact, patchElement, undoManager]);
  const setPresence = useCallback((p: { x: number; y: number; pageId: string | null }) => {
    connection?.room.updatePresence(p);
  }, [connection]);
  const setSelectionPresence = useCallback((selection: PeerSelection | null) => {
    connection?.room.updatePresence({ selection });
  }, [connection]);
  const elements = useMemo(() => projectElements(doc, projectionCache), [doc, version, projectionCache]);
  const pages = useMemo(() => doc.getArray<ComataPage>("pages").toArray(), [doc, version]);
  return {
    doc, elements, pages, status, error, peers, addElement, patchElement, deleteElements, transact,
    beginGesture: () => undoManager.stopCapturing(), endGesture: () => undoManager.stopCapturing(),
    undo: () => { if (!readOnly) undoManager.undo(); },
    redo: () => { if (!readOnly) undoManager.redo(); },
    canUndo: !readOnly && undoManager.undoStack.length > 0,
    canRedo: !readOnly && undoManager.redoStack.length > 0,
    addPage, duplicatePage, deletePage, reorderPages, setPageBackground, moveToPage, setPresence,
    getText, editText, setSelectionPresence,
  };
}
