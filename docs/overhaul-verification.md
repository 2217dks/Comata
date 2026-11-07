# Collaboration overhaul verification

## Phase 1: persistence and read amplification

- Authorization/list/share/metadata queries explicitly project metadata; snapshots
  are read only by the document loader (including viewer execution).
- Additive development schema: snapshot sequence, update sequence, byte bound,
  and ordered append-only deltas. Existing snapshot format is unchanged.
- A row lock still serializes authoritative saves. A four-document cache is
  checked against the locked database sequence; a stale cache is rebuilt.
- Normal warm saves append one delta and update small metadata columns. They
  neither decode nor re-encode the whole document. Compaction checkpoints every
  50 deltas, on first legacy save, or at the document byte bound.
- Joining clients use one SQL statement for a consistent snapshot plus tail.
  Cross-instance notices contain sequence/origin, not document bytes; a missing
  compacted delta falls back to a reconstructed full update.
- Document changes never emit metadata. Explicit metadata/delete changes do.
  Own-instance notices are ignored to prevent duplicate delivery.
- Transient saves retry with 1–30 second exponential backoff; terminal 4xx stop
  retries without discarding queued updates. The original client accidentally
  rescheduled terminal failures in `finally`; this is now guarded too.

### Evidence

- `pnpm run typecheck`: passed.
- `COMATA_DB_TEST=1 pnpm test`: passed all tests, including the new isolated
  development DB fixture. Its own notebook is deleted afterward.
- Incremental validation regression: exactly 1 validator invocation for a
  nested text change in a 1,000-element notebook (previous path visited 1,000).
- DB regression: 52 ordered saves, checkpoint compaction, remaining tail,
  cache-free reload, membership projection, compacted-notice fallback, denied
  nonmember save; passed.
- No per-keystroke wall-clock, production throughput or browser network counts
  have been measured yet. The counts above are algorithmic/test observations.

### Limits

Cold cache reads, SSE joins, page topology changes and compaction still perform
document-wide work. Authorization does not. Cache memory is bounded by document
count, not measured heap size. The byte counter is conservative between
checkpoints and compacts early before rejecting an actually oversized document.
Production schema is applied by Publish, not by app startup.
