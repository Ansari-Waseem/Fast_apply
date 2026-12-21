import React, { useEffect, useState } from "react";
import { api } from "../api.js";

const AVATAR_COLORS = ["#0d6e7b", "#2563eb", "#7c3aed", "#059669", "#d97706", "#db2777"];

function avatarColor(email = "") {
  let hash = 0;
  for (let i = 0; i < email.length; i += 1) hash = (hash * 31 + email.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export default function AdminPage() {
  const [data, setData] = useState(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [busyId, setBusyId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  async function load() {
    setLoading(true);
    setErr("");
    try {
      const res = await api.adminUsers();
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleToggle(userId) {
    setBusyId(userId);
    try {
      await api.adminToggleUser(userId);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  if (err) {
    return (
      <div className="container">
        <div className="card" style={{ borderColor: "#fecaca", background: "#fef2f2", color: "var(--warn)" }}>
          <strong>Admin access denied:</strong> {err}
        </div>
      </div>
    );
  }

  const allUsers = data?.users || [];
  const totalLlmToday = allUsers.reduce((s, u) => s + (u.llmCallsToday || 0), 0);

  const users = allUsers.filter((u) => {
    const matchesQuery = `${u.email} ${u.name || ""} ${u.lastError || ""}`
      .toLowerCase()
      .includes(query.toLowerCase());
    if (!matchesQuery) return false;
    if (filter === "active") return u.isActive;
    if (filter === "paused") return !u.isActive;
    if (filter === "errors") return Boolean(u.lastError);
    return true;
  });

  return (
    <div className="container">
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h1 style={{ margin: 0, fontSize: 24, color: "var(--heading)" }}>Admin Monitor</h1>
            <span className="badge teal"><span className="live-dot" /> System Live</span>
          </div>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--muted)" }}>
            Monitor user health, daily LLM quotas, errors, and pause or resume accounts.
          </p>
        </div>
        <button className="btn sm" onClick={load} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid-4">
        <div className="card">
          <div className="kpi-label">Total Users</div>
          <div className="kpi-val">{data?.totalUsers ?? 0}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Active Users</div>
          <div className="kpi-val" style={{ color: "var(--success)" }}>{data?.activeUsers ?? 0}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Users With Errors</div>
          <div className="kpi-val" style={{ color: (data?.usersWithErrors ?? 0) > 0 ? "var(--warn)" : "var(--heading)" }}>
            {data?.usersWithErrors ?? 0}
          </div>
        </div>
        <div className="card">
          <div className="kpi-label">LLM Calls Today</div>
          <div className="kpi-val">{totalLlmToday}</div>
        </div>
      </div>

      {/* Users Table Card */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 15, marginRight: 6 }}>All Users Health &amp; LLM Usage</strong>
            {[
              { id: "all", label: `All (${allUsers.length})` },
              { id: "active", label: `Active (${data?.activeUsers ?? 0})` },
              { id: "paused", label: `Paused (${allUsers.length - (data?.activeUsers ?? 0)})` },
              { id: "errors", label: `Errors (${data?.usersWithErrors ?? 0})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={filter === tab.id ? "btn primary sm" : "btn sm"}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <input
            placeholder="Search user email or error..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{
              padding: "8px 14px",
              borderRadius: 999,
              border: "1px solid var(--border-strong)",
              fontSize: 13,
              minWidth: 230,
              outline: "none",
            }}
          />
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Status</th>
                <th>Last Run</th>
                <th>Jobs / Applied</th>
                <th>LLM Quota Today</th>
                <th>Error</th>
                <th>Control</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", color: "var(--muted)", padding: 28 }}>
                    No users match the current filter.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const limit = u.dailyLlmLimit || 30;
                  const pct = Math.min(100, Math.round(((u.llmCallsToday || 0) / limit) * 100));
                  const initial = (u.name || u.email || "U")[0].toUpperCase();
                  return (
                    <tr key={u.userId}>
                      <td>
                        <div className="company-cell">
                          <div className="company-icon" style={{ background: avatarColor(u.email), borderRadius: "50%" }}>
                            {initial}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600, color: "var(--heading)" }}>
                              {u.email}
                              {u.role === "admin" && (
                                <span className="badge teal" style={{ marginLeft: 8, fontSize: 10.5, padding: "2px 8px" }}>
                                  Admin
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 12, color: "var(--muted)" }}>
                              {u.name || u.userId} · {u.onboardingComplete ? "Onboarded" : "Onboarding pending"}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={u.isActive ? "badge" : "badge warn"}>
                          {u.isActive ? "Active" : "Paused"}
                        </span>
                      </td>
                      <td style={{ color: "var(--muted)", fontSize: 12.5 }}>
                        {u.lastRunAt ? new Date(u.lastRunAt).toLocaleString() : "Never"}
                      </td>
                      <td>
                        <strong>{u.jobsMatched}</strong> <span style={{ color: "var(--muted)" }}>/ {u.appliedCount}</span>
                      </td>
                      <td style={{ minWidth: 140 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                          <span style={{ fontWeight: 600 }}>{u.llmCallsToday} / {limit}</span>
                          <span style={{ color: "var(--muted)" }}>{pct}%</span>
                        </div>
                        <div style={{ height: 6, borderRadius: 999, background: "#eef4f6", overflow: "hidden" }}>
                          <div
                            style={{
                              width: `${pct}%`,
                              height: "100%",
                              borderRadius: 999,
                              background: pct >= 90 ? "var(--warn)" : "var(--primary)",
                            }}
                          />
                        </div>
                      </td>
                      <td style={{ maxWidth: 220 }}>
                        {u.lastError ? (
                          <span className="badge warn" title={u.lastError}>
                            {u.lastError.slice(0, 40)}{u.lastError.length > 40 ? "…" : ""}
                          </span>
                        ) : (
                          <span style={{ color: "var(--muted)", fontSize: 12.5 }}>None</span>
                        )}
                      </td>
                      <td>
                        <button
                          className={u.isActive ? "btn sm" : "btn primary sm"}
                          disabled={busyId === u.userId}
                          onClick={() => handleToggle(u.userId)}
                        >
                          {busyId === u.userId ? "..." : u.isActive ? "Pause" : "Resume"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
