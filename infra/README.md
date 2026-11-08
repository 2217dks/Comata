# Infrastructure

## What is configured in this repository

The app is deployed through Replit's managed artifact services, not through
checked-in container or VM manifests:

- `.replit` selects the `autoscale` deployment target.
- `artifacts/comata/.replit-artifact/artifact.toml` builds and serves the static
  Comata frontend at `/`.
- `artifacts/api-server/.replit-artifact/artifact.toml` builds and runs the API
  service under `/api`.
- Development and production use the same Supabase project through its shared
  Session pooler; development tables use `comata_dev`, production tables use
  `public`. Replit remains the app host, not the database host.
- App Storage continues to hold private image objects.

Both API environments require the server-only `SUPABASE_DATABASE_URL` Replit
Secret. Runtime code never falls back to Replit's managed `DATABASE_URL`.
Development and production choose isolated schemas automatically; the API's
search path contains only its selected schema so preview cannot resolve
production tables. Never put the connection string in source control or
frontend variables.

Autoscale is intentional. Presence, rate limits, and in-flight leases use shared
PostgreSQL state; do not replace them with process-local state or require a
single server.

There are no checked-in Dockerfiles, Compose files, Caddy configuration, VM
installation scripts, or Piston deployment manifests. The code runner is an
external service configured with the server-only `RUNNER_DOMAIN` and optional
`RUNNER_TOKEN`; `PISTON_RUNNER_URL` is a legacy fallback. This repository does
not provision or verify that external service.

Image upload bytes are sent directly to a private signed App Storage URL. The
API checks the actual object size, SHA-256, and PNG/JPEG/WebP/GIF signature on a
verification request and again before serving it; declared MIME types alone
are not trusted. Objects are capped at 10 MiB.

## Required configuration

Configure `ADMIN_EMAILS` as a Replit Secret in the deployment environment. It
is a comma-separated allowlist and must not be committed or exposed to browser
code. See `.env.example` for the intentionally empty local template.

Configure `SUPABASE_DATABASE_URL` as a server-side secret using Supabase's
shared Session pooler URI. It supports the persistent `LISTEN/NOTIFY` connection
used for collaboration and is reachable from IPv4-only environments. Do not use
the Transaction pooler for this API. Schema changes must target Supabase:

```sh
# Development schema
pnpm --filter @workspace/db run push:dev

# Production schema (review the diff before applying)
pnpm --filter @workspace/db run push:production
```

Each push command re-enables RLS and reapplies the deny-by-default grants after
Drizzle changes. Replit Publish does not apply schema changes to Supabase. Clerk
keys and App Storage settings continue to be provisioned by their managed
services. The API also requires a trusted external runner for code execution.
Do not add an unsandboxed local execution fallback.

All Comata tables in Supabase have row-level security enabled and grant no
access to the `anon` or `authenticated` roles. The API connects with the
server-side database role and does not use Supabase's browser Data API. Preserve
these restrictions when adding or changing tables.

## Local validation

Use the managed artifact workflows for the frontend and API. The repository's
CI runs the frozen pnpm install, full workspace typecheck, tests, and frontend
production build. It does not provision production databases, Clerk, App
Storage, or the external code runner.
