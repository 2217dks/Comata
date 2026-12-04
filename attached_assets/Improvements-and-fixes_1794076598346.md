# Replit AI implementation prompt — Comata collaboration, performance, and correctness overhaul

You are working in the Comata monorepo. Implement the changes below in phases. This is a large refactor: do not attempt everything in one pass. Finish and verify one phase before starting the next.

---

## 0. Context you must read first

Read these files before editing anything:

- `replit.md` — architecture and product rules.
- `docs/performance-audit.md` — already-completed frontend optimizations. Do **not** redo these.
- `attached_assets/interaction-rules_1793952319084.md` — canvas interaction contract.
- `attached_assets/Pasted-1-Canvas-Interactions-Transformations-1-1-Arrow-Rotatio_1793961362394.txt` — newer corrections that override older rules.
- `lib/api-spec/openapi.yaml` — HTTP contract.

Stack:

- Frontend: React 19 + Vite 7 at `artifacts/comata`.
- API: Express 5 at `artifacts/api-server`.
- DB: Drizzle + Postgres at `lib/db`.
- Auth: Clerk (same-origin cookies).
- Collaboration: Yjs CRDT, 40 ms batched HTTP POST deltas, Postgres row lock, `LISTEN/NOTIFY`, SSE.
- Runner: external Piston.
- AI: Gemini widget generation.

**Important:** the working tree already contains uncommitted changes to `.gitignore`, `artifacts/api-server/src/app.ts`, `artifacts/api-server/src/lib/objectStorage.ts`, `artifacts/api-server/src/lib/runner.ts`, `artifacts/api-server/src/routes/runs.ts`, `artifacts/api-server/src/routes/storage.ts`, plus untracked `.dockerignore`, `.env.example`, `attached_assets/`, and `infra/`. Preserve them. Do not revert or overwrite them.

---

## 1. Non-negotiable guardrails

- Do **not** break the Yjs document schema: root `elements` map, root `pages` array, element fields (`id`, `kind`, `x`, `y`, `w`, `h`, `rotation`, `z`, `pageId`, `payload`), or nested `Y.Text` for `payload.text` and `payload.source`.
- Do **not** change the `.comata` export/import format in a breaking way.
- Do **not** weaken Clerk auth, the same-origin CSRF check, the widget CSP/sandbox, or the Piston isolation.
- Do **not** put secrets in `VITE_*` variables.
- Do **not** introduce Liveblocks, Supabase, or another realtime vendor. Keep Yjs + SSE.
- Do **not** make the client authoritative for validation.
- Do **not** remove the `SELECT ... FOR UPDATE` row lock.
- Preserve viewer read-only behavior and per-user local present playback.
- Preserve per-user undo semantics (one drag = one undo step; remote edits are never undone by your undo).
- Keep code, math, and custom elements non-rotatable.
- Keep ink click-immune; ink is selected only by marquee/lasso.
- Keep the `/` demo route local-only.
- Keep TypeScript strict; avoid new `any` casts and `console.log` in production.
- Keep the frontend bundle from regressing: lazy-load heavy code/math/widget chunks.
- Commit one phase at a time with a clear message.

---

## 2. Definition of done

| Area | Acceptance criterion |
| --- | --- |
| Typing latency | Typing in a 1,000-element notebook does not perform O(document) work per 40 ms batch. |
| Read amplification | Presence, listing, and authorization never load `yjs_snapshot`. |
| Metadata | Typing produces **zero** `GET /api/notebooks/:id` refetches. |
| Fan-out | Same-instance clients receive one update event per save; other instances receive one delta. |
| Drag | Dragging writes to the CRDT only on pointer-up; no `/updates` during the drag. |
| Concurrent drag | Two users dragging the same element do not make it oscillate. |
| Text | Two users can type in the same text box without caret jumps, lost characters, or IME breakage. |
| Remote carets | Remote carets/selections are visible for text and code elements. |
| Code entry | Double-clicking a code element immediately focuses the code editor, ready to type. |
| Code split | In edit mode, a draggable divider resizes the code editor vs. the input/output/error panel; the split is per-user and never writes to the CRDT. |
| Errors | Transient DB/network errors are retried; only 4xx validation errors are terminal. |
| Security | No hardcoded admin email; revoked users lose the SSE stream within 60 s. |
| Build | `pnpm run typecheck`, tests, and production build pass. |

---

## 3. Phase 1 — Persistence and read amplification (P0)

### 1.1 Stop loading the full document for authorization

**Files:** `artifacts/api-server/src/lib/notebooks.ts`, `artifacts/api-server/src/routes/notebooks.ts`, `artifacts/api-server/src/routes/runs.ts`, `artifacts/api-server/src/routes/ai.ts`, `artifacts/api-server/src/routes/storage.ts`, `lib/db/src/schema/comata.ts`.

