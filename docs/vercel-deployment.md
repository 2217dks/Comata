# Deploying Comata on Vercel

The site is one Vercel project: the Vite frontend is served as static files,
and the Express API runs as a single Node function at `/api`. Vercel routes
`/api/*` to `api/index.mjs`; everything else falls back to `index.html`.

## Before deploying

1. **Database** — the production Supabase schema is already migrated. Use the
   Supabase **Session pooler** connection string for `SUPABASE_DATABASE_URL`.
   The API pins `search_path` on every connection, which is safest with the
   session pooler. Tune `DATABASE_POOL_MAX` to stay under your Supabase plan's
   connection limit.
2. **Image storage** — create a **private** Supabase Storage bucket named
   `comata` (or set `SUPABASE_STORAGE_BUCKET` to another name). Set a 10 MiB
   object size limit and allow only `image/png`, `image/jpeg`, `image/webp`,
   and `image/gif`. Uploads are content-addressed, so the bucket can stay
   private. Images already stored in Replit object storage are not copied
   automatically; re-upload them or copy the objects into the bucket at the
   same `uploads/<notebook>/<hash>` keys before switching.
3. **Clerk** — add the Vercel production and preview domains to Clerk's
   allowed origins. Do **not** set `VITE_CLERK_PROXY_URL`; Vercel uses Clerk's
   standard frontend API directly.
4. **Runner** — `RUNNER_DOMAIN` and `RUNNER_TOKEN` must point at the external
   Piston service. There is no local execution fallback.
5. **Liveblocks** — `LIVEBLOCKS_SECRET_KEY` is required; collaboration and
   presence are hosted there, not in the API process.

## Environment variables

Set these for Production (and Preview if you use preview deployments):

| Variable | Notes |
| --- | --- |
| `SUPABASE_DATABASE_URL` | Session pooler URI, port 5432 |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only; never expose to the browser |
| `SUPABASE_STORAGE_BUCKET` | Optional, defaults to `comata` |
| `CLERK_SECRET_KEY` | Server-only |
| `CLERK_PUBLISHABLE_KEY` | Server-side Clerk middleware |
| `VITE_CLERK_PUBLISHABLE_KEY` | Needed at build time too |
| `LIVEBLOCKS_SECRET_KEY` | Server-only |
| `ADMIN_EMAILS` | Comma-separated owner accounts |
| `GEMINI_API_KEY` | Server-only |
| `RUNNER_DOMAIN`, `RUNNER_TOKEN` | External Piston host |
| `COMATA_DB_SCHEMA` | `public` in Production, `comata_dev` in Preview |
| `DATABASE_POOL_MAX` | Optional; defaults to 3 on Vercel |

## Deploy

1. Push the repository to GitHub/GitLab/Bitbucket.
2. In Vercel, **Add New → Project** and import the repository.
3. Keep the root directory at the repository root. Vercel reads
   `vercel.json`, so the framework preset can stay **Other**; the build
   command and output directory are already set. The build also bundles the
   API into `api/index.mjs`; the committed copy is a placeholder.
4. Add the environment variables above, then deploy.
5. After the first deploy, verify `/api/healthz` returns
   `{"status":"ok"}` and sign-in works.

Vercel installs with pnpm because the repository has `pnpm-lock.yaml`. The
root `preinstall` script intentionally rejects npm/yarn installs.

## Vercel limits that affect this app

- **Request bodies are capped at 4.5 MB.** Very large `.comata` imports can
  exceed this when the initial Yjs update is uploaded. Normal notebooks are
  well below the limit.
- **Function responses are capped at 4.5 MB.** Images up to 4 MB are proxied
  through the API after validation; larger images (up to the 10 MiB upload
  limit) are served from a short-lived Supabase Storage URL.
- **Functions are short-lived.** The old 60-second limit-pruning interval does
  not run on Vercel. Quota rows stay bounded because each claim rewrites its
  own row, but expired rows are only removed when something calls
  `pruneLimits`.
- **No SSE.** The API's old stream endpoint already returns `410`; realtime
  collaboration goes through Liveblocks.
