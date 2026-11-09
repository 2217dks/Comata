---
name: PDF.js v6 worker setup
description: Version-specific guidance for Comata's browser-side PDF page rasterization.
---

PDF.js v6 uses separate parser and renderer workers in the browser. Bundle local Vite URLs for both workers and assign `GlobalWorkerOptions.workerSrc` and `GlobalWorkerOptions.rendererSrc`. Its current `DocumentInitParameters` types reject the older `isEvalSupported` initialization option.

**Why:** The renderer worker is a separate asset, and a familiar initialization option failed TypeScript validation with the installed PDF.js version.

**How to apply:** When upgrading PDF.js or changing the frontend bundler, retain both worker assets, verify the production build, and test actual page rendering in a browser.