Current problem: `membership()` selects `{ notebook: notebooksTable, role }`, which includes `yjs_snapshot`. It is called by presence, listing, runs, AI, storage, and metadata routes. Presence can hit it ~28 times/second per user, so the server materializes the full document just to authorize a cursor ping.

Steps:

1. In `lib/db/src/schema/comata.ts` (or a new `lib/db/src/projections.ts`), export a metadata column set:
   ```ts
   export const notebookMetaColumns = {
     id: notebooksTable.id,
     ownerId: notebooksTable.ownerId,
     title: notebooksTable.title,
     kind: notebooksTable.kind,
     background: notebooksTable.background,
     allowViewerRuns: notebooksTable.allowViewerRuns,
     shareRole: notebooksTable.shareRole,
     shareToken: notebooksTable.shareToken,
     createdAt: notebooksTable.createdAt,
     updatedAt: notebooksTable.updatedAt,
   };
   ```
2. Change `membership()` to select only `notebookMetaColumns` plus `role`. Return a type that does not include `snapshot`.
3. Add an explicit `loadSnapshot(id)` helper that selects only `kind`, `yjs_snapshot`, and `role` when the document is genuinely needed.
4. Update callers:
   - `GET /notebooks`: select metadata only.
   - `GET /notebooks/:id`: metadata only.
   - `GET /notebooks/:id/events`: use metadata for membership, then keep the existing explicit snapshot query for the initial `snapshot` event.
   - `POST /notebooks/:id/presence`: metadata only.
   - `POST /runs`: metadata only; for a `VIEWER`, call `loadSnapshot` explicitly to read the code source.
   - `POST /ai/generate`: metadata only.
   - `POST /storage/uploads/request-url`: metadata only.
   - `GET /storage/objects/*path`: metadata only.
   - `PATCH /notebooks/:id`: metadata only.
5. Keep `persistUpdate` using its own locked query; it needs the snapshot.

**Acceptance:** `rg "notebooksTable" artifacts/api-server/src` shows no full-row select outside `persistUpdate` and the explicit snapshot loaders. A presence request no longer reads `yjs_snapshot` (verify with `EXPLAIN` or logging).

### 1.2 Validate only changed elements

**Files:** `artifacts/api-server/src/lib/notebooks.ts`.

Current problem: `validateDoc` iterates every element and runs `JSON.stringify(payload)` on each one for every 40 ms save. That is O(document) per keystroke batch.

Steps:

1. Keep `validateDoc` for creation and import.
2. Add `validateChangedElements(doc, changedElementIds, kind)`:
   - Validate global invariants: element count ≤ 5000, pages ≤ 300, page ids unique, presentation has at least one page, canvas elements have `pageId == null`.
   - Validate only the changed element ids: id match, kind, finite geometry, payload object, payload size, ink points.
3. In `persistUpdate`, collect changed element ids during `Y.applyUpdate`:
   - Attach a temporary `doc.on("afterTransaction", ...)` before applying; inspect `transaction.changedParentTypes`.
   - Map each changed `Y.Map` up its parent chain to the top-level `elements` entry.
   - Alternatively, wrap the apply in `doc.transact` and read `transaction.changedParentTypes`.
4. Pass those ids to `validateChangedElements`.
5. Add a unit test: a 1,000-element doc, one element changed, validation touches one element (instrument with a counter).

**Acceptance:** single-element update does not iterate all 1,000 elements. Add the test to the test runner added in Phase 8.

### 1.3 Append-only update log with compaction (target architecture)

**Files:** `lib/db/src/schema/comata.ts`, `artifacts/api-server/src/lib/notebooks.ts`, `artifacts/api-server/src/lib/realtime.ts`, `artifacts/api-server/src/routes/notebooks.ts`.

Current problem: every save decodes the full snapshot, re-encodes the full document, and writes the full row.

Steps:

1. Add table `comata_notebook_updates`:
   ```ts
   export const notebookUpdatesTable = pgTable("comata_notebook_updates", {
     id: bigserial("id", { mode: "number" }).primaryKey(),
     notebookId: text("notebook_id").notNull().references(() => notebooksTable.id, { onDelete: "cascade" }),
     seq: integer("seq").notNull(),
     update: text("update").notNull(), // base64 Yjs update
     userId: text("user_id").notNull(),
     clientId: text("client_id").notNull(),
     createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
   }, t => [uniqueIndex("comata_notebook_updates_nb_seq").on(t.notebookId, t.seq)]);
   ```
