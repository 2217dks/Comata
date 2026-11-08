# Comata performance audit

Date: 2026-11-06. Scope: development preview, canvas rendering/editing, context
menus, math rendering, widget initialization, and production frontend bundle.
This is not a production load test or a device-wide FPS guarantee.

## Findings and fixes

| Priority | Finding | Change | Evidence |
| --- | --- | --- | --- |
| High | Every Yjs update serialized every element, replacing their React identities. | Cache projections by Y.Map; invalidate changed ancestors, including nested Y.Text/payload edits. | 1,000 elements, 100 single-element drag-style projections: 65.79 ms uncached vs 12.38 ms cached, 5.31× faster in this container. |
| High | Board context and inline callbacks invalidated memoized interactive elements during unrelated board updates. | Memoize context and text/height callbacks; stabilize generation callbacks. | Code inspection; unchanged element identity regression test. |
| High | An idle 3D graph continuously scheduled animation frames and drew the same scene. | Render on orbit changes, resize, theme and equation updates; release all scene resources on disposal. | No perpetual RAF remains in Plot3D. Idle scheduled render frames drop from one per display frame to zero; not an empirical GPU/FPS benchmark. |
| High | CodeMirror, math.js and three.js were in the initial app chunk, including blank notebooks and management pages. | Lazy-load code and math element components with local Suspense placeholders. | Production entry: 3,143.53 KB / 949.97 KB gzip before, 1,074.41 KB / 330.92 KB gzip after: approximately 65% less compressed entry JS. |
| High | Every generated iframe received a large bundled native toolkit even when unnecessary. | New widgets receive only the small trusted bridge. Load toolkit solely for legacy documents that explicitly use it. | Toolkit chunk is 2,585.91 KB / 770.97 KB gzip; it is not loaded or injected for new format widgets. Live provider output: 10,186 characters, no Comata dependency, ResizeObserver present. |
| High | Menu item component types were declared inside the parent render, causing remounts between pointer events; entrance motion also moved hit targets. | Stable module-level menu items; remove movement animation; retain pointer event isolation and add keyboard focus/navigation. | Source diagnosis and editor regression pass. |

## Correctness protections

- Projection tests check nested text changes, unchanged reference reuse, undo and deletion.
- Layer tests check nearest overlap, skipped disjoint elements, ties, rotation,
  negative dimensions, and absolute front/back. Gap insertion generally changes
  one element; tied/exhausted numeric stacks are normalized in one transaction.
- Widget API tests check that original intent, requested changes and repair errors
  remain separate. A failed update retains the last HTML instead of deleting it.
- New widget iframe policy remains opaque-origin and no-network. ResizeObserver
  and host resize events report actual content dimensions; canvas DPR is capped
  in the generation contract.
- Workspace typecheck and production build pass. Build has non-blocking existing
  sourcemap warnings in tooltip/dropdown wrappers and large lazy-chunk warnings.
- Desktop browser regression passed: duplicate created exactly one item, menus
  closed and keyboard activation worked, overlapping notes swapped visual order,
  an isolated element did not move on a relative step, and text edit/undo/redo
  survived reload without changing unrelated content. Signed-in AI revision UI
  was not browser-tested; its request separation and failure retention were
  verified by tests and implementation inspection.

## Reproduction

From artifacts/comata, bundle the Node tests using esbuild:

```sh
pnpm exec esbuild src/lib/notebook-performance.test.ts \
  --bundle --platform=node --format=esm \
  --define:import.meta.env.BASE_URL='"/"' \
  --outfile=/tmp/comata-projection-test.mjs
node --test /tmp/comata-projection-test.mjs
```

The benchmark warms both paths, changes one element per iteration, and includes
sorting and projection. It does not assert wall-clock timings on shared hardware.
Production bundle measurement:

```sh
PORT=5000 BASE_PATH=/ pnpm --filter @workspace/comata run build
```

## Collaborative editor manual checks

