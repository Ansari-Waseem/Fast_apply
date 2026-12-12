import crypto from "node:crypto";

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "trk",
  "trkinfo",
  "trackingid",
  "refid",
  "ref",
  "fbclid",
  "gclid",
  "src",
]);

function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strips common tracking query params and fragments from a job URL so the same
 * listing from different alert emails resolves to one canonical URL.
 */
export function canonicalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = "";
    const kept = [];
    for (const [key, val] of parsed.searchParams.entries()) {
      if (!TRACKING_PARAMS.has(key.toLowerCase())) {
        kept.push([key, val]);
      }
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]));
    parsed.search = "";
    for (const [k, v] of kept) {
      parsed.searchParams.append(k, v);
    }
    // Remove trailing slash on non-root paths
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return normalizeText(rawUrl);
  }
}

/**
 * Computes a deterministic SHA-256 dedupeKey from normalized company, title, location, and canonical URL.
 */
export function computeDedupeKey({ company, title, location = "", applyUrl = "" }) {
  const payload = [
    normalizeText(company),
    normalizeText(title),
    normalizeText(location),
    canonicalizeUrl(applyUrl),
  ].join("|");

  return crypto.createHash("sha256").update(payload).digest("hex");
}