2. Add `snapshotSeq` to `comata_notebooks` (integer, default 0).
3. Rewrite `persistUpdate`:
   - `BEGIN`.
   - `SELECT kind, yjs_snapshot, snapshot_seq, role ... FOR UPDATE`.
   - Apply the update; validate changed elements.
   - Compute `nextSeq = snapshot_seq + 1` (or `max(seq)+1`).
   - Insert the update row.
   - Decide whether to compact:
     - If `nextSeq - snapshot_seq >= 50`, or the encoded snapshot is smaller than a threshold, re-encode the snapshot, set `snapshot_seq = nextSeq`, delete update rows `<= nextSeq`, and update `yjs_snapshot`.
     - Otherwise update only `updated_at`.
   - `pg_notify` with JSON: `{ id, seq: nextSeq, origin: instanceId }`.
   - `COMMIT`.
4. Add `loadDocFromStore(id)`:
   - Load `yjs_snapshot` and `snapshot_seq`.
   - Apply the snapshot.
   - Load update rows with `seq > snapshot_seq` ordered by `seq`, apply each.
   - Return the doc.
5. `GET /events` initial `snapshot` event: build `Y.encodeStateAsUpdate(loadDocFromStore(id))` once per connection. This is still one full payload per connect; that is acceptable.
6. NOTIFY listener:
   - Parse the JSON payload.
   - Skip if `origin === instanceId`.
   - Load the update row by `(notebookId, seq)`.
   - Broadcast the delta as `update`.
   - If the row is missing (compaction raced), fall back to a full snapshot.
7. Compaction job: optional background interval (e.g., every 60 s) that compacts notebooks with more than 200 pending updates.

**Migration:** `pnpm --filter @workspace/db run push`.

**Acceptance:** a single save writes one small update row and does not re-encode the full document. Add tests for merge, ordering, compaction, and missing-update fallback.

**Fallback if the update log is too large a change for one pass:** keep the snapshot table but (a) coalesce saves server-side per notebook to at most one every 150 ms, (b) validate only changed elements, and (c) document the remaining O(document) write in `docs/performance-audit.md`. Do not silently claim it is fixed.

### 1.4 Stop the metadata invalidation storm

**Files:** `artifacts/api-server/src/lib/realtime.ts`, `artifacts/comata/src/lib/notebook.ts`, `artifacts/comata/src/App.tsx`, `artifacts/comata/src/pages/editor.tsx`, `artifacts/comata/src/pages/notebooks.tsx`.

Current problem: `realtime.ts` broadcasts `metadata` on every document save; `notebook.ts` invalidates the active notebook query and the notebook list on every metadata event. React Query refetches active queries immediately.

Steps:

1. Remove the `metadata` broadcast from the NOTIFY listener. Document updates must not emit metadata.
2. Emit `metadata` only from real metadata mutations: `PATCH /notebooks/:id`, `DELETE /notebooks/:id`, and `POST /join` (if needed).
3. Client: keep the metadata listener for those explicit events, but do not invalidate on document updates.
4. Set `staleTime` on notebook queries (e.g., 30 s) and invalidate explicitly after mutations.

**Acceptance:** typing produces zero `GET /api/notebooks/:id` requests in the Network tab.

### 1.5 Fix duplicate and full-snapshot fan-out

**Files:** `artifacts/api-server/src/lib/realtime.ts`, `artifacts/api-server/src/routes/notebooks.ts`.

Current problem: the fast path broadcasts the delta, then the same instance's NOTIFY listener broadcasts the full snapshot too.

Steps:

1. Add `export const instanceId = randomUUID()` in `realtime.ts`.
2. Include `origin: instanceId` in every `pg_notify` payload.
3. In the listener, skip notifications whose `origin === instanceId`.
4. Broadcast only the delta from the update row to other instances.
5. Remove the full-snapshot broadcast from the listener; use it only as a fallback when the delta is unavailable.

**Acceptance:** same-instance clients receive one `update` event per save; a second API instance receives one delta.

### 1.6 Map errors correctly and retry transient failures

**Files:** `artifacts/api-server/src/routes/notebooks.ts`, `artifacts/comata/src/lib/notebook.ts`.

Current problem: any `persistUpdate` error without a status becomes `400`, and the client treats `400` as terminal.

Steps:

1. Define `ValidationError` (400), `LimitError` (413), and `AccessError` (403/404) with explicit statuses.
2. In `routes/notebooks.ts`, only set `400` for `ValidationError`; rethrow everything else.
3. In `notebook.ts`, treat only `[400, 401, 403, 404, 413]` as terminal; retry `5xx` with exponential backoff and a cap.
4. Keep the queued updates in memory while retrying.

**Acceptance:** simulate a DB failure; the client shows "offline" and retries instead of a permanent error.

---

## 4. Phase 2 — Transient gesture layer (P1)

**Files:** `artifacts/comata/src/components/board/Board.tsx`, `artifacts/comata/src/components/board/ElementView.tsx`, `artifacts/comata/src/lib/notebook.ts`.

Current problem: every `pointermove` during drag/resize/rotate/endpoint calls `nb.transact` and `patchElement`. This creates ~25 full-document saves per second and makes concurrent drags fight.

