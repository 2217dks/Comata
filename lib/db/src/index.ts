import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import { databaseSchema } from "./schema/config";

const { Pool } = pg;

const connectionString = process.env.SUPABASE_DATABASE_URL;

if (!connectionString) {
  throw new Error("SUPABASE_DATABASE_URL must be set. Database access is only supported through Supabase.");
}

// Limit search_path to the selected schema so missing development tables can
// never resolve to production's public tables. Serverless platforms need a
// small pool because every warm function keeps its own connections.
const configuredMax = Number(process.env.DATABASE_POOL_MAX);
const max = Number.isInteger(configuredMax) && configuredMax > 0
  ? configuredMax
  : (process.env.VERCEL ? 3 : 10);
export const pool = new Pool({ connectionString, options: `-c search_path=${databaseSchema}`, max });
export const db = drizzle(pool, { schema });

export * from "./schema";