There is no DOM/component test setup in this workspace. Use this checklist for
the remaining full acceptance matrix; `docs/overhaul-verification.md` records
the focused signed-in text/code, focus, undo, and keyboard-split checks already
completed, plus the local composition-emulation check and its limitations:

1. Open the same notebook in two authenticated clients. Type into the same text
   and code elements at once; confirm both inserts survive and each local caret
   stays in place. Repeat with an IME composition and confirm remote edits do
   not interrupt the composition.
2. Confirm remote text and code selections show a caret and selected range.
3. Double-click a code element and type without another click. Repeat by
   selecting the element and pressing Enter, and by creating code from the dock.
   Double-click stdin and confirm the Input tab and textarea receive focus.
4. Confirm one click only selects, Escape exits and blurs, and viewer/present
   mode cannot edit code, text, or stdin.
5. Drag the code/output divider and use Arrow Up/Down, Shift+Arrow, Home/End,
   and double-click reset. Repeat at board zoom 50%, 100%, and 200%, and code
   `uiScale` values 0.6 and 1.6.
6. Confirm the split survives re-entry/reload in the same browser, differs
   between two browser profiles, and produces no notebook `/updates` requests.

## Remaining limits

- The code and math chunks are still substantial (287 KB and 331 KB gzip);
  notebooks containing both still download both. Lazy loading defers cost,
  rather than eliminating needed capabilities.
- All elements on the active surface remain mounted. Huge notebooks can still
  have high DOM/iframe costs; viewport virtualization needs a deliberate state
  retention design so offscreen code inputs and widget interaction state survive.
- Implicit plots remain bounded CPU work on the main thread. Worker-based
  sampling is a possible later improvement for many simultaneous surfaces.
- The synchronous local demo storage path and large shared HTML updates can still
  become expensive in extreme documents. No persistence batching or server-side
  collaboration behavior was changed in this audit.
- No production throughput, authenticated multi-session benchmark, mobile-device
  FPS trace or guarantee about arbitrary AI-generated programs is claimed.

## Math sampling and slider responsiveness

- Plot evaluation now reuses a per-expression mathjs scope rather than creating
  a fresh `{ ...scope, x, y, z }` object for every sample. A warmed Node
  microbenchmark for 20 × 2,000 samples measured 18.34 ms with per-sample
  copies and 16.81 ms with a reused scope (1.09× in that run). This is noisy
  microbenchmark evidence only; it does not establish browser or GPU latency.
- 2D sampling uses device pixels (DPR capped at 2), with at most 2,048 explicit
  samples and 60,000 implicit contour cells. Slider-driven 3D previews use
  `n=12` implicit marching / 32 explicit subdivisions; full detail is
  `n=26` / 64 subdivisions and is rebuilt 120 ms after input stops. These are
  deterministic sample-count bounds, not measured frame-time improvements.
- Three.js still draws only for controls, resize and data changes; no idle RAF
  loop was added. No browser slider trace or GPU performance measurement was
  run. The signed-in app UI is not covered by the automated tests.

### Remaining manual math/editor checks

1. On a 1,000-CSS-pixel plot, drag a slider continuously and confirm the value
   tracks input, with no more than one React update per animation frame.
2. In 3D, confirm the preview stays responsive during drag and the full-detail
   surface replaces it after the 120 ms quiet period; leave the graph idle and
   confirm it does not schedule continuous animation frames.
3. Repeat with implicit and explicit equations, high-DPI display scaling, and
   inside an opaque generated-widget frame.
4. Run the remaining authenticated editor checks listed above, especially
   OS-native IME, focus in viewer/present mode, and divider resizing at multiple
   zoom and `uiScale` values.

## Subsequent collaboration overhaul

See `docs/overhaul-verification.md` for the phased persistence and transient
geometry changes. Incremental validation visits 1 changed element instead of
1,000 in the regression fixture. Normal warm saves append deltas rather than
rewrite the full snapshot; compaction remains periodic full-document work.
The signed-in browser fixture observed zero metadata refetches while typing
and one save per completed drag. These are scoped observations, not production
throughput or frame-rate claims.