Steps:

1. Add local transient state in `Board`:
   ```ts
   const [transient, setTransient] = useState<Map<string, Partial<Pick<ComataElement, "x" | "y" | "w" | "h" | "rotation">>>>(new Map());
   ```
2. In `onPointerMove` for `drag`, `resize`, `rotate`, and `endpoint`, update `transient` only. Do not call `nb.patchElement`.
3. When rendering, merge transient values:
   ```ts
   const display = transient.has(el.id) ? { ...el, ...transient.get(el.id) } : el;
   ```
4. On pointer-up, commit once:
   ```ts
   nb.beginGesture();
   nb.transact(() => { /* final geometry for each id */ });
   nb.endGesture();
   setTransient(new Map());
   ```
5. Keep presence throttled separately.
6. Keep ink as-is: ink already commits on pointer-up.
7. Optional: add a transient peer-gesture channel to presence (e.g., `dragging: true` plus the transient box) so peers see live motion without persisting every frame. Render a ghost outline; do not write to the CRDT.

**Acceptance:**

- No `/updates` requests during a drag; exactly one on release.
- Undo treats the whole drag as one step.
- Two users dragging the same element do not make it oscillate; the last commit wins cleanly.
- Resize/rotate/line endpoint handles still work.
- Add a test that simulates pointer moves and asserts one CRDT transaction.

---

## 5. Phase 3 — Collaborative text (P1)

**Files:** `artifacts/comata/src/components/board/ElementView.tsx`, `artifacts/comata/src/components/board/CodeElement.tsx`, `artifacts/comata/src/lib/notebook.ts`, `artifacts/comata/src/components/board/board-context.tsx`, `artifacts/comata/src/components/board/Board.tsx`.

Current problem: `TextBody` uses a controlled `<textarea value={p.text}>`; remote updates re-render the value and move the caret to the end. `updateText` diffs against the CRDT and can delete a concurrent remote insert. IME composition is interrupted. There are no remote carets.

Steps:

1. Add selection awareness to the presence payload:
   ```ts
   type PeerSelection = { anchor: number; head: number; kind: "text" | "code" };
   ```
   Extend `Peer` and the presence POST body. Throttle it like cursor presence.
2. Text/sticky editor:
   - Replace the controlled textarea with a `Y.Text`-bound editor.
   - Option A (recommended): a small `useYText` hook that:
     - Holds a local string and selection.
     - Subscribes to `Y.Text` changes and applies the minimal diff.
     - Preserves the local caret when the change is remote.
     - Writes local edits as `Y.Text` insert/delete operations.
   - Option B: use an uncontrolled textarea and apply remote changes via a mirrored diff, preserving `selectionStart`/`selectionEnd`.
   - Do not use `value={p.text}` for the live editor.
3. Code editor:
   - Use `y-codemirror.next` if it is compatible with the installed CodeMirror 6 versions; otherwise write a small binding:
     - `Y.Text.observe` → `view.dispatch({ changes })`.
     - `view.updateListener` → `ytext.insert/delete`.
     - Guard against loops with a transaction origin.
   - Do not use the controlled `value={source}` prop for the live editor.
4. IME:
   - Do not write to the CRDT during `compositionstart`/`compositionupdate`.
   - Commit the composed text on `compositionend`.
5. Remote carets:
   - Code: use `view.coordsAtPos(peer.selection.head)` to render overlays.
   - Text: render a mirrored overlay or use the selection API to draw a caret.
6. Keep `updateText` for programmatic changes (import, paste, undo) but do not use it for live typing.
7. Preserve undo: local typing bursts merge; each committed gesture is a fresh entry; remote edits are never undone by local undo.

**Acceptance:**

- Two users type in the same text box; both texts survive; the caret does not jump to the end.
- IME composition works.
- Remote carets/selections are visible.
- No lost characters when a remote edit lands between keystrokes.
- `.comata` export/import still round-trips.

---

## 6. Phase 4 — Code element edit-entry, focus, and editor/output split (explicit request)

### 6.1 Root cause (verified)

- `Board.isInteractive()` (`Board.tsx:826-827`) returns false for `code`, `math`, and `custom` unless `enteredId === el.id` (or presenting, or the user cannot edit).
- `ElementView` therefore sets `pointerEvents: 'none'` on the wrapper (`ElementView.tsx:222`), so the code element cannot receive pointer events before entry.
- `Board.onDoubleClick()` (`Board.tsx:659-670`) sets `enteredId` for interactive kinds, but does not focus anything.
- `CodeElement` passes `editable={interactive && board.canEdit}` to CodeMirror (`CodeElement.tsx:36,138-147`), but never calls `view.focus()`.
- Result: the double-click is consumed by the viewport; the editor becomes editable *after* the click, unfocused. The user must click again, and if they hit the filename input, language select, or output pane, they may need several clicks.

