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

Phases 1–5 are implemented, with verification and explicit browser coverage
limits documented above.

- Phase 5 verification and its test boundaries are recorded below.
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

## Phase 5: shared collaboration coordination

- Autoscale remains supported. PostgreSQL holds ephemeral presence and account
  limits; no single-server deployment restriction or production migration script
  was added. Only the two additive development tables were pushed.
- Presence has a 30-second TTL and a 10-second socket-owned renewal. Queries
  exclude expired rows immediately; a 10-second cleanup sweep sends departures.
  Initial streams receive one peer array; subsequent `peer` events contain only
  `{ userId, clientId, peer }`, with `peer: null` for departures. Cursor POSTs
  can land on any instance. Updates/departures and their notifications commit
  atomically. NOTIFY contains identifiers, not peer payloads.
- Connection tokens fence disconnect cleanup and renewal, so an old socket
  cannot remove a reconnected tab. Eight presence rows per notebook/account are
  admitted across servers; evicted sockets stop at their next renewal. Cursor
  updates are shared-store throttled to 35 ms, and notification reads coalesce
  bursts instead of accumulating one promise per movement.
- Sliding quotas are account-wide across notebooks and instances: five runs per
  minute, 20 generations per hour, and 1,800 update requests per minute. Update
  quota allows the editor's 40-ms batching plus bursts. Saves retain their queued
  changes on 429 and honor Retry-After. Authorization and existing document row
  locks remain in place.
- Run and AI scopes each have one shared, token-fenced lease per account. Run
  discovery reserves without consuming quota when offline. Lease durations are
  60 seconds for runs (5-second discovery / 25-second execution deadline), and
  180 seconds for AI (120-second shared generation deadline). Abandoned leases
  expire; a stale finally cannot release a newer lease. Idle quota rows are
  pruned after two hours.
- Existing SSE backpressure, 30-second membership checks and graceful rollover
  remain. Presence renewal also rejects removed members. Notebook deletion sends
  `removed` to all instances. A listener failure requests client rehydration,
  because PostgreSQL notifications are not durable. New streams are rejected
  with 503 until LISTEN is ready, including initial startup and recovery gaps.
  Failed LISTEN attempts release their acquired connections.

### Verification

- `pnpm run typecheck`: passed.
- `pnpm --filter @workspace/api-spec run codegen`: passed after documenting
  peer deltas and shared limit responses.
- `COMATA_DB_TEST=1 pnpm test`: passed, including previous persistence, geometry,
  text binding and validation regressions.
- The new opt-in collaboration integration test starts two independent Node API
  processes, each loading the real Express application and its own PostgreSQL
  notification listener. Anonymous notebook requests return 401 on both, and
  cross-origin writes return 403.
- Its IPC fixture driver invokes the same membership, subscription, presence and
  quota modules used by the routes. Verified: initial peers across instances;
  single-peer cursor/page/selection deltas when a POST reaches the other worker;
  one winner among 12 simultaneous run claims; AI lease exclusion; five-run and
  20-generation shared quotas; shared update limit and rolling-window recovery;
  offline quota preservation; expired-lease recovery and stale-release fencing;
  eight-tab shared admission; replacement-client disconnect fencing; 30-second
  presence expiry and departure; cross-instance notebook deletion.
- Removing a live fixture membership emitted `removed` and closed its stream at
  the next 10-second renewal, within the required 60 seconds.
- Deterministic response doubles simulate `write() === false`: the stream closes
  on its first buffered write and receives no further writes during 100 local
  broadcasts. This checks the application bound, not OS socket-buffer behavior
  or a production memory/load benchmark.
- Only uniquely named development fixtures are created, then deleted. No runner
  or AI provider requests are made. This is not an authenticated two-browser UI
  test or an HTTP-level success-path provider test; the signed-in peer display
  and provider UI were not browser-verified in this phase.
