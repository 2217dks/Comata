import * as Y from "yjs";
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import initSqlJs, { type Database } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { encodeUpdate, payloadMap, projectElements, type ComataElement } from "./notebook";

const sqlReady = () => initSqlJs({ locateFile: () => wasmUrl });
const FORMAT_VERSION = 1;
const MAX_ARCHIVE = 100 * 1024 * 1024;
const PAYLOAD_KINDS = new Set(["code", "math", "image", "custom"]);
const KINDS = new Set(["shape", "ink", "text", "sticky", ...PAYLOAD_KINDS]);
const MIME_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
export interface NotebookFileMeta { id: string; title: string; kind: "canvas" | "presentation"; background: "light" | "dark" }
interface Manifest {
  format: string; formatVersion: number;
  notebook: NotebookFileMeta & { schemaVersion: number; exportedAt: string };
  app: { name: string; generator: string };
  counts: { elements: number; assets: number };
  assets: { hash: string; file: string; mime: string; bytes: number }[];
}
export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
export function downloadBytes(bytes: Uint8Array, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
function rows(db: Database, table: string): Map<string, any> {
  // Identifiers are internal constants, never archive/user-provided names.
  const result = db.exec(`SELECT * FROM ${table}`);
  if (!result.length) return new Map();
  const { columns, values } = result[0];
  return new Map(values.map(values => {
    const row = Object.fromEntries(columns.map((k, i) => [k, values[i]]));
    return [String(row.element_id), row];
  }));
}

export async function exportNotebook(doc: Y.Doc, notebook: NotebookFileMeta): Promise<void> {
  const SQL = await sqlReady();
  const db = new SQL.Database();
  const frozen = new Y.Doc();
  Y.applyUpdate(frozen, Y.encodeStateAsUpdate(doc));
  const elements = projectElements(frozen);
  const files: Record<string, Uint8Array> = {};
  const assetRecords: Manifest["assets"] = [];
  const assetHashes = new Set<string>();
  let assetBytes = 0;
  try {
    db.run(`
      CREATE TABLE code_elements (element_id TEXT PRIMARY KEY, filename TEXT NOT NULL, language TEXT NOT NULL, source TEXT NOT NULL, config_json TEXT NOT NULL);
      CREATE TABLE math_elements (element_id TEXT PRIMARY KEY, expression TEXT NOT NULL, config_json TEXT NOT NULL);
      CREATE TABLE image_elements (element_id TEXT PRIMARY KEY, asset_hash TEXT NOT NULL, caption TEXT, config_json TEXT NOT NULL);
      CREATE TABLE element_payloads (element_id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload_json TEXT NOT NULL);
    `);
    for (const e of elements) {
      const payload = { ...e.payload };
      // Defensive exclusion: these never belong in the shared doc or archive.
      delete payload.stdin; delete payload.stdout; delete payload.stderr; delete payload.output; delete payload.runResult;
      if (e.kind === "code") {
        db.run("INSERT INTO code_elements VALUES (?, ?, ?, ?, ?)", [e.id, String(payload.filename || "Untitled.py"), String(payload.language || "python"), String(payload.source || ""), JSON.stringify(payload)]);
      } else if (e.kind === "math") {
        db.run("INSERT INTO math_elements VALUES (?, ?, ?)", [e.id, String(payload.expressions?.[0]?.expression || payload.expression || ""), JSON.stringify(payload)]);
      } else if (e.kind === "custom") {
        delete payload.libraryId; delete payload.generatorId;
        db.run("INSERT INTO element_payloads VALUES (?, ?, ?)", [e.id, "custom", JSON.stringify(payload)]);
      } else if (e.kind === "image") {
        if (!payload.src) throw new Error("An image is missing its source. Restore or remove it before exporting.");
        const response = await fetch(String(payload.src), { credentials: "include" });
        if (!response.ok) throw new Error("An image could not be downloaded. Please retry while connected.");
        const blob = await response.blob();
        const mime = blob.type.split(";")[0];
        if (!MIME_EXT[mime]) throw new Error("Only PNG, JPEG, WebP, and GIF images can be exported.");
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.length > 10 * 1024 * 1024) throw new Error("An image exceeds the 10 MiB limit.");
        const hash = await sha256(bytes);
        if (!assetHashes.has(hash)) {
          assetBytes += bytes.length;
          if (assetBytes > MAX_ARCHIVE) throw new Error("This notebook's assets exceed the 100 MB export limit.");
          const path = `assets/${hash}.${MIME_EXT[mime]}`;
          files[path] = bytes;
          assetHashes.add(hash); assetRecords.push({ hash, file: path, mime, bytes: bytes.length });
        }
        delete payload.src;
        payload.assetHash = hash;
        db.run("INSERT INTO image_elements VALUES (?, ?, ?, ?)", [e.id, hash, String(payload.caption || ""), JSON.stringify(payload)]);
      }
      if (PAYLOAD_KINDS.has(e.kind)) frozen.getMap<Y.Map<any>>("elements").get(e.id)?.set("payload", {});
    }
    const manifest: Manifest = {
      format: "comata/notebook", formatVersion: FORMAT_VERSION,
      app: { name: "Comata", generator: "1.0.0-mvp" },
      notebook: { ...notebook, schemaVersion: 1, exportedAt: new Date().toISOString() },
      counts: { elements: elements.length, assets: assetRecords.length }, assets: assetRecords,
    };
    files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
    files["doc.yjs"] = Y.encodeStateAsUpdate(frozen);
    files["notebook.db"] = db.export();
    const archive = zipSync(files, { level: 6 });
    downloadBytes(archive, `${notebook.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "notebook"}.comata`, "application/zip");
  } finally { db.close(); frozen.destroy(); }
}