### 6.2 Required behavior

- Double-click anywhere on a code element enters edit mode and immediately places the caret in the code editor, ready to type.
- If the double-click lands on the stdin/input area, activate the Input tab and focus the stdin textarea instead.
- The same immediate focus must happen when:
  - pressing Enter on a selected code element,
  - creating a new code element from the dock (`commitCreated(..., { enter: true })`).
- A single click still selects only; it must not enter edit mode.
- Viewers and present mode remain read-only; no editing focus.
- Escape exits edit mode and blurs the active editor.
- Clicking outside the element exits edit mode (existing behavior).

### 6.3 Implementation

1. Add a focus-request channel in `Board`:
   ```ts
   const [focusRequest, setFocusRequest] = useState<{
     id: string;
     target: "editor" | "stdin";
     token: number;
   } | null>(null);
   ```
2. In `onDoubleClick`, when `hit.kind` is `code`:
   ```ts
   setSelected([hit.id]);
   setEnteredId(hit.id);
   setFocusRequest({ id: hit.id, target: "editor", token: Date.now() });
   ```
   Determine `target`:
   - Compute the element's screen rect from `worldToScreen(cam, { x: hit.x, y: hit.y })` and `hit.w * cam.zoom`, `hit.h * cam.zoom`.
   - If the double-click point is in the bottom region (e.g., `y > rect.top + rect.height * 0.78`), use `"stdin"`.
   - Otherwise use `"editor"`.
3. In the keyboard Enter handler (`Board.tsx:752-755`), also set `focusRequest` for `code` elements with `target: "editor"`.
4. In `commitCreated` when `opts.enter` is true and the element is `code`, set `focusRequest` with `target: "editor"`.
5. Pass the request through `ElementView`:
   ```ts
   focusRequest?: { target: "editor" | "stdin"; token: number } | null;
   ```
   Only pass it to the matching element.
6. In `CodeElement`:
   - Obtain the `EditorView`:
     - Preferred: `onCreateEditor={(view) => { viewRef.current = view; }}` (available in `@uiw/react-codemirror` v4).
     - Fallback: use a scoped DOM ref and query `.cm-content` / `.cm-editor`.
   - Add `stdinRef` to the stdin `<textarea>`.
   - Add an effect:
     ```ts
     useEffect(() => {
       if (!editable || !focusRequest) return;
       const run = () => {
         if (focusRequest.target === "stdin") {
           setActiveTab("input");
           requestAnimationFrame(() => stdinRef.current?.focus());
         } else {
           const view = viewRef.current;
           if (!view) return;
           view.focus();
           view.dispatch({ selection: { anchor: view.state.doc.length } });
         }
       };
       requestAnimationFrame(run);
     }, [editable, focusRequest]);
     ```
   - If the `EditorView` is not ready on the first frame (lazy chunk still loading), retry with a short `setTimeout` or use `onCreateEditor` to focus when it mounts.
   - If you want the caret at the clicked position, pass `clientX`/`clientY` in the focus request and use:
     ```ts
     const rect = view.dom.getBoundingClientRect();
     const pos = view.posAtCoords({ x: clientX - rect.left, y: clientY - rect.top }) ?? view.state.doc.length;
     view.dispatch({ selection: { anchor: pos } });
     ```
7. Do not change the single-click behavior. Do not make code elements pointer-interactive before entry; the focus request is what removes the extra click.
8. Blur on exit:
   - When `enteredId` becomes null, call `(document.activeElement as HTMLElement | null)?.blur()`.
   - Escape already sets `enteredId` null; add the blur.
9. Apply the same pattern to `MathElement` (focus the expression input) and `CustomElement` (focus the iframe if possible) for consistency. This is optional but recommended.

### 6.4 Acceptance tests (manual + automated)

- Double-click a code element → caret is in CodeMirror immediately; type without any extra click.
- Double-click a code element while another code element is entered → switches and focuses the new one.
- Press Enter on a selected code element → focuses the editor.
- Create a new code element from the dock → focuses the editor.
- Double-click the stdin area → Input tab is active and the stdin textarea is focused.
- Single click → selects only; no focus.
- Escape → exits and blurs.
- Viewer/present mode → no editing focus.
- Text/sticky double-click still focuses the textarea.
- Add a component test if the repo has a DOM test setup; otherwise document the manual steps in `docs/performance-audit.md`.

### 6.5 Add a draggable split between the code editor and the input/output/error panel

**Goal:** while editing a code element, the user can drag a horizontal divider to make the code editor taller or the input/output/error panel taller. The adjustment must feel direct at any board zoom and any `uiScale`, and must not fight collaborators.

Current layout in `CodeElement.tsx`:

