import { defineConfig } from "drizzle-kit";
import path from "path";
import { databaseSchema } from "./src/schema/config";

if (!process.env.SUPABASE_DATABASE_URL) {
  throw new Error("SUPABASE_DATABASE_URL must be set to manage the Supabase schema.");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  schemaFilter: [databaseSchema],
  dbCredentials: {
    url: process.env.SUPABASE_DATABASE_URL,
  },
});