export async function importNotebook(file: File): Promise<{
  title: string; kind: "canvas" | "presentation"; background: "light" | "dark"; initialUpdate: string; doc: Y.Doc;
}> {
  if (file.size > MAX_ARCHIVE || !file.size) throw new Error("Choose a .comata file smaller than 100 MB.");
  let uncompressed = 0;
  let entries = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(entry) {
      entries++;
      uncompressed += entry.originalSize;
      if (entries > 1000 || entry.originalSize > 20 * 1024 * 1024 || uncompressed > MAX_ARCHIVE) throw new Error("This notebook exceeds the import size limit.");
      return ["manifest.json", "doc.yjs", "notebook.db"].includes(entry.name) || /^assets\/[a-f0-9]{64}\.(png|jpg|webp|gif)$/.test(entry.name);
    },
  });
  if (!files["manifest.json"] || !files["doc.yjs"] || !files["notebook.db"]) throw new Error("This is not a complete .comata notebook.");
  const manifest = JSON.parse(strFromU8(files["manifest.json"])) as Manifest;
  if (manifest.format !== "comata/notebook" || manifest.formatVersion !== FORMAT_VERSION) throw new Error("This notebook uses an unsupported file format version.");
  if (manifest.notebook?.schemaVersion !== 1) throw new Error("This notebook's element schema is newer than this app.");
  if (!["canvas", "presentation"].includes(manifest.notebook.kind) || typeof manifest.notebook.title !== "string" || manifest.notebook.title.length > 180) throw new Error("Invalid notebook metadata.");
  if (!Array.isArray(manifest.assets) || manifest.assets.length !== manifest.counts?.assets || manifest.assets.length > 500) throw new Error("The notebook's asset count does not match its manifest.");
  const assetSources = new Map<string, string>();
  const SQL = await sqlReady();
  const db = new SQL.Database(files["notebook.db"]);
  const doc = new Y.Doc();
  try {
    for (const asset of manifest.assets) {
      const bytes = files[asset.file];
      if (!bytes || !/^[a-f0-9]{64}$/.test(asset.hash) || !MIME_EXT[asset.mime] || bytes.length !== asset.bytes || bytes.length > 10 * 1024 * 1024 || await sha256(bytes) !== asset.hash) {
        throw new Error("An image is missing or failed its integrity check.");
      }
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type: asset.mime }));
      assetSources.set(asset.hash, url);
    }
    Y.applyUpdate(doc, files["doc.yjs"]);
    const elements = doc.getMap<Y.Map<any>>("elements");
    if (elements.size !== manifest.counts?.elements || elements.size > 5000) throw new Error("The element count does not match the manifest.");
    const code = rows(db, "code_elements");
    const math = rows(db, "math_elements");
    const images = rows(db, "image_elements");
    const generic = rows(db, "element_payloads");
    const parse = (json: unknown) => {
      const p = JSON.parse(String(json || "{}"));
      if (!p || typeof p !== "object" || Array.isArray(p) || JSON.stringify(p).length > 250_000) throw new Error("Invalid element payload.");
      delete p.stdin; delete p.output; delete p.stdout; delete p.stderr; delete p.runResult;
      return p;
    };
    for (const [id, map] of elements) {
      if (!(map instanceof Y.Map) || !KINDS.has(map.get("kind"))) throw new Error("The notebook contains an unsupported element.");
      const kind = map.get("kind") as ComataElement["kind"];
      let payload: Record<string, any> | undefined;
      if (kind === "code") {
        const row = code.get(id);
        payload = row ? { ...parse(row.config_json), filename: row.filename, language: row.language, source: row.source } : { filename: "Missing.py", language: "python", source: "", missingPayload: true };
      } else if (kind === "math") {
        const row = math.get(id);
        payload = row ? parse(row.config_json) : { expressions: [], sliders: {}, mode: "2d", missingPayload: true };
      } else if (kind === "image") {
        const row = images.get(id);
        payload = row ? { ...parse(row.config_json), assetHash: row.asset_hash, src: assetSources.get(row.asset_hash), caption: row.caption } : { missingPayload: true };
        if (row && payload && !payload.src) payload.missingPayload = true;
      } else if (kind === "custom") {
        const row = generic.get(id);
        payload = row ? parse(row.payload_json) : { title: "Missing element", spec: null, status: "error", errorMessage: "The file did not contain this element's payload." };
        if (payload) { delete payload.generatorId; delete payload.libraryId; }
      }
      if (payload) map.set("payload", payloadMap(payload));
      for (const key of ["x", "y", "w", "h", "rotation", "z"]) {
        if (!Number.isFinite(map.get(key)) || Math.abs(map.get(key)) > 10_000_000) throw new Error("Invalid element geometry.");
      }
    }
    const pages = doc.getArray<{ id: string; background: string }>("pages").toArray();
    const pageIds = new Set(pages.map(p => p.id));
    if (manifest.notebook.kind === "presentation" && (!pages.length || pages.length > 300 || pages.some(p => !/^#[a-f0-9]{3,8}$/i.test(p.background)))) throw new Error("Invalid presentation pages.");
    for (const e of projectElements(doc)) {
      if (manifest.notebook.kind === "presentation" && !pageIds.has(e.pageId!)) throw new Error("An element belongs to an unknown page.");
    }
    return {
      title: manifest.notebook.title,
      kind: manifest.notebook.kind,
      background: manifest.notebook.background === "dark" ? "dark" : "light",
      initialUpdate: encodeUpdate(Y.encodeStateAsUpdate(doc)), doc,
    };
  } catch (err) {
    for (const url of assetSources.values()) URL.revokeObjectURL(url);
    doc.destroy();
    throw err;
  } finally { db.close(); }
}