- Header (filename, language, scale buttons, Run).
- `.cm-host` with `min-h-0 flex-1 overflow-auto` (the CodeMirror editor).
- Optional disabled-reason line.
- Tab bar (`input` / `output` / `error`).
- Bottom panel: the stdin textarea or the output/error `<pre>`, currently capped with `min-h-[62px] max-h-[32%]`.

The fixed `max-h-[32%]` is what prevents resizing. Replace it with an explicit, user-controlled height.

#### Layout

1. Make the code element's root a flex column with a definite height (`h-full`). Keep the header, tab bar, and footer as `shrink-0`.
2. Give the editor a flexible height and the bottom section an explicit height:
   ```tsx
   <div className="cm-host min-h-0 overflow-auto" style={{ flex: "1 1 0%" }} />
   <div
     className="shrink-0 overflow-auto"
     style={{ height: bottomHeight }} // number of element-local px
   />
   ```
3. Insert a divider element between `.cm-host` and the tab bar:
   ```tsx
   <div
     role="separator"
     aria-orientation="horizontal"
     aria-label="Resize code editor and output panel"
     tabIndex={editable ? 0 : -1}
     onPointerDown={startSplitDrag}
     onKeyDown={onSplitKeyDown}
     onDoubleClick={() => setBottomHeight(DEFAULT_BOTTOM)}
     className="group relative h-2 shrink-0 cursor-row-resize touch-none select-none"
   >
     <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#1d2638]/15 group-hover:bg-[#ec5a3b]/60" />
   </div>
   ```
   Put the divider **above** the tab bar so the tabs and panel move together as the bottom section.
4. Hide the divider and restore the default layout for viewers (`!editable`): no drag, no keyboard adjustment.

#### Drag math (important: the element is transformed)

The code element is rendered inside a board that is scaled by `cam.zoom`, and the element itself applies `transform: scale(uiScale)`. A raw `clientY` delta is therefore not equal to an element-local pixel delta.

1. On pointer-down, capture the pointer on the divider:
   ```tsx
   (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
   ```
2. Measure the effective scale from the rendered box instead of trying to read the camera:
   ```tsx
   const root = rootRef.current!;
   const rect = root.getBoundingClientRect();
   const effectiveScale = rect.height / root.offsetHeight || 1;
   ```
   This works at any camera zoom and any `uiScale`.
3. Convert screen movement to local pixels:
   ```tsx
   const localDelta = (e.clientY - startY) / effectiveScale;
   ```
4. Dragging the divider **down** should shrink the editor and grow the bottom panel; dragging up should do the opposite. Clamp so neither side collapses:
   ```tsx
   const minEditor = 120;
   const minBottom = 80;
   const maxBottom = Math.max(minBottom, contentHeight - minEditor);
   const next = Math.min(maxBottom, Math.max(minBottom, startBottom - localDelta));
   ```
5. Store `bottomHeight` in element-local pixels (not a percentage), so it stays stable when the element is resized or the board zooms. Recompute the clamp against `contentHeight` (the root height minus header/tab-bar/footer) on each drag.
6. Call `e.preventDefault()` on pointer-down and pointer-move to avoid text selection and CodeMirror scroll interference.
7. Release the pointer capture on pointer-up/cancel.

#### State and persistence

- Keep `bottomHeight` as local component state (`useState`). Do **not** write it to the CRDT; two collaborators dragging the split must not fight, and `replit.md` says interaction state is per user.
- Initialize it from `localStorage` keyed by element id (e.g., `comata.codeSplit.<elId>`), and write on pointer-up only (not on every move). Wrap in `try/catch` because storage can be unavailable.
- Default to the current visual behavior (about 32% of the content height, minimum 80 px) so existing notebooks look unchanged.
- If the element is resized by the board, keep the split in local pixels but re-clamp it to the new content height.

#### Accessibility and polish

- `role="separator"`, `aria-orientation="horizontal"`, `tabIndex={0}` when editable.
- Arrow Up / Arrow Down move the divider by 8 px; Shift+Arrow moves by 32 px; Home/End jump to the min/max.
- Double-click resets to the default split.
- Add `data-testid={`code-split-${el.id}`}`.
- Keep the divider visually subtle (1 px line with a larger invisible hit area) so it does not add chrome.

#### Acceptance

- While editing a code element, dragging the divider changes the editor/bottom-panel split smoothly.
- The split is correct at 50%, 100%, and 200% board zoom and at `uiScale` values from 0.6 to 1.6.
- The split persists across re-entering the element and across reloads (via `localStorage`).
- No `/updates` requests and no CRDT writes occur while dragging the divider.
- Two collaborators can use different splits without affecting each other.
- Viewers see the default split and no divider.
- CodeMirror remains editable after the drag; focus is not lost.
- Keyboard arrows and double-click reset work.
- Add a component test if a DOM test setup exists; otherwise document the manual steps.

---

