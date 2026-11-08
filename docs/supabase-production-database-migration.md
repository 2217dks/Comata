# Supabase production database migration

## Current routing

Comata remains hosted on Replit. All application database operations use
Supabase through the server-only `SUPABASE_DATABASE_URL`; app code and schema
tools do not use Replit's managed `DATABASE_URL`. Because the Supabase Free
plan allows one project, development tables live in the isolated `comata_dev`
schema and production tables stay in `public`. Each API process pins its
PostgreSQL `search_path` to its selected schema and never falls back to another
schema. The frontend never receives the connection string.

Use the Supabase shared **Session pooler** URI. The API uses PostgreSQL
transactions, advisory locking, and `LISTEN/NOTIFY` for supporting features,
so Transaction pooler mode is not compatible. The published API remains
autoscale-capable; collaboration state, quotas, and run leases stay in
PostgreSQL.

## Migration record

- The Replit production source was read-only during export.
- The Supabase target was confirmed to have no public tables before setup.
- The current Drizzle schema was created in production `public`.
- All rows from the five legacy production tables were imported in one
  transaction: 2 notebooks, 2 memberships, 7 generated elements, 1 asset
  metadata row, and 0 AI access rows.
- Read-back of all imported legacy columns matched the exported records exactly.
- A final count and content-fingerprint comparison against Replit production
  matched all five source tables immediately before cutover.
- The notebook snapshots contained 324,768 bytes in total; both snapshots loaded
  successfully as Yjs documents from Supabase.
- Before production cutover, all eight Comata tables had RLS enabled, grants
  revoked from `PUBLIC`, `anon`, and `authenticated`, and default
  table/sequence privileges revoked for future objects. There are intentionally
  no client-facing policies: the API uses Clerk identity and notebook
  membership checks, while its server-only database role owns the tables and
  bypasses RLS. Access checks confirmed the API role works and public roles are
  blocked.
- Three operational tables absent from the legacy production schema
  (`comata_notebook_updates`, `comata_presence`, and `comata_limits`) were
  created empty by the current schema setup. Legacy notebook snapshots use
  sequence and byte counters initialized to zero so the first new save writes a
  current-format checkpoint.
- No production app cutover or source database write was performed in this
  migration session.

The one-time export was held only under the ignored `.cache/` directory and
removed after verification. No user data or credentials belong in this report.

## Development schema and existing data

The original Replit development database contained one notebook, one
membership, and three generated-library elements. These development rows were
copied into the isolated `comata_dev` schema; production `public` was not
modified by the development data import. The app server and Drizzle schema
tools select their schema from `NODE_ENV` or the explicit
`COMATA_DB_SCHEMA` setting.

Both schemas keep RLS enabled and revoke table/sequence privileges from
`PUBLIC`, `anon`, and `authenticated`; no browser-side Supabase credentials or
direct table access are used. The API's Clerk authorization checks remain the
access-control boundary.

## Future schema updates

Replit Publish does not migrate Supabase. Apply production schema updates
explicitly after reviewing the Drizzle diff:

```sh
# Development / preview schema
pnpm --filter @workspace/db run push:dev

# Production schema; review the generated diff before applying
pnpm --filter @workspace/db run push:production
```

Both commands require the server-only `SUPABASE_DATABASE_URL` and re-enable
RLS plus revoke public-role grants/default privileges after Drizzle's schema
sync. Do not use force-push for production.
