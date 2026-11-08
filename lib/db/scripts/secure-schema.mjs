import pg from "pg";

const schema = process.env.COMATA_DB_SCHEMA;
if (schema !== "public" && schema !== "comata_dev") {
  throw new Error("COMATA_DB_SCHEMA must be public or comata_dev.");
}
if (!process.env.SUPABASE_DATABASE_URL) {
  throw new Error("SUPABASE_DATABASE_URL is required to secure the Supabase schema.");
}

const pool = new pg.Pool({
  connectionString: process.env.SUPABASE_DATABASE_URL,
  options: `-c search_path=${schema}`,
});
const client = await pool.connect();

try {
  await client.query("BEGIN");
  const exists = await client.query("SELECT 1 FROM pg_namespace WHERE nspname=$1", [schema]);
  if (!exists.rowCount) throw new Error(`Supabase schema "${schema}" does not exist.`);

  const tables = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname=$1 AND tablename LIKE $2 ORDER BY tablename",
    [schema, "comata_%"],
  );
  for (const { tablename } of tables.rows) {
    if (!/^comata_[a-z0-9_]+$/.test(tablename)) throw new Error("Unexpected table name in Comata schema.");
    await client.query(`ALTER TABLE "${schema}"."${tablename}" ENABLE ROW LEVEL SECURITY`);
    await client.query(`REVOKE ALL ON TABLE "${schema}"."${tablename}" FROM PUBLIC, anon, authenticated`);
  }

  await client.query(`REVOKE ALL ON SCHEMA "${schema}" FROM PUBLIC, anon, authenticated`);
  await client.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA "${schema}" FROM PUBLIC, anon, authenticated`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA "${schema}" REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA "${schema}" REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated`);
  await client.query("COMMIT");
  console.info(`Secured ${tables.rowCount} Comata tables in the Supabase ${schema} schema.`);
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
