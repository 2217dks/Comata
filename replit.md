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

The user approved adapting the services to this environment rather than keeping the original Supabase/Liveblocks/Better-Auth topology. The user chose Supabase for all PostgreSQL storage while keeping the app hosted on Replit. Supabase Free is limited to one project, so development and production are isolated by PostgreSQL schema (`comata_dev` and `public`) within that project. This is not permission to reduce the specified notebook behavior.

## Stack & boundaries

- React + Vite frontend at `artifacts/comata`.
- Express API at `artifacts/api-server`, mounted at `/api`.
- Clerk handles identity and browser-cookie authentication; no local password/session implementation.
- Development and production use the same Supabase project but isolated PostgreSQL schemas: development uses `comata_dev`, production uses `public`. Never connect app code or schema tools to Replit PostgreSQL. Drizzle holds notebook metadata, membership, allowlist, generated-library rows, asset metadata, and opaque base64 Yjs checkpoints plus ordered deltas. Never model element geometry in SQL.
- Yjs is element/page state truth. Liveblocks rooms carry realtime document updates and presence; server-issued access tokens require current Clerk notebook membership and grant only that private room. Supabase stores notebook metadata and periodic validated Yjs checkpoints (about every 10 seconds while editing); execution reads the live Yjs document. Seed legacy database documents into Liveblocks with missing CRDT operations only. Keep the Liveblocks secret on the API server; never use a public room or fall back to the retired SSE transport.
- App Storage holds image bytes; database rows contain notebook-scoped content hashes and object paths. Upload directly to signed URLs, not through the API.
- CodeMirror handles source editing; math.js/KaTeX/Canvas2D/three.js handle mathematics.
- `.comata` is a ZIP with `manifest.json`, `doc.yjs`, `notebook.db` (real SQLite structured payload tables), and content-hashed image assets.
- Generated HTML runs in an opaque-origin, no-network sandbox. Interaction state is per user.

## Configuration

- Auth keys and storage settings are provisioned by their managed services.
- `SUPABASE_DATABASE_URL` is a server-only secret used by API and schema tools
  in both environments. Development uses `comata_dev`; production uses
  `public`. The app's database pool restricts `search_path` to the selected
  schema so preview requests cannot fall through to production tables.
- `LIVEBLOCKS_SECRET_KEY` is required in the development and production API
  environments. Realtime collaboration content and presence are hosted by
  Liveblocks; PostgreSQL retains validated checkpoints and notebook metadata.
- `GEMINI_API_KEY` is a server-only user-provided secret for AI Create.
- `ADMIN_EMAILS` is an owner-configured comma-separated deployment secret. Never hardcode personal email addresses or grant the first random registrant admin access. AI generation stays limited to admins and the allowlist by default; admins may enable persisted global access for all signed-in users. Enforce access on the server and preserve per-account quotas.
- `RUNNER_DOMAIN` points to the trusted external Piston host (bare domain, HTTPS URL, or `/api/v2` base URL). `RUNNER_TOKEN` is sent server-side as `X-Runner-Token` on discovery and execution requests; never expose it to the browser. `PISTON_RUNNER_URL` remains a legacy fallback. There is deliberately no unsandboxed local execution fallback.
- Code runs are synchronous, limited to one in-flight run per account and five per minute. Runner caps: 10 seconds and 512 MB. AI generation is limited to one in-flight request and 20/hour/account.
- Collaboration and presence use Liveblocks across autoscaled API instances; do not add process-local collaboration state. Sliding quotas and fenced run/AI leases remain shared through PostgreSQL. Keep provider deadlines shorter than their leases (60 seconds run / 180 seconds AI). `COMATA_DB_TEST=1 pnpm test` runs disposable development-only persistence and two-process coordination fixtures.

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