## 7. Phase 5 — Presence, rate limits, and SSE (P1/P2)

**Files:** `artifacts/api-server/src/lib/realtime.ts`, `artifacts/api-server/src/routes/notebooks.ts`, `artifacts/api-server/src/routes/runs.ts`, `artifacts/api-server/src/routes/ai.ts`, `infra/README.md`, `.replit`.

Steps:

1. Decide the deployment model:
   - If multi-instance, move presence and rate limits to a shared store (Postgres table with TTL, or Redis if available).
   - If single-instance, set the deployment target to a reserved VM and document that autoscale is not supported for collaboration.
2. Presence:
   - Store `{ notebookId, clientId, userId, name, color, x, y, pageId, selection, updatedAt }` in a shared table.
   - Expire rows older than 30 s.
   - Broadcast deltas (one peer) rather than the full peer list.
3. Rate limits:
   - Move run/AI/update limits to the shared store.
   - Keep the per-user in-flight lock in the shared store too.
4. SSE:
   - Check `res.write()` backpressure; if it returns false, skip or close slow clients.
   - Recheck membership every 30–60 s; close the stream on 403/404.
   - Do not emit an error state on the normal 10-minute close; use a rolling lifetime or a longer lifetime with heartbeat.
5. Access revocation:
   - When a member is removed or a notebook is deleted, broadcast `removed` and close the streams.
   - On the periodic recheck, close streams for users who no longer have access.

**Acceptance:**

- Two API instances show each other's cursors.
- Run/AI limits hold across instances.
- A revoked user is disconnected within 60 s.
- A slow client cannot grow server memory without bound.

---

## 8. Phase 6 — Security, config, and build cleanup (P1/P2)

### 8.1 Remove the hardcoded admin email

- Remove `ADMIN_EMAILS = "2217dks@gmail.com"` from `.replit` `[userenv.shared]`.
- Document that `ADMIN_EMAILS` must be set as a deployment secret.
- Confirm `.env.example` has an empty `ADMIN_EMAILS` and `.env` is ignored.

### 8.2 Build configuration

- `artifacts/comata/vite.config.ts`:
  - Default `PORT` to `5000` and `BASE_PATH` to `/` instead of throwing.
  - Gate `runtimeErrorOverlay()` on `process.env.NODE_ENV !== "production"`.
- `artifacts/comata/package.json`:
  - Move runtime dependencies (`react`, `react-dom`, `@clerk/react`, `@clerk/themes`, CodeMirror, `yjs`, `mathjs`, `three`, `katex`, `fflate`, `sql.js`, `wouter`, `@tanstack/react-query`, UI libraries, etc.) to `dependencies`.
  - Keep build-only tools (`vite`, `@vitejs/plugin-react`, `@replit/*`, `typescript`, `esbuild`) in `devDependencies`.
- `artifacts/comata/index.html`:
  - Replace the placeholder description/OG/Twitter text with real Comata copy.
  - Remove the unused Inter font request (the app uses Bricolage/Fraunces/JetBrains/Caveat).
- `.replit`: remove the unused `python-base-3.13` module if it is not needed.
- Decide whether `artifacts/mockup-sandbox` is still useful; remove it from the workspace if not.

### 8.3 Deployment documentation

- `infra/README.md` references `infra/oracle-piston/` and `infra/full-vps/` files that do not exist.
- Either:
  - Create the missing files (compose, Caddyfile, Dockerfiles, `install-runtimes.sh`, `.env.example`) and test them, or
  - Rewrite `infra/README.md` to describe only what exists and mark the rest as future work.
- Align the document-size constants:
  - Pick one limit (e.g., 10 MB binary / 15 MB base64) and use it consistently in `persistUpdate`, the OpenAPI schema, and the client error message.

### 8.4 Image upload hardening

- In `routes/storage.ts`, sniff magic bytes for PNG/JPEG/WebP/GIF before storing, in addition to the declared content type and SHA-256 check.

---

## 9. Phase 7 — Math rendering performance (P2)

**Files:** `artifacts/comata/src/components/board/MathElement.tsx`, `artifacts/comata/src/lib/math-engine.ts`, `artifacts/comata/src/lib/implicit-plot.ts`.

Current problem: `Plot2D` calls `c.fn({ ...scope, x })` once per pixel per render; `Plot3D` rebuilds geometry on every slider tick. `{ ...scope }` allocates a new object per sample.

Steps:

1. Avoid per-sample allocation:
   - Change `Compiled.fn` to accept `(scope, x, y, z)` or expose a mutable scope object.
   - Reuse one scope object per render and mutate `x`/`y`/`z`.
   - Ensure `mathjs` `evaluate` does not mutate the scope.
2. Throttle slider updates to `requestAnimationFrame`.
3. Downsample 2D sampling to device pixel ratio and cap the number of samples.
4. For 3D:
   - Reduce marching resolution during drag.
   - Debounce geometry rebuild.
   - Dispose old geometries/materials before replacing.
