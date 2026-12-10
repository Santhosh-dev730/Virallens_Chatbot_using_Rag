import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { HealthResponse } from "@virallens/shared";
import { env } from "./config/env.js";
import { checkDbHealth } from "./db/pool.js";
import { authRouter } from "./routes/auth.js";
import { chatRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";

const app = express();

const allowedOrigins = env.CORS_ORIGIN.split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(helmet());
app.use(
  cors({
    origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
    credentials: true,
  }),
);
app.use(express.json({ limit: "2mb" }));

app.get("/health", async (_req, res) => {
  const dbOk = await checkDbHealth();
  const payload: HealthResponse & { database: "connected" | "disconnected" } = {
    status: "ok",
    service: "virallens-api",
    timestamp: new Date().toISOString(),
    database: dbOk ? "connected" : "disconnected",
  };
  res.json(payload);
});

app.use("/auth", authRouter);
app.use("/documents", documentsRouter);
app.use("/chat", chatRouter);

app.listen(env.API_PORT, () => {
  console.log(`[api] listening on http://localhost:${env.API_PORT}`);
});
