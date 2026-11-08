---
name: Validated Replit config edits
description: How to make protected `.replit` changes in this workspace
---

Use the platform's schema-validated replacement callback for `.replit`; direct
patches are rejected. Prepare the complete updated TOML in a workspace temp file
and pass that path to the callback.

**Why:** This environment protects Replit configuration from unvalidated edits.

**How to apply:** When a task changes `.replit`, preserve untouched settings and
validate the full replacement before continuing.
