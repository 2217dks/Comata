# Collaboration overhaul verification

## Phase 1: persistence and read amplification

- Authorization/list/share/metadata queries explicitly project metadata; snapshots
  are read only by the document loader (including viewer execution).
- Additive development schema: snapshot sequence, update sequence, byte bound,
  and ordered append-only deltas. Existing snapshot format is unchanged.
- A row lock still serializes authoritative saves. A four-document cache is
  checked against the locked database sequence; a stale cache is rebuilt.
- Normal warm saves append one delta and update small metadata columns. They
  neither decode nor re-encode the whole document. Compaction checkpoints every
  50 deltas, on first legacy save, or at the document byte bound.
- Joining clients use one SQL statement for a consistent snapshot plus tail.
  Cross-instance notices contain sequence/origin, not document bytes; a missing
  compacted delta falls back to a reconstructed full update.
- Document changes never emit metadata. Explicit metadata/delete changes do.
  Own-instance notices are ignored to prevent duplicate delivery.
- Transient saves retry with 1–30 second exponential backoff; terminal 4xx stop
  retries without discarding queued updates. The original client accidentally
  rescheduled terminal failures in `finally`; this is now guarded too.

### Evidence

- `pnpm run typecheck`: passed.
- `COMATA_DB_TEST=1 pnpm test`: passed all tests, including the new isolated
  development DB fixture. Its own notebook is deleted afterward.
- Incremental validation regression: exactly 1 validator invocation for a
  nested text change in a 1,000-element notebook (previous path visited 1,000).
- DB regression: 52 ordered saves, checkpoint compaction, remaining tail,
  cache-free reload, membership projection, compacted-notice fallback, denied
  nonmember save; passed.
- No per-keystroke wall-clock, production throughput or browser network counts
  have been measured yet. The counts above are algorithmic/test observations.

### Limits

Cold cache reads, SSE joins, page topology changes and compaction still perform
document-wide work. Authorization does not. Cache memory is bounded by document
count, not measured heap size. The byte counter is conservative between
checkpoints and compacts early before rejecting an actually oversized document.
Production schema is applied by Publish, not by app startup.

## Phase 2: transient geometry

- Drag, group resize, rotation and line endpoints update a local geometry map.
  Rendering and selection handles merge this preview over live projections.
  Pointer-up commits one transaction with separate undo capture boundaries.
- Escape/pointer-cancel drop the preview with no restoring write. A remote
  deletion cannot be recreated by a geometry commit. Endpoint gestures retain
  their original opposite anchor even while remote geometry arrives.
- Ink behavior remains pointer-up commit. Text auto-height ignores in-progress
  geometry previews so resize does not accidentally save during pointermove.
- Files: Board.tsx, geometry-preview.ts and its test.
- `pnpm --filter @workspace/comata run typecheck`: passed.
- Regression: 100 simulated previews emit zero Yjs updates; release emits one,
  adds one undo entry, and undo restores the original geometry.
- Browser network/selection behavior is reserved for the final browser pass.

## Signed-in browser check for Phases 1–2

Programmatic Clerk test identity; a unique disposable notebook was created and
deleted after verification. No existing user notebook was edited.

- Create → type → drag → undo → redo → reload: passed.
- Five saves across the fixture: creation, typing, drag, undo, redo.
- Exactly one POST for the completed multi-point drag.
- Zero metadata GETs during typing/drag (initial load and reload each had one).
- Undo restored original geometry and retained text. Redo and reload retained
  the moved geometry, element identity, and text.
- Exact SSE event count, requests during pointer-held time, intermediate visual
  smoothness, resize, and Escape-cancel were not established by this browser run.
  The tester's overall verdict was therefore "unable" for the full requested
  matrix, not a claim that those unchecked behaviors passed.

Production build passed: initial entry 331.08 KB gzip, with code/math still lazy.
Existing sourcemap and large-lazy-chunk warnings remain nonblocking.

## Phases 3–4 implementation and verification

- Text and sticky editors now use an uncontrolled textarea that observes nested
  `Y.Text` deltas, maps remote insert/delete operations into the DOM, and keeps
  the local selection instead of replacing the live value on every React render.
  Composition edits are withheld from Yjs until `compositionend`; text undo is
  routed through the local Yjs undo manager.
