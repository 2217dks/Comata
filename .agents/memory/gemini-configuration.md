---
name: Gemini model configuration compatibility
description: Validate model-specific generation settings when changing Gemini families.
---
When changing Gemini model families, verify the generation configuration with a real request, not only the model ID.

**Why:** Switching from Gemini 2.5 Flash to Gemini 3.5 Flash-Lite while retaining a zero thinking budget returned a generic HTTP 400 INVALID_ARGUMENT. The documented minimal thinking level succeeded without changing the prompt.

**How to apply:** Use the SDK's typed thinking-level enum for this model. A generic provider 400 after a model change can indicate an incompatible setting rather than a bad key or an unavailable model; avoid changing credentials before checking configuration.
