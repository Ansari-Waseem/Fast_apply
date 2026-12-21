import { Router } from "express";
import { google } from "googleapis";
import {
  requireAuth,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from "../middleware/auth.js";

const OAUTH_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/drive.file",
];

/**
 * Builds Google OAuth + session routes (`/auth/google`, `/auth/google/callback`, `/api/me`, `/auth/logout`).
 */
export function createAuthRouter({
  usersRepo,
  config,
  sessionSecret = null,
  frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173",
  adminEmails = [],
}) {
  const router = Router();

  function buildOAuthClient() {
    const clientId = config.env?.GOOGLE_CLIENT_ID;
    const clientSecret = config.env?.GOOGLE_CLIENT_SECRET;
    const redirectUri =
      process.env.GOOGLE_WEB_REDIRECT_URI ||
      `http://127.0.0.1:${config.env?.UI_PORT || 3848}/auth/google/callback`;
    if (!clientId || !clientSecret) {
      return null;
    }
    return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  }

  router.get("/auth/google", (req, res) => {
    const oauth2Client = buildOAuthClient();
    if (!oauth2Client) {
      res.status(500).json({ error: "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not configured." });
      return;
    }
    const url = oauth2Client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: OAUTH_SCOPES,
    });
    res.redirect(url);
  });

  router.get("/auth/google/callback", async (req, res) => {
    const code = String(req.query.code || "");
    if (!code) {
      res.status(400).json({ error: "Missing OAuth authorization code." });
      return;
    }

    const oauth2Client = buildOAuthClient();
    if (!oauth2Client) {
      res.status(500).json({ error: "Google OAuth client not configured." });
      return;
    }

    try {
      const { tokens } = await oauth2Client.getToken(code);
      oauth2Client.setCredentials(tokens);

      const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
      const { data: profile } = await oauth2.userinfo.get();
      const email = String(profile.email || "").toLowerCase();
      if (!email) {
        res.status(400).json({ error: "Google account email not returned." });
        return;
      }

      const isAdmin = adminEmails.map((e) => e.toLowerCase()).includes(email);
      let user = await usersRepo.findByEmail(email);

      if (!user) {
        const created = await usersRepo.createUser({
          email,
          name: profile.name || "",
          role: isAdmin ? "admin" : "user",
          googleRefreshToken: tokens.refresh_token || null,
        });
        user = created.user;
      } else if (tokens.refresh_token) {
        user = await usersRepo.updateTokens(user.userId, {
          googleRefreshToken: tokens.refresh_token,
        });
      }

      const sessionToken = signSessionToken(
        { userId: user.userId, email: user.email, role: user.role },
        sessionSecret
      );

      res.cookie(SESSION_COOKIE_NAME, sessionToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      const dest =
        user.role === "admin"
          ? `${frontendUrl}/admin/dashboard`
          : user.status?.onboardingComplete
            ? `${frontendUrl}/`
            : `${frontendUrl}/onboarding`;
      res.redirect(dest);
    } catch (err) {
      res.status(500).json({ error: `OAuth callback failed: ${err.message}` });
    }
  });

  router.post("/auth/logout", (req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME);
    res.json({ ok: true });
  });

  router.get("/api/me", requireAuth({ sessionSecret }), async (req, res) => {
    const user = await usersRepo.findByUserId(req.userId);
    if (!user) {
      res.status(404).json({ error: "User not found." });
      return;
    }

    res.json({
      userId: user.userId,
      email: user.email,
      name: user.name,
      role: user.role,
      badges: {
        googleConnected: Boolean(user.encryptedTokens?.googleRefreshToken),
        telegramConnected: Boolean(user.telegramChatId),
        resumeUploaded: Boolean(user.masterProfile),
        aiKeySet: Boolean(user.encryptedTokens?.groqApiKey),
      },
      preferences: user.preferences ?? {},
      status: user.status ?? {},
      skillsPreview: (user.masterProfile?.skills ?? [])
        .map((s) => (typeof s === "string" ? s : s?.name))
        .filter(Boolean)
        .slice(0, 12),
    });
  });

  return router;
}
