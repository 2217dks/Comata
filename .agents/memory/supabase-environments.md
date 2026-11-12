---
name: Supabase environment isolation
description: The required separation between Comata development and production databases
---

Development and production share one Supabase Free project but must use isolated PostgreSQL schemas: `comata_dev` for development and `public` for production. Never route preview, development, or test writes into production tables, and never silently fall back to Replit PostgreSQL.

**Why:** The user has one Supabase Free project and chose schema isolation to keep preview and test rows separate from live notebooks.

**How to apply:** Use the server-only Supabase connection in both environments, pin each connection and Drizzle schema config to its environment's schema, and fail closed if the development schema is missing. Drizzle rejects `pgSchema("public")`; use ordinary `pgTable` definitions for production's default schema and `pgSchema("comata_dev")` for development.
