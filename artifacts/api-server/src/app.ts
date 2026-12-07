import express, { type ErrorRequestHandler, type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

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
app.use(cors());
app.use((req, res, next) => {
  const isLargeRequest =
    req.method === "POST" &&
    (/^\/api\/farms\/[^/]+\/soil\/parse$/.test(req.path) ||
      req.path === "/api/migrate");
  express.json({ limit: isLargeRequest ? "32mb" : "1mb" })(req, res, next);
});
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// Unknown API paths answer in JSON, like every other route.
app.use("/api", (_req, res) => {
  res.status(404).json({ message: "Not found" });
});

// Bad or oversized request bodies and unexpected failures also answer in JSON,
// so the app can show a readable message instead of failing to parse an HTML page.
const jsonErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = Number(err?.status ?? err?.statusCode) || 500;
  if (status === 413) {
    res.status(413).json({ message: "The upload is too large." });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ message: "The request could not be read." });
    return;
  }
  logger.error({ err }, "Unhandled server error");
  res.status(500).json({ message: "Server error. Please try again." });
};
app.use(jsonErrorHandler);

export default app;
