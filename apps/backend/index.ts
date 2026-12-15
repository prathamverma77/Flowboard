import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { env } from "./src/config/env";
import { errorHandler } from "./src/middleware/errorHandler";
import { apiLimiter } from "./src/middleware/rateLimiter";

import authRoutes from "./src/routes/auth";
import profileRoutes from "./src/routes/profile";
import orgRoutes from "./src/routes/organization";
import boardRoutes from "./src/routes/board";
import sectionRoutes from "./src/routes/section";
import issueRoutes from "./src/routes/issue";
import commentRoutes from "./src/routes/comments";
import labelRoutes from "./src/routes/labels";
import notificationRoutes from "./src/routes/notifications";

const app = express();
app.set("trust proxy", 1);

app.use(helmet());
app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
  })
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(apiLimiter);

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/", authRoutes);
app.use("/", profileRoutes);
app.use("/", orgRoutes);
app.use("/", boardRoutes);
app.use("/", sectionRoutes);
app.use("/", issueRoutes);
app.use("/", commentRoutes);
app.use("/", labelRoutes);
app.use("/", notificationRoutes);

// Global error handler (must be registered last)
app.use(errorHandler);

app.listen(env.PORT, "0.0.0.0", () => {
  console.log(`FlowBoard REST API listening on 0.0.0.0:${env.PORT}`);
});
