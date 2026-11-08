---
name: Collaboration deployment constraint
description: Product constraint for shared collaboration and execution coordination
---

Collaboration must preserve autoscale and work across API instances. Do not
replace shared coordination with in-process state or a reserved single-server
deployment.

**Why:** The user explicitly requires preserving autoscale rather than taking
the single-instance alternative in the original improvement plan.

**How to apply:** Apply this constraint when changing presence, account limits,
in-flight execution coordination, or deployment topology.

Do not admit an SSE subscription until its database notification listener is
ready. During a listener gap, reject new subscriptions and make existing ones
reconnect for a fresh snapshot.

**Why:** PostgreSQL notifications are not replayed. A snapshot followed by
listener startup leaves a window where another server's committed edits are
permanently missed, even though the stream looks healthy.

**How to apply:** Preserve this readiness boundary when changing boot order,
listener retries, connection pooling, or stream initialization.
