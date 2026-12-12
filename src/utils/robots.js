/**
 * Parses a robots.txt string and returns { allow: string[], disallow: string[] }
 * matching the specific userAgent or falling back to "*".
 */
export function parseRobotsTxt(txt, userAgent = "JobApplyAutomationBot") {
  const lines = String(txt ?? "").split(/\r?\n/);
  const groups = [];
  let currentAgents = [];
  let currentRules = { allow: [], disallow: [] };

  function flushGroup() {
    if (currentAgents.length > 0) {
      groups.push({ agents: currentAgents, ...currentRules });
    }
    currentAgents = [];
    currentRules = { allow: [], disallow: [] };
  }

  let seeingRules = false;
  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === "user-agent") {
      if (seeingRules) {
        flushGroup();
        seeingRules = false;
      }
      currentAgents.push(value.toLowerCase());
    } else if (directive === "disallow" && currentAgents.length > 0) {
      seeingRules = true;
      if (value) currentRules.disallow.push(value);
    } else if (directive === "allow" && currentAgents.length > 0) {
      seeingRules = true;
      if (value) currentRules.allow.push(value);
    }
  }
  flushGroup();

  const uaLower = userAgent.toLowerCase();
  const specific = groups.find((g) => g.agents.some((a) => a !== "*" && uaLower.includes(a)));
  const wildcard = groups.find((g) => g.agents.includes("*"));
  const chosen = specific ?? wildcard ?? { allow: [], disallow: [] };

  return { allow: chosen.allow, disallow: chosen.disallow };
}

/**
 * Checks whether pathname is allowed using longest-prefix-match (Allow wins ties).
 */
export function isPathAllowed(rules, pathname = "/") {
  let bestAllow = -1;
  let bestDisallow = -1;

  for (const pattern of rules.allow ?? []) {
    if (pathname.startsWith(pattern)) {
      bestAllow = Math.max(bestAllow, pattern.length);
    }
  }

  for (const pattern of rules.disallow ?? []) {
    if (pathname.startsWith(pattern)) {
      bestDisallow = Math.max(bestDisallow, pattern.length);
    }
  }

  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

/**
 * Creates a per-origin cached robots.txt checker using fetchFn.
 */
export function createRobotsChecker({
  fetchFn = globalThis.fetch,
  userAgent = "JobApplyAutomationBot",
  logger = null,
} = {}) {
  const cache = new Map();

  return {
    async isAllowed(targetUrl) {
      const parsed = new URL(targetUrl);
      const origin = parsed.origin;

      if (!cache.has(origin)) {
        try {
          const res = await fetchFn(`${origin}/robots.txt`, {
            headers: { "User-Agent": userAgent },
          });

          if (res.status === 404 || res.status === 410) {
            cache.set(origin, { allow: [], disallow: [] });
          } else if (!res.ok) {
            logger?.warn({ origin, status: res.status }, "robots.txt unreachable; blocking cautiously");
            cache.set(origin, { allow: [], disallow: ["/"] });
          } else {
            const body = await res.text();
            cache.set(origin, parseRobotsTxt(body, userAgent));
          }
        } catch (err) {
          logger?.warn({ origin, error: err.message }, "robots.txt fetch failed; blocking cautiously");
          cache.set(origin, { allow: [], disallow: ["/"] });
        }
      }

      const rules = cache.get(origin);
      return isPathAllowed(rules, parsed.pathname);
    },
  };
}