- Startup/recovery regression: both fixture APIs now start HTTP before LISTEN,
  matching production. One worker holds LISTEN behind a test gate; stream
  admission is rejected while another worker saves. After the gate opens, a new
  subscription's snapshot contains that save. The test then disconnects the
  listener, injects one failed LISTEN retry and verifies connection release,
  rejects gap subscriptions, saves through the other worker during the gap,
  and verifies the recovered snapshot plus subsequent live cross-process
  updates. Fault injection exists only in the test driver.

## Phases 6–8: security, math responsiveness, and automated checks

### Phase 6 — configuration and upload checks

- The owner supplied `ADMIN_EMAILS` through the secure secret flow before the
  plaintext `.replit` setting was removed. The secret is configured; its value
  is not recorded here. `.env.example` leaves the value blank and `.env` is
  ignored. The unused local Python module was removed; code still runs only
  through the configured external runner.
- Vite now defaults to port `5000` and base path `/`; the runtime error overlay
  is omitted in production. Comata runtime imports are in `dependencies`,
  build tools and type packages are in `devDependencies`, SEO copy is real, and
  the unused Inter request is gone.
- Infrastructure docs now describe the actual managed autoscale frontend/API,
  shared PostgreSQL coordination, private App Storage and external runner.
  There are no checked-in Docker/Compose/Caddy or runner provisioning files.
  The registered Canvas/mockup artifact was retained.
- Notebook updates are limited to 10 MiB of decoded binary Yjs data; OpenAPI
  permits the corresponding maximum 13,981,016 base64 characters. Image
  requests and `.comata` image assets use the same inclusive 10 MiB binary
  limit. The API checks actual streamed size, SHA-256 and PNG/JPEG/WebP/GIF
  signatures on upload verification and again before serving private objects.
- Verification: OpenAPI codegen, root typecheck, tests and frontend production
  build passed. Unit tests covered all four image signatures, MIME mismatch,
  hash mismatch, the exact limit and the generated OpenAPI upload limit.

### Phase 7 — math sampling

- Each compiled expression keeps a reusable mathjs evaluation scope; plotted
  coordinates and slider values are copied into it without allocating a new
  scope object per sample. A test confirms evaluations do not mutate the caller
  scope, and constants remain available to direct compiled-expression calls.
- 2D explicit plots sample device pixels with DPR capped at 2 and at most 2,048
  points. Implicit 2D contours cap their grid at 60,000 cells. Slider changes
  coalesce to one state update per animation frame. During 3D slider adjustment,
  implicit marching uses `n=12` (2,197 grid points) instead of `n=26`
  (19,683); explicit surfaces use 32 instead of 64 subdivisions. A full-detail
  rebuild is debounced by 120 ms after input stops. 3D still renders on actual
  control/resize/data changes, not an idle animation loop.
- Measurement: a warmed Node microbenchmark ran 20 renders × 2,000 expression
  samples. In the recorded run, per-sample scope copies took 18.34 ms and a
  reused scope took 16.81 ms (1.09×). This is a small, noisy microbenchmark,
  not a browser latency, GPU, FPS, or device-wide guarantee. The deterministic
  reductions above are sample/grid counts, not measured frame-time gains.

### Phase 8 — tests and CI

- `pnpm test` includes editor concurrency/undo for both `payload.text` and
  `payload.source`, same-instance update/metadata notice deduplication, gesture
  cancel behavior, image byte validation, responsive-sampling limits, and the
  existing persistence, geometry, code-split, ordering and widget tests.
- CI runs a frozen pnpm install, full workspace typecheck, tests, API production
  build and frontend production build.
- Final local checks passed: frozen install, `pnpm run typecheck`, `pnpm test`,
  `pnpm --filter @workspace/api-server run build`, and
  `PORT=5000 BASE_PATH=/ pnpm --filter @workspace/comata run build`.
- The current root test run had 45 passing tests and 2 skipped database
  integration tests (`COMATA_DB_TEST` was not enabled). The production frontend
  build retains existing non-blocking sourcemap and large-chunk warnings.
- No DOM test harness is installed. The 1,000-pixel slider interaction, native
  IME, authenticated editor focus, and live 3D quality transition were not
  browser-tested in this phase; use the manual checklist in
  `docs/performance-audit.md`.
