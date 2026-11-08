---
name: OpenAPI parameter generation
description: A generator naming collision to check when documenting optional query parameters
---

Check the complete codegen command when adding query parameters to operations
that already have path parameters; successful Orval generation alone is not
sufficient.

**Why:** The current generator can give a query-parameter TypeScript type the
same operation-derived Params name as the Zod path-parameter validator. The
shared barrel then fails with TS2308.

**How to apply:** Resolve generator naming/export configuration before adding
such generated query types; never patch generated output manually. The existing
SSE client identifier is described in the stream contract prose rather than
adding a conflicting generated query type.
