# Liveblocks collaboration

Comata keeps its Yjs document model and uses Liveblocks as the realtime
transport and durable collaborative-document service. Clerk remains the
identity provider. The application database remains the source for notebook
metadata, membership/roles, and validated Yjs checkpoints. Liveblocks also
stores the active Yjs document, so document contents are no longer stored only
in PostgreSQL.

## Authentication and rooms

- The API checks the signed-in Clerk member against notebook membership before
  issuing a Liveblocks access token.
- Each room is private (`defaultAccesses: []`) and each token grants access to
  only that exact notebook room. Viewers can read the document and publish
  presence; editors can write.
- Development and production use separate room namespaces.
- `LIVEBLOCKS_SECRET_KEY` is server-only and must exist in both the development
  and production API environments. Never place it in a `VITE_` variable.
- Reconnect authorization idempotently seeds any Yjs operations missing from
  the Liveblocks document. This preserves legacy database-only notebooks and
  handles concurrent/autoscaled first joins without rebuilding elements from
  JSON.

## Persistence and recovery

- Liveblocks is the source used for active editing, cursors, and peer lists.
- While the editor is open, the API periodically fetches the authoritative
  Liveblocks document, validates it with the same document rules as normal
  notebook updates, and checkpoints it to the configured PostgreSQL database.
- Code execution for viewers reads the current Liveblocks document rather than
  waiting for a PostgreSQL checkpoint.
- On an unavailable Liveblocks service, collaboration fails visibly. Do not
  silently edit stale data through the retired SSE endpoints.
- The Liveblocks Yjs provider enables experimental IndexedDB offline support to
  retain already-synchronized local documents across a temporary disconnect.
- Replit's frontend and API workflows must both receive the new dependencies;
  production publishing must include `LIVEBLOCKS_SECRET_KEY`.

## Verify

1. Open one notebook in two signed-in browser sessions.
2. Confirm edits to a canvas object, text/code content, and pages arrive in the
   other session, and edits made at the same time converge.
3. Confirm cursors, selection indicators, and participant badges update.
4. Disconnect one session's network, make edits after the initial sync, and
   restore the connection. Confirm the peer reconnects and both documents
   converge.
5. Wait for a database checkpoint, reload the notebook, and verify its
   elements. Confirm a viewer can follow changes but cannot edit.
