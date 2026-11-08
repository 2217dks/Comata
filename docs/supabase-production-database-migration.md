# Supabase production database migration

## Current routing

Comata remains hosted on Replit. Development and tests default to Replit's
managed PostgreSQL through `DATABASE_URL`. The published API artifact selects
Supabase with `COMATA_DATABASE_PROVIDER=supabase` and reads the server-only
`SUPABASE_DATABASE_URL` secret. The frontend never receives this secret.

Use the Supabase shared **Session pooler** URI. The API keeps a dedicated
PostgreSQL connection for `LISTEN/NOTIFY`, so Transaction pooler mode is not
compatible. The published API remains autoscale-capable; collaboration state,
quotas, and run leases stay in PostgreSQL.

## Migration record

- The Replit production source was read-only during export.
- The Supabase target was confirmed to have no public tables before setup.
- The current Drizzle schema was created on the target.
- All rows from the five legacy production tables were imported in one
  transaction: 2 notebooks, 2 memberships, 7 generated elements, 1 asset
  metadata row, and 0 AI access rows.
- Read-back of all imported legacy columns matched the exported records exactly.
- A final count and content-fingerprint comparison against Replit production
  matched all five source tables immediately before cutover.
- The notebook snapshots contained 324,768 bytes in total; both snapshots loaded
  successfully as Yjs documents from Supabase.
- Supabase initially granted its `anon` and `authenticated` roles access to the
  public tables. Before cutover, all eight Comata tables had RLS enabled, public
  role grants revoked, and default table/sequence privileges revoked for future
  objects. The backend's `postgres` role owns the tables and bypasses RLS; access
  checks confirmed the backend can still query them while both public roles are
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

## Cutover and rollback

Before publishing, confirm `SUPABASE_DATABASE_URL` is available to the
published API service's production environment. The production API artifact
sets `COMATA_DATABASE_PROVIDER=supabase`; dev workflows remain on Replit's
database. Publishing the API is the cutover. Verify sign-in, notebook listing,
opening both existing notebooks, editing, autosave, collaboration events, and
new notebook creation after publishing.

The Replit production database was not modified and remains available as a
rollback source. After cutover, do not write to both databases. To roll back,
restore the production API artifact's provider to `replit` and republish. Any
new writes made to Supabase after cutover will not exist in the old Replit
database, so export or reconcile them before rollback.

## Future schema updates

Replit Publish does not migrate Supabase. Apply production schema updates
explicitly after reviewing the Drizzle diff:

```sh
DATABASE_URL="$SUPABASE_DATABASE_URL" pnpm --filter @workspace/db run push
```

Do not use `push-force` for production.
