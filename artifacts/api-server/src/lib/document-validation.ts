import * as Y from "yjs";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MiB of decoded Yjs update bytes.
export class ValidationError extends Error { readonly status = 400; }
export class LimitError extends Error { readonly status = 413; }
export class AccessError extends Error {
  constructor(message: string, readonly status: 403 | 404) { super(message); }
}
const kinds = new Set(["shape", "ink", "text", "sticky", "code", "math", "custom", "image"]);
const safeColor = /^(#[\da-fA-F]{3,8}|rgba?\([\d., %]+\)|transparent)$/;

export function validateChangedElements(
  doc: Y.Doc, changedIds: Iterable<string>, kind: string,
  pagesChanged = false, onValidate?: (id: string) => void,
) {
  const elements = doc.getMap<Y.Map<unknown>>("elements");
  const pages = doc.getArray<{ id: string; background: string }>("pages").toArray();
  if (elements.size > 5000 || pages.length > 300) throw new LimitError("Notebook size limit exceeded.");
  if (kind === "presentation" && !pages.length) throw new ValidationError("A presentation notebook must have at least one page.");
  const pageIds = new Set<string>();
  for (const p of pages) {
    if (!p || typeof p.id !== "string" || p.id.length > 100 || pageIds.has(p.id) || !safeColor.test(p.background)) {
      throw new ValidationError("Invalid page record.");
    }
    pageIds.add(p.id);
  }
  // Deleting/replacing a page can invalidate an otherwise unchanged element.
  if (pagesChanged && kind === "presentation") {
    for (const raw of elements.values()) {
      if (!(raw instanceof Y.Map) || !pageIds.has(raw.get("pageId") as string)) {
        throw new ValidationError("Element references an unknown page.");
      }
    }
  }
  for (const id of changedIds) {
    const raw = elements.get(id);
    if (raw === undefined) continue; // Deletion is valid.
    onValidate?.(id);
    if (!(raw instanceof Y.Map)) throw new ValidationError("Invalid element record.");
    const e = raw.toJSON();
    if (e.id !== id || id.length > 100 || !kinds.has(e.kind)) throw new ValidationError("Invalid element kind.");
    for (const field of ["x", "y", "w", "h", "rotation", "z"]) {
      if (!Number.isFinite(e[field]) || Math.abs(e[field]) > 10_000_000) throw new ValidationError("Invalid element geometry.");
    }
    if (kind === "presentation" && !pageIds.has(e.pageId)) throw new ValidationError("Element references an unknown page.");
    if (kind === "canvas" && e.pageId != null) throw new ValidationError("Canvas elements cannot belong to pages.");
    if (!e.payload || typeof e.payload !== "object" || Array.isArray(e.payload)) throw new ValidationError("Invalid element payload.");
    if (JSON.stringify(e.payload).length > 250_000) throw new LimitError("Element payload is too large.");
    if (e.kind === "ink" && (!Array.isArray(e.payload.points) || e.payload.points.length > 40000 ||
      e.payload.points.some((p: unknown) => typeof p !== "number" || !Number.isFinite(p)))) throw new ValidationError("Invalid ink points.");
  }
}
export function validateDoc(doc: Y.Doc, kind: string) {
  validateChangedElements(doc, doc.getMap("elements").keys(), kind, true);
}
export function applyValidatedUpdate(doc: Y.Doc, bytes: Uint8Array, kind: string, onValidate?: (id: string) => void) {
  const elements = doc.getMap("elements");
  const pages = doc.getArray("pages");
  const ids = new Set<string>();
  let pagesChanged = false;
  const collect = (tr: Y.Transaction) => {
    // Root additions/deletions do not have a surviving child parent chain.
    for (const key of tr.changed.get(elements) || []) if (key !== null) ids.add(key);
    pagesChanged ||= tr.changedParentTypes.has(pages);
    tr.changedParentTypes.forEach((_events, type) => {
      let node = type;
      while (node.parent && node.parent !== elements) node = node.parent;
      if (node.parent === elements) {
        // Reading id is O(1), unlike searching the root map for every change.
        if (node instanceof Y.Map && typeof node.get("id") === "string") ids.add(node.get("id"));
        // _item.parentSub is the map key even when a malicious edit changes id.
        if (typeof node._item?.parentSub === "string") ids.add(node._item.parentSub);
      }
    });
  };
  doc.on("afterTransaction", collect);
  try {
    try { Y.applyUpdate(doc, bytes); }
    catch { throw new ValidationError("Invalid notebook update."); }
    validateChangedElements(doc, ids, kind, pagesChanged, onValidate);
  } finally { doc.off("afterTransaction", collect); }
  return ids;
}
