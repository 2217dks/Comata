import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";

export const policies = {
  run: { count: 5, window: 60_000, lease: 60_000 },
  ai: { count: 20, window: 3_600_000, lease: 180_000 },
  // The editor batches at 40 ms. Allow sustained normal editing plus bursts.
  update: { count: 1800, window: 60_000, lease: 0 },
} as const;
type Scope = keyof typeof policies;
export class SharedLimitError extends Error {
  constructor(public status: number, message: string, public retryAfter?: number) { super(message); }
}

// Serialize only this account/scope, using the database clock on every instance.
// Run discovery reserves a lease but consumes quota only once the runner is online.
export async function claimLimit(scope: Scope, userId: string, consume = true, token?: string): Promise<string> {
  const policy = policies[scope];
  const conn = await pool.connect();
  try {
    await conn.query("BEGIN");
    await conn.query("INSERT INTO comata_limits(scope,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [scope, userId]);
    const { rows: [row] } = await conn.query(
      "SELECT * FROM comata_limits WHERE scope=$1 AND user_id=$2 FOR UPDATE", [scope, userId]);
    const { rows: [clock] } = await conn.query("SELECT extract(epoch FROM clock_timestamp()) * 1000 AS now");
    const now = Number(clock.now);
    const active = row.lease_token && new Date(row.lease_until).getTime() > now;
    if ((token && (!active || row.lease_token !== token)) || (!token && active)) {
      throw new SharedLimitError(409, scope === "ai" ? "Wait for your current element to finish generating." : "Wait for your current run to finish.");
    }
    const recent = (row.attempts as number[]).filter(t => t > now - policy.window);
    if (recent.length >= policy.count) {
      throw new SharedLimitError(429, scope === "ai" ? "AI Create is limited to 20 generations per hour."
        : scope === "run" ? "Run limit reached. Five runs are allowed per minute." : "Notebook update limit reached. Retrying shortly.",
      Math.max(1, Math.ceil((recent[0] + policy.window - now) / 1000)));
    }
    if (consume) recent.push(now);
    const leaseToken = policy.lease ? token || randomUUID() : null;
    await conn.query(`UPDATE comata_limits SET attempts=$3, lease_token=$4,
      lease_until=CASE WHEN $4::text IS NULL THEN NULL ELSE to_timestamp($5 / 1000.0) END,
      updated_at=clock_timestamp() WHERE scope=$1 AND user_id=$2`,
    [scope, userId, JSON.stringify(recent), leaseToken, now + policy.lease]);
    await conn.query("COMMIT");
    return leaseToken || "";
  } catch (error) { await conn.query("ROLLBACK"); throw error; }
  finally { conn.release(); }
}

export async function releaseLimit(scope: Scope, userId: string, token: string) {
  // Fencing prevents a late finally from unlocking a replacement lease.
  await pool.query("UPDATE comata_limits SET lease_token=NULL,lease_until=NULL WHERE scope=$1 AND user_id=$2 AND lease_token=$3", [scope, userId, token]);
}

export async function pruneLimits() {
  await pool.query("DELETE FROM comata_limits WHERE updated_at < clock_timestamp() - interval '2 hours' AND (lease_until IS NULL OR lease_until < clock_timestamp())");
}
