---
name: Generated-widget verification
description: Distinguishing AI document success from actual sandbox rendering.
---
Verify AI document generation and isolated-frame rendering separately. A successful provider response or frame load does not by itself prove the native React tools have mounted.

**Why:** The widget regression fixture reported a successful load while asynchronous native roots were still blank; software WebGL also delayed initial painting.

**How to apply:** Preserve explicit native mount/readiness handling, use a lightweight 2D/editor fixture to check the toolkit, and validate 3D geometry independently. Do not infer widget readiness solely from provider success or the parent page's load event.
