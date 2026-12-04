// Local development reads the repo-root .env. Deployment platforms inject env.
try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // No .env file; rely on the process environment.
}
