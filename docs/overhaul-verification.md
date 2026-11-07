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

## Remaining attachment scope

This delivery completes Phases 1–2, not the whole attachment.

- Phase 3: live Y.Text bindings, IME/caret preservation, remote text/code carets.
- Phase 4: immediate code/stdin edit-entry focus and per-user persisted split.
- Phase 5: shared presence/rate limits/in-flight locks and multi-instance QA.
  Backpressure, periodic membership checks and graceful stream rollover were
  included with Phase 1, but do not constitute completed Phase 5.
- Phase 6: configuration/admin-secret cleanup, build/dependency/SEO cleanup,
  infrastructure documentation, aligned limits and image magic-byte checks.
- Phase 7: allocation-free math sampling and throttled geometry/slider work.
- Phase 8: remaining collaborative editor tests and CI. The root test runner
  and initial persistence/gesture regressions were added early so Phases 1–2
  could be verified rather than waiting until the end.

The next change should be the collaborative editor binding, verified separately
with concurrent editing and IME before the code-focus/split phase. Do not report
the full collaboration or security acceptance matrix as complete.
