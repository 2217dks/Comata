# Infrastructure

## What is configured in this repository

The app is deployed through Replit's managed artifact services, not through
checked-in container or VM manifests:

- `.replit` selects the `autoscale` deployment target.
- `artifacts/comata/.replit-artifact/artifact.toml` builds and serves the static
  Comata frontend at `/`.
- `artifacts/api-server/.replit-artifact/artifact.toml` builds and runs the API
  service under `/api`.
- PostgreSQL stores notebook metadata and shared collaboration coordination.
  App Storage holds private image objects.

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

## Required managed configuration

Configure `ADMIN_EMAILS` as a Replit Secret in the deployment environment. It
is a comma-separated allowlist and must not be committed or exposed to browser
code. See `.env.example` for the intentionally empty local template.

Clerk keys, database access, and App Storage settings are provisioned by their
managed services. The API also requires a trusted external runner for code
execution. Do not add an unsandboxed local execution fallback.

## Local validation

Use the managed artifact workflows for the frontend and API. The repository's
CI runs the frozen pnpm install, full workspace typecheck, tests, and frontend
production build. It does not provision production databases, Clerk, App
Storage, or the external code runner.
