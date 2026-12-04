import "./env";
import app from "./app";
import { logger } from "./lib/logger";
import { pruneLimits } from "./lib/shared-limits";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  // Realtime cleanup used to run beside the old PostgreSQL listener. Keep
  // sliding-limit rows bounded now that Liveblocks owns collaboration sockets.
  const maintenance = setInterval(() => {
    void pruneLimits().catch(err => logger.warn({ err }, "Could not prune expired account limits"));
  }, 60_000);
  maintenance.unref();
});
