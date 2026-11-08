import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

const databaseProvider = process.env.COMATA_DATABASE_PROVIDER ?? "replit";
if (databaseProvider !== "replit" && databaseProvider !== "supabase") {
  throw new Error(`Unsupported COMATA_DATABASE_PROVIDER: "${databaseProvider}".`);
}

const connectionString =
  databaseProvider === "supabase"
    ? process.env.SUPABASE_DATABASE_URL
    : process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    databaseProvider === "supabase"
      ? "SUPABASE_DATABASE_URL must be set when COMATA_DATABASE_PROVIDER=supabase."
      : "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString });
export const db = drizzle(pool, { schema });

export * from "./schema";