- CodeMirror now initializes from nested `Y.Text` and applies Yjs deltas as
  annotated editor transactions. Local editor transactions write only their
  changed ranges to Y.Text. Remote transactions are excluded from CodeMirror
  history. Code composition is buffered until the native composition ends,
  with remote changes deferred and merged using original character identities
  and a relative insertion anchor. Replacements delete only original CRDT
  identities, retaining a peer insertion even inside the replaced selection;
  the identity scan is limited to the edited text, never the whole document.
  Presence carries an optional element-bound selection, and remote
  text/code selections render as caret and range overlays.
- Regression coverage: concurrent inserts from two Y.Doc replicas converge
  without losing either insert; local undo removes only the local operation;
  text delta/caret transforms, relative composition anchors with remote inserts,
  two-document selection replacement/composition with an interior peer insert,
  peer deletion, cancelled-composition caret retention, selection request
  validation, and split sizing math pass. The tests use `pnpm test`.
- Code entry uses tokenized focus requests for double-click, Enter, and
  creation. Double-clicking the input area activates and focuses stdin. The
  editor/output divider is keyboard accessible, localStorage-backed per
  element, scaled using its rendered bounds, and never writes split state to
  Yjs.
- `pnpm run typecheck` and `pnpm test` passed. The production frontend build
  passed with `PORT=5173 BASE_PATH=/ pnpm --filter @workspace/comata run build`.
  CodeMirror remains a lazy chunk. Existing sourcemap and large-chunk warnings
  remain.
- The public local demo rendered after restarting both services, with no fresh
  application error in the captured browser console.

### Authenticated editor checks

Two independent browser contexts signed in through the supported programmatic
Clerk flow as one disposable test identity. Only uniquely titled test notebooks
were used, and authenticated deletion/list checks confirmed cleanup.

- Interleaved edits to the same code source converged in both clients. Local
  code undo removed the local edit while retaining the peer's edit.
- Interleaved edits to the same text box converged to `A-seed-B`. After a remote
  prefix insertion, the other client's caret advanced from 4 to 6 rather than
  jumping to the end. Local undo retained the peer prefix (`A-seed`).
- A remote text range highlight and collaborator caret were verified visually.
  Code collaborator presence was visible; the code range decoration was not
  conclusively identified by the tester.
- Double-click code entry, selected-code Enter entry, and stdin double-click
  focus passed. Creation focus initially exposed a readiness race; consuming
  the focus token only after successful focus fixed it, and the existing tester
  confirmed focus after lazy editor readiness without another click.
- Divider ArrowUp/Down changed both its accessible value and localStorage by
  8 px without changing element bounds. The observed update-resource count
  stayed unchanged across those keys; this was not a method-specific POST
  assertion. Reload restoration and the full pointer/zoom/uiScale matrix were
  not browser-verified.
- The hosted test browser reparented native selects into `bb-customSelect`
  wrappers, causing React `removeChild` failures when those controls unmounted.
  This did not reproduce in ordinary local Chromium. Isolated API-seeded
  fixtures allowed the editor checks to finish without modifying app DOM or
  suppressing exceptions. The initial text seed was malformed in transit; a
  locally round-tripped fixture passed.
- Local Chromium CDP composition emulation passed for both text and code:
  Y.Text stayed `base` while the DOM composed `baseに`; a simulated remote-origin
  Yjs prefix transaction during composition was retained; committing `日本`
  produced `remote:base日本` in both DOM and Y.Text. Composition start/update
  and input were trusted browser events, but CDP's final compositionend reported
  untrusted. This is not an OS-native IME or two-authenticated-client IME claim.
  Actual simultaneous insert merging is also covered by the two-Y.Doc test;
  the browser edits above were interleaved, not simultaneous.

## Remaining attachment scope

Phases 1–4 are implemented, with verification and explicit browser coverage
limits documented above.

- Phase 5: shared presence/rate limits/in-flight locks and multi-instance QA.
  Backpressure, periodic membership checks and graceful stream rollover were
  included with Phase 1, but do not constitute completed Phase 5.
- Phase 6: configuration/admin-secret cleanup, build/dependency/SEO cleanup,
  infrastructure documentation, aligned limits and image magic-byte checks.
- Phase 7: allocation-free math sampling and throttled geometry/slider work.
- Phase 8: remaining collaborative editor tests and CI. The root test runner
  and initial persistence/gesture regressions were added early so Phases 1–2
  could be verified rather than waiting until the end.

The remaining acceptance matrix should include OS-native IME input, code-range
decoration visibility, pointer split resizing/restoration at multiple scales,
and viewer/present focus guards. Do not report the full collaboration or
security acceptance matrix as complete.
