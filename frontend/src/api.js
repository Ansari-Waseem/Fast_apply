const BASE = import.meta.env.VITE_API_URL || "";

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  me: () => request("/api/me"),
  logout: () => request("/auth/logout", { method: "POST" }),
  telegramLink: () => request("/api/onboarding/telegram-link", { method: "POST" }),
  uploadResume: (file) => {
    const fd = new FormData();
    fd.append("resume", file);
    return request("/api/onboarding/resume", { method: "POST", body: fd });
  },
  savePreferences: (payload) =>
    request("/api/onboarding/preferences", { method: "POST", body: JSON.stringify(payload) }),
  dashboard: () => request("/api/dashboard"),
  compareJob: (jobId) => request(`/api/dashboard/compare/${encodeURIComponent(jobId)}`),
  pdfDiff: (jobId) => request(`/api/dashboard/pdf-diff/${encodeURIComponent(jobId)}`),
  scanNow: () => request("/api/scan/now", { method: "POST" }),
  toggleAutomation: () => request("/api/automation/toggle", { method: "POST" }),
  extensionToken: () => request("/api/extension/token"),
  adminUsers: () => request("/api/admin/users"),
  adminToggleUser: (userId) => request(`/api/admin/users/${userId}/toggle`, { method: "POST" }),
  adminSystem: () => request("/api/admin/system"),
};
