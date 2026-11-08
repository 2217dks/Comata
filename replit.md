# Comata

A collaborative STEM teaching notebook: infinite canvases and presentation pages combine ink, code, mathematics, images, and generated interactive elements.

## Run & operate

- `pnpm --filter @workspace/comata run dev` — frontend, through the managed artifact workflow.
- `pnpm --filter @workspace/api-server run dev` — shared API, through its managed workflow.
- `pnpm run typecheck` — full workspace TypeScript check.
- `pnpm --filter @workspace/api-spec run codegen` — regenerate hooks and API validation.
- `pnpm --filter @workspace/db run push` — development schema changes only.
  Supabase production schema changes must be applied explicitly; Replit Publish
  does not migrate that external database.

## Product sources and precedence

The original specifications are in `attached_assets/`. Read IDEA for the vision, the numbered ADRs for settled decisions, and interaction-rules for pointer and presentation behavior.

**Newer ADRs and updated interaction rules override stale checklist entries.**
The later user correction list in `attached_assets/Pasted-1-Canvas-Interactions-Transformations-1-1-Arrow-Rotatio_1793961362394.txt` overrides conflicting original interaction rules: code, math and custom elements never rotate, and double-clicking empty canvas must not create a sticky note.
The newer `attached_assets/Improvements-and-fixes_1794076598346.md` requires phased changes with verification between phases. Its gesture rule overrides the original live-geometry syncing rule: drag/resize/rotate/endpoint previews are local; commit once on release.
In particular: no frames, no follow mode, presentation uses separate 1920×1080 page coordinate spaces, and present playback is local. Stdin and run results are private and ephemeral, not shared, stored, or exported.

The user approved adapting the services to this environment rather than keeping the original Supabase/Liveblocks/Better-Auth topology. The user later chose Supabase for the production PostgreSQL database while keeping the app hosted on Replit. This is not permission to reduce the specified notebook behavior.

## Stack & boundaries

- React + Vite frontend at `artifacts/comata`.
- Express API at `artifacts/api-server`, mounted at `/api`.
- Clerk handles identity and browser-cookie authentication; no local password/session implementation.
- Development uses Replit-managed PostgreSQL; the published API uses Supabase PostgreSQL through the shared Session pooler, selected by `COMATA_DATABASE_PROVIDER`. Drizzle holds notebook metadata, membership, allowlist, generated-library rows, asset metadata, and opaque base64 Yjs checkpoints plus ordered deltas. Never model element geometry in SQL.
- Yjs is element/page state truth. Authenticated SSE receives updates/presence; POST merges changes. Postgres row locks serialize saves. Read the checkpoint AND delta tail for complete document state. LISTEN/NOTIFY sends origin/sequence notices; document updates must not emit metadata or duplicate same-instance broadcasts.
- App Storage holds image bytes; database rows contain notebook-scoped content hashes and object paths. Upload directly to signed URLs, not through the API.
- CodeMirror handles source editing; math.js/KaTeX/Canvas2D/three.js handle mathematics.
- `.comata` is a ZIP with `manifest.json`, `doc.yjs`, `notebook.db` (real SQLite structured payload tables), and content-hashed image assets.
- Generated HTML runs in an opaque-origin, no-network sandbox. Interaction state is per user.

## Configuration

- Auth keys and storage settings are provisioned by their managed services.
- `SUPABASE_DATABASE_URL` is a server-only secret. Production selects it only
  when `COMATA_DATABASE_PROVIDER=supabase`; development defaults to Replit's
  `DATABASE_URL`. Use Supabase Session pooler mode because the API holds a
  PostgreSQL `LISTEN/NOTIFY` connection.
- `GEMINI_API_KEY` is a server-only user-provided secret for AI Create.
- `ADMIN_EMAILS` is an owner-configured comma-separated deployment secret. Never hardcode personal email addresses or grant the first random registrant admin access. Admins may manage the deny-by-default AI allowlist.
- `RUNNER_DOMAIN` points to the trusted external Piston host (bare domain, HTTPS URL, or `/api/v2` base URL). `RUNNER_TOKEN` is sent server-side as `X-Runner-Token` on discovery and execution requests; never expose it to the browser. `PISTON_RUNNER_URL` remains a legacy fallback. There is deliberately no unsandboxed local execution fallback.
- Code runs are synchronous, limited to one in-flight run per account and five per minute. Runner caps: 10 seconds and 512 MB. AI generation is limited to one in-flight request and 20/hour/account.
- Collaboration supports multiple API instances. Presence, sliding quotas and fenced run/AI leases are shared through PostgreSQL. Presence expires after 30 seconds with 10-second renewal; updates are limited to 1,800 requests/minute/account. Keep provider deadlines shorter than their leases (60 seconds run / 180 seconds AI). `COMATA_DB_TEST=1 pnpm test` runs disposable development-only persistence and two-process coordination fixtures.

## Development conventions

- OpenAPI is the HTTP contract; regenerate after changes. Do not hand-edit generated hooks.
- Web requests use same-origin cookies, not manually managed Bearer tokens.
- The public home is an explicitly local interactive demo. Signed-in users use persisted notebooks; do not confuse demo persistence with shared notebook storage.
- API logging uses pino and must never include code input/output, API credentials, or SDK request headers.
- Custom iframe CSP must be injected before widget content, with `sandbox="allow-scripts"` and no `allow-same-origin`.
- New generated widgets use only base HTML, CSS and vanilla JavaScript, with no toolkit or library globals. The legacy toolkit is loaded only for older documents that explicitly use it. Never expose auth, notebook state or server execution to the frame.
- Widget creation prompts are permanent intent. Keep requested changes and runtime repair errors separate; revise current HTML, preserve the last working HTML on failure, and never overwrite the creation prompt.
- Layer steps cross only the nearest overlapping bounding box on the active surface, preserving other elements' relative order. Front/back are absolute within that surface.
- The three editor system modules `lib/notebook.ts`, `lib/format.ts`, and `lib/uploads.ts` are shared entry points for synchronization, portability, and images.

## Verification boundaries

The initial build does not include end-to-end or code-review testing. Signed-in collaboration and provider-dependent flows require subsequent authenticated verification. A missing external runner must be shown honestly in the UI, not replaced by fabricated output.
