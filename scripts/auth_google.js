import http from "node:http";
import { loadConfig } from "../src/config/index.js";
import { createGoogleService } from "../src/services/google.js";

/**
 * One-time local OAuth 2.0 setup script for Gmail, Drive, and Calendar least-privilege scopes.
 * Note: For unattended personal runs >7 days, set Google Cloud OAuth Consent Screen to "In Production"
 * (unverified personal app is fine for your own account) so refresh tokens do not expire after 7 days.
 */
async function main() {
  const config = loadConfig();
  const googleService = createGoogleService({
    clientId: config.env.GOOGLE_CLIENT_ID,
    clientSecret: config.env.GOOGLE_CLIENT_SECRET,
    redirectUri: config.env.GOOGLE_REDIRECT_URI,
    tokenPath: config.env.GOOGLE_TOKEN_PATH,
    scopes: config.google.scopes,
  });

  const redirect = new URL(config.env.GOOGLE_REDIRECT_URI);
  const port = Number(redirect.port || 3847);
  const authUrl = googleService.getAuthUrl();

  const startUrl = `http://${redirect.hostname}:${port}/`;

  console.log("\n=== Google OAuth Setup ===");
  console.log("1. Open this short URL in your browser (recommended, avoids copy-paste breaks):");
  console.log(`   ${startUrl}`);
  console.log("\n   (Or full URL):", authUrl);
  console.log("\n2. Waiting for callback on", config.env.GOOGLE_REDIRECT_URI, "...\n");

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url, `http://${redirect.hostname}:${port}`);
      if (reqUrl.pathname === "/") {
        res.writeHead(302, { Location: authUrl });
        res.end();
        return;
      }
      if (reqUrl.pathname !== redirect.pathname) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const code = reqUrl.searchParams.get("code");
      const error = reqUrl.searchParams.get("error");
      if (error || !code) {
        res.writeHead(400);
        res.end(`Authorization failed: ${error ?? "missing code"}`);
        return;
      }

      await googleService.exchangeCode(code);
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("Google OAuth succeeded! You may close this tab and return to the terminal.");

      console.log("Success! Tokens saved to:", config.env.GOOGLE_TOKEN_PATH);
      server.close();
      process.exit(0);
    } catch (err) {
      res.writeHead(500);
      res.end(`OAuth error: ${err.message}`);
      console.error("OAuth exchange failed:", err.message);
      server.close();
      process.exit(1);
    }
  });

  server.listen(port, redirect.hostname);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
