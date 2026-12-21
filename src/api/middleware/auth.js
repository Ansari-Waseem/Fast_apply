import crypto from "node:crypto";

export const SESSION_COOKIE_NAME = "copilot_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function toBase64Url(str) {
  return Buffer.from(str, "utf8").toString("base64url");
}

function fromBase64Url(str) {
  return Buffer.from(str, "base64url").toString("utf8");
}

function getSecret(sessionSecret) {
  return sessionSecret || process.env.SESSION_SECRET || process.env.ENCRYPTION_KEY || "dev-session-secret-change-me";
}

/**
 * Signs a compact HMAC-SHA256 session token (no external JWT package required).
 */
export function signSessionToken(payload, sessionSecret = null) {
  const secret = getSecret(sessionSecret);
  const body = {
    userId: payload.userId,
    email: payload.email,
    role: payload.role || "user",
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = toBase64Url(JSON.stringify(body));
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

/**
 * Verifies a signed session token and returns its decoded payload or null.
 */
export function verifySessionToken(token, sessionSecret = null) {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  const secret = getSecret(sessionSecret);
  const expectedSig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encoded));
    if (!parsed?.userId || (parsed.exp && Date.now() > parsed.exp)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Express middleware: requires valid session cookie or Bearer token.
 */
export function requireAuth({ sessionSecret = null } = {}) {
  return (req, res, next) => {
    const bearer = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.slice(7).trim()
      : null;
    const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] || null;
    const decoded = verifySessionToken(cookieToken || bearer, sessionSecret);

    if (!decoded) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }

    req.userId = decoded.userId;
    req.userEmail = decoded.email;
    req.userRole = decoded.role || "user";
    next();
  };
}

/**
 * Express middleware: restricts route to admin users only.
 */
export function requireAdmin(req, res, next) {
  if (req.userRole !== "admin") {
    res.status(403).json({ error: "Admin access required." });
    return;
  }
  next();
}
