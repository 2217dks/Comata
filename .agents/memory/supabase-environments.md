---
name: Supabase environment isolation
description: The required separation between Comata development and production databases
---

Development and production must use separate Supabase database instances. Never route preview, development, or test writes into the live production database, and never silently fall back to Replit PostgreSQL.

**Why:** The user chose a separate Supabase development database to keep preview and test activity isolated from live notebooks.

**How to apply:** Keep distinct server-only connection secrets for development and production, and ensure schema-management commands use the matching environment's connection.