5. Keep the existing idle-render optimization (no perpetual RAF).

**Acceptance:** dragging a slider stays responsive on a 1,000-pixel-wide plot; no per-sample object allocation in the hot loop.

---

## 10. Phase 8 — Tests and CI (P1)

1. Add a `test` script to the workspace (root or per package). Prefer `vitest` for the frontend and `node:test` or `vitest` for the API.
2. Wire the existing tests:
   - `artifacts/comata/src/lib/notebook-performance.test.ts`
   - `artifacts/comata/src/lib/layer-order.test.ts`
   - `artifacts/comata/src/lib/math-engine.test.ts`
   - `artifacts/api-server/src/lib/widget-validation.test.ts`
3. Add new tests:
   - `membership()` does not select `yjs_snapshot`.
   - Incremental validation touches only changed elements.
   - Update log merge/ordering/compaction.
   - Metadata is not emitted on document updates.
   - Drag produces one CRDT transaction.
   - Code element focuses the editor on enter (component test or Playwright).
   - Text editing preserves caret and concurrent edits (component test).
4. Add a GitHub Actions (or equivalent) workflow:
   - `pnpm install --frozen-lockfile`
   - `pnpm run typecheck`
   - `pnpm test`
   - `pnpm --filter @workspace/comata run build` with `PORT=5000 BASE_PATH=/`.

**Acceptance:** `pnpm test` runs all tests; CI is green.

---

## 11. Manual QA script

Run with two browser profiles (or two users) on the same notebook:

1. **Typing:** type in a text element and a code element at the same time. Verify both texts survive, carets do not jump, and IME works.
2. **Drag:** drag an element. Verify no `/updates` requests until pointer-up; verify undo is one step.
3. **Concurrent drag:** both users drag the same element. Verify it does not oscillate.
4. **Code entry and split:** double-click a code element. Verify the caret is in the editor immediately; type without extra clicks. Repeat with Enter and with a newly created code element. Double-click the stdin area and verify focus. Drag the divider between the code editor and the input/output panel; verify both sides resize smoothly, the split survives re-entry/reload, and no `/updates` requests are sent during the drag.
5. **Network:** while typing, verify zero `GET /api/notebooks/:id` refetches and one `update` event per save.
6. **Presence:** verify cursors and avatars appear; verify they update at a reasonable rate.
7. **Revocation:** remove a collaborator. Verify their SSE stream closes within 60 s.
8. **Multi-instance:** if implemented, verify cursors and rate limits work across two instances.
9. **Viewer:** verify viewers cannot edit geometry or text; interactive elements still work per the spec.
10. **Present mode:** verify local playback, pen/highlighter sharing, and no editing for viewers.

---

## 12. Suggested commit sequence

1. `fix(api): project membership queries and stop loading snapshots`
2. `perf(api): validate only changed Yjs elements`
3. `perf(api): append-only update log with compaction`
4. `fix(realtime): stop metadata storm and duplicate broadcasts`
5. `fix(client): retry transient save failures`
6. `perf(board): transient gesture layer`
7. `feat(editor): Y.Text-bound text and code editing with remote carets`
8. `fix(code): focus editor immediately on enter and add a draggable editor/output split`
9. `feat(realtime): shared presence and rate limits` (or document single-instance)
10. `chore: remove hardcoded admin email and fix build config`
11. `perf(math): avoid per-sample allocation and throttle sliders`
12. `test: add runner, tests, and CI`

---

## 13. Verification commands

```sh
pnpm install
pnpm run typecheck
pnpm --filter @workspace/api-spec run codegen   # only if OpenAPI changed
pnpm --filter @workspace/db run push            # only if schema changed
pnpm --filter @workspace/comata run build       # PORT=5000 BASE_PATH=/
pnpm test
git diff --stat
```

---

## 14. What not to do

- Do not rewrite the app in a new framework or replace Yjs.
- Do not remove the row lock or make the client the source of truth.
- Do not change the `.comata` format without a migration.
- Do not weaken the widget sandbox or CSP.
- Do not put secrets in `VITE_*`.
- Do not log code input/output, tokens, or Clerk headers.
- Do not make ink click-selectable; it is intentionally click-immune.
- Do not enable rotation for code/math/custom.
- Do not break the demo route's local-only behavior.
- Do not add a new realtime vendor.
- Do not claim a performance fix without a test or a measured before/after.

---

## 15. Reporting back

After each phase, report:

- What changed and why.
- Files touched.
- Tests/commands run and their results.
- Any remaining limitation or follow-up.
- Before/after evidence for performance changes (timings, query counts, request counts).

If a phase is too risky to complete safely, stop and explain the trade-off instead of shipping a half-fix.
