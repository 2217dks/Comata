import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import { ZodError } from "zod";
import { SharedLimitError } from "./lib/shared-limits";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    // Same-origin requests do not need CORS; never allow arbitrary origins
    // to issue authenticated requests with the member's session cookie.
    callback(null, false);
  },
}));
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(clerkMiddleware((req) => ({
  publishableKey: publishableKeyFromHost(getClerkProxyHost(req) ?? "", process.env.CLERK_PUBLISHABLE_KEY),
})));
app.use((req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    const host = getClerkProxyHost(req);
    if (origin && new URL(origin).host !== host) { res.status(403).json({ error: "Cross-origin request denied." }); return; }
    if (req.get("sec-fetch-site") === "cross-site") { res.status(403).json({ error: "Cross-site request denied." }); return; }
  }
  next();
});

app.use("/api", router);
app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) { res.end(); return; }
  if (err instanceof SharedLimitError) {
    if (err.retryAfter) res.set("Retry-After", String(err.retryAfter));
    res.status(err.status).json({ error: err.message, ...(err.retryAfter ? { retryAfter: err.retryAfter } : {}) });
    return;
  }
  if (err instanceof ZodError || err?.name === "ZodError") {
    res.status(400).json({ error: "The request contains invalid fields.", details: err.issues?.map((i: any) => ({ path: i.path, message: i.message })) });
    return;
  }
  const status = typeof err.status === "number" ? err.status : 500;
  if (status >= 500) req.log.error({ status }, "Comata request failed");
  res.status(status).json({ error: status < 500 ? err.message : "Something went wrong. Please try again." });
});

export default app;
