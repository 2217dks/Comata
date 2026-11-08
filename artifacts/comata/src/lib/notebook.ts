import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as Y from "yjs";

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
export function payloadMap(payload: Record<string, any>): Y.Map<any> {
  const map = new Y.Map<any>();
  for (const [key, value] of Object.entries(payload)) {
    map.set(key, (key === "source" || key === "text") && typeof value === "string" ? new Y.Text(value) : value);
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

export function useNotebookDoc(id: string, options: { demo?: boolean; readOnly?: boolean } = {}) {
  const demo = options.demo === true;
  const readOnly = options.readOnly === true;
  const queryClient = useQueryClient();
  const doc = useMemo(() => new Y.Doc(), [id, demo]);
  const projectionCache = useMemo(() => new WeakMap<Y.Map<any>, ComataElement>(), [doc]);
  const undoManager = useMemo(() => new Y.UndoManager([doc.getMap("elements"), doc.getArray("pages")], {
    trackedOrigins: new Set([LOCAL]), captureTimeout: 500,
  }), [doc]);
  const [version, rerender] = useReducer(v => v + 1, 0);
  const [status, setStatus] = useState<NotebookStatus>(demo ? "demo" : "connecting");
  const [error, setError] = useState<string | null>(null);
  const [peers, setPeers] = useState<Peer[]>([]);
  const clientId = useMemo(() => crypto.randomUUID(), [id]);
  const presenceTime = useRef(0);
  const presencePending = useRef<{ x?: number; y?: number; pageId?: string | null; selection?: PeerSelection | null }>({});
  const presenceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const readonlyRef = useRef(readOnly);
  readonlyRef.current = readOnly;
  const readyRef = useRef(demo);

  useEffect(() => {
    presencePending.current = {};
    presenceTime.current = 0;
    clearTimeout(presenceTimer.current);
    let stopped = false;
    let queued: Uint8Array[] = [];
    let inFlight = false;
    let terminalFailure = false;
    let retryDelay = 1000;
    let rollingReconnect = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let batching: ReturnType<typeof setTimeout> | undefined;
    let stream: EventSource | undefined;
    setError(null); setPeers([]); setStatus(demo ? "demo" : "connecting");
    readyRef.current = demo;

    const flush = async () => {
      if (stopped || terminalFailure || retry || inFlight || !queued.length || !readyRef.current || readonlyRef.current) return;
      const updates = queued;
      queued = [];
      inFlight = true;
      setStatus("saving");
      try {
        const response = await fetch(`${api}/notebooks/${encodeURIComponent(id)}/updates`, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ update: encodeUpdate(Y.mergeUpdates(updates)), clientId }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          const retryAfter = Number(response.headers.get("Retry-After") || body.retryAfter || 0);
          throw Object.assign(new Error(body.error || "Unable to save notebook"), {
            terminal: [400, 401, 403, 404, 413].includes(response.status),
            retryAfterMs: Number.isFinite(retryAfter) ? Math.max(0, Math.min(3600, retryAfter)) * 1000 : 0,
          });
        }
        retryDelay = 1000;
        if (!stopped) { setStatus("saved"); setError(null); }
      } catch (err: any) {
        queued.unshift(...updates);
        if (!stopped) {
          setStatus(err.terminal ? "error" : "offline");
          setError(err.message || "Connection lost. Changes are waiting to save.");
          terminalFailure = Boolean(err.terminal);
          if (!terminalFailure) {
            retry = setTimeout(() => { retry = undefined; void flush(); }, Math.max(retryDelay, err.retryAfterMs || 0));
            retryDelay = Math.min(30_000, retryDelay * 2);
          }
        }
      } finally {
        inFlight = false;
        if (!stopped && !terminalFailure && queued.length && !retry) batching = setTimeout(flush, 40);
      }
    };
    const update = (bytes: Uint8Array, origin: any, _doc: Y.Doc, transaction: Y.Transaction) => {
      // Yjs includes changed ancestors, so nested text/payload edits invalidate
      // their element while unchanged elements retain identity for React.memo.
      transaction.changedParentTypes.forEach((_events, type) => projectionCache.delete(type as Y.Map<any>));
      rerender();
      if (origin === REMOTE) return;
      if (demo) {
        try { localStorage.setItem("comata-demo-v1", encodeUpdate(Y.encodeStateAsUpdate(doc))); }
        catch { setError("Demo storage is full. Export your notebook to keep a copy."); }
        return;
      }
      if (readonlyRef.current) return;
      queued.push(bytes);
      clearTimeout(batching);
      batching = setTimeout(flush, 40);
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
    } else {
      stream = new EventSource(`${api}/notebooks/${encodeURIComponent(id)}/events?clientId=${clientId}`, { withCredentials: true });
      const apply = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data);
          Y.applyUpdate(doc, decodeUpdate(data.update), REMOTE);
          readyRef.current = true;
          rollingReconnect = false;
          if (!terminalFailure && !retry) {
            setStatus(queued.length ? "saving" : "saved");
            setError(null);
          }
          void flush();
        } catch { setError("The notebook update could not be read."); setStatus("error"); }
      };
      stream.addEventListener("snapshot", apply as EventListener);
      stream.addEventListener("update", apply as EventListener);
      stream.addEventListener("presence", ((event: MessageEvent) => {
        const all: Peer[] = JSON.parse(event.data);
        setPeers(all.filter(p => p.clientId !== clientId));
      }) as EventListener);
      stream.addEventListener("peer", ((event: MessageEvent) => {
        const delta: { userId: string; clientId: string; peer: Peer | null } = JSON.parse(event.data);
        if (delta.clientId === clientId) return;
        setPeers(current => {
          const rest = current.filter(p => p.userId !== delta.userId || p.clientId !== delta.clientId);
          return delta.peer ? [...rest, delta.peer] : rest;
        });
      }) as EventListener);
      stream.addEventListener("metadata", (() => {
        void queryClient.invalidateQueries({ queryKey: [`/api/notebooks/${id}`] });
        void queryClient.invalidateQueries({ queryKey: ["/api/notebooks"] });
      }) as EventListener);
      stream.addEventListener("removed", (() => {
        terminalFailure = true; readyRef.current = false;
        stream?.close(); setPeers([]); setStatus("error"); setError("This notebook was deleted or your access was removed.");
      }) as EventListener);
      stream.addEventListener("reconnect", (() => { rollingReconnect = true; }) as EventListener);
      stream.onerror = () => {
        if (!stopped && !terminalFailure && !rollingReconnect) { setStatus("offline"); setError("Connection interrupted. Reconnecting automatically…"); }
      };
    }
    const online = () => { clearTimeout(retry); retry = undefined; void flush(); };
    window.addEventListener("online", online);
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (queued.length || inFlight) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      if (!demo && !readonlyRef.current && queued.length && readyRef.current) {
        // Route changes can unmount the editor before the 40 ms batch flush.
        // Keep that last update alive instead of silently dropping it.
        const pending = encodeUpdate(Y.mergeUpdates(queued));
        void fetch(`${api}/notebooks/${encodeURIComponent(id)}/updates`, {
          method: "POST", credentials: "include", keepalive: pending.length < 60_000,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ update: pending, clientId }),
        }).catch(() => {});
      }
      stopped = true;
      clearTimeout(retry); clearTimeout(batching); stream?.close();
      clearTimeout(presenceTimer.current);
      doc.off("update", update);
      undoManager.off("stack-item-added", rerender);
      undoManager.off("stack-item-popped", rerender);
      undoManager.off("stack-cleared", rerender);
      window.removeEventListener("online", online);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [doc, demo, id, clientId, undoManager, queryClient, projectionCache]);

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
    presencePending.current = { ...presencePending.current, ...p };
    if (demo) return;
    const send = () => {
      presenceTimer.current = undefined;
      presenceTime.current = Date.now();
      void fetch(`${api}/notebooks/${encodeURIComponent(id)}/presence`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, ...presencePending.current }),
      }).catch(() => {});
    };
    const delay = Math.max(0, 60 - (Date.now() - presenceTime.current));
    if (presenceTimer.current) clearTimeout(presenceTimer.current);
    if (delay === 0) send();
    else presenceTimer.current = setTimeout(send, delay);
  }, [demo, id, clientId]);
  const setSelectionPresence = useCallback((selection: PeerSelection | null) => {
    presencePending.current = { ...presencePending.current, selection };
    if (demo) return;
    const send = () => {
      presenceTimer.current = undefined;
      presenceTime.current = Date.now();
      void fetch(`${api}/notebooks/${encodeURIComponent(id)}/presence`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, ...presencePending.current }),
      }).catch(() => {});
    };
    const delay = Math.max(0, 60 - (Date.now() - presenceTime.current));
    if (presenceTimer.current) clearTimeout(presenceTimer.current);
    if (delay === 0) send();
    else presenceTimer.current = setTimeout(send, delay);
  }, [demo, id, clientId]);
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
