---
name: Browser test dropdown rewriting
description: Browserbase select enhancement can reparent React-owned dropdowns and break their unmounting.
---

The authenticated testing browser may wrap native selects in `bb-customSelect`
containers. If React reports `removeChild` when an editor or properties dropdown
disappears, check the attempted child's actual parent before changing app code.

**Why:** A test-browser wrapper moved a native select out of its React-owned
toolbar. React then tried to remove the select from the original parent.
Ordinary local Chromium did not reproduce the failure.

**How to apply:** Capture expected and actual parent DOM without suppressing
exceptions. Prefer disabling the enhancer through a supported test setting.
When that is unavailable, API-seeded isolated fixtures can verify editors while
keeping dropdowns mounted; document the resulting interaction coverage limits.
