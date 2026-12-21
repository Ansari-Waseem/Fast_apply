import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { createAuthRouter } from "./routes/auth.js";
import { createOnboardingRouter } from "./routes/onboarding.js";
import { createDashboardRouter } from "./routes/dashboard.js";
import { createAdminRouter } from "./routes/admin.js";
import { createExtensionRouter } from "./routes/extension.js";

/**
 * Builds the modular Express REST API app for multi-user SaaS (`next_level` Phase 2).
 */
export function createApiApp({
  db,
  usersRepo,
  config,
  sessionSecret = null,
  frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173",
  botUsername = process.env.TELEGRAM_BOT_USERNAME || "My_Job_Applying_bot",
  adminEmails = [],
  triggerUserScan = null,
} = {}) {
  const app = express();

  app.use(
    cors({
      origin: frontendUrl,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "2mb" }));
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ ok: true, service: "job-apply-copilot-api" });
  });

  app.use(
    createAuthRouter({
      usersRepo,
      config,
      sessionSecret,
      frontendUrl,
      adminEmails,
    })
  );

  app.use(
    createOnboardingRouter({
      usersRepo,
      sessionSecret,
      botUsername,
      onOnboardingComplete: triggerUserScan,
    })
  );

  app.use(
    createDashboardRouter({
      db,
      usersRepo,
      sessionSecret,
      triggerUserScan,
    })
  );

  app.use(
    createAdminRouter({
      db,
      usersRepo,
      sessionSecret,
    })
  );

  app.use(
    createExtensionRouter({
      db,
      usersRepo,
      sessionSecret,
    })
  );

  return app;
}
