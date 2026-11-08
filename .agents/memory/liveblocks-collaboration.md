---
name: Liveblocks collaboration boundary
description: The project's chosen realtime provider and separate checkpoint-store responsibility
---

Liveblocks carries active Yjs synchronization and presence. PostgreSQL remains the application database for metadata, membership, and validated checkpoints; it is not the realtime transport. Continue using Clerk-gated, private per-notebook rooms, and keep the API key server-only.

**Why:** The user chose Liveblocks over continued repairs to the custom event-stream transport because collaboration was repeatedly disconnecting. The project must remain autoscale-compatible, and the user accepted that active collaborative document content is hosted by Liveblocks.

**How to apply:** Future editing, cursor, and peer-presence work should use the Yjs Liveblocks room. Preserve periodic PostgreSQL checkpoints and make code execution load the authoritative Liveblocks document. Do not silently fall back to the retired SSE endpoints.
