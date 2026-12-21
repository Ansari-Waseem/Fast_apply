import React, { useEffect, useState } from "react";
import { api } from "../api.js";

export default function AdminSystemPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  async function load() {
    setLoading(true);
    setErr("");
    try {
      const res = await api.adminSystem();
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

  if (err) {
    return (
      <div className="container">
        <div className="card" style={{ borderColor: "#fecaca", background: "#fef2f2", color: "var(--warn)" }}>
          <strong>System monitor error:</strong> {err}
        </div>
      </div>
    );
  }

  const bySource = data?.bySource || [];
  const recentJobs = data?.recentCentralJobs || [];
  const recentRuns = data?.recentRuns || [];

  return (
    <div className="container">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 18 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, color: "var(--heading)" }}>System &amp; Central Job Pool</h1>
          <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--muted)" }}>
            Shared ATS/LinkedIn job pool (`central_jobs`) and recent multi-agent execution runs.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <a href="http://127.0.0.1:3848/" target="_blank" rel="noreferrer" className="btn sm">
            Open Live Telemetry (3848) ↗
          </a>
          <button className="btn sm" onClick={load} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      <div className="grid-3" style={{ marginBottom: 18 }}>
        <div className="card">
          <div className="kpi-label">Central Pool Jobs</div>
          <div className="kpi-val">{data?.totalCentralJobs ?? 0}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Active ATS / Sources</div>
          <div className="kpi-val">{bySource.length}</div>
        </div>
        <div className="card">
          <div className="kpi-label">Recent System Runs</div>
          <div className="kpi-val">{recentRuns.length}</div>
        </div>
      </div>

      {/* Platform Breakdown */}
      <div className="card" style={{ marginBottom: 18 }}>
        <strong style={{ fontSize: 15 }}>Pool Breakdown by Source</strong>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          {bySource.length === 0 ? (
            <span style={{ color: "var(--muted)", fontSize: 13 }}>No jobs in central_jobs yet.</span>
          ) : (
            bySource.map((s) => (
              <span key={s.source} className="badge teal" style={{ fontSize: 13, padding: "6px 12px" }}>
                {s.source}: <strong>{s.count}</strong>
              </span>
            ))
          )}
        </div>
      </div>

      <div className="grid-2">
        {/* Recent Central Pool Jobs */}
        <div className="card">
          <strong style={{ fontSize: 15 }}>Latest Central Pool Jobs</strong>
          <div className="table-wrap">
            <table style={{ minWidth: 420 }}>
              <thead>
                <tr>
                  <th>Company &amp; Role</th>
                  <th>Source</th>
                  <th>Location</th>
                </tr>
              </thead>
              <tbody>
                {recentJobs.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: "center", color: "var(--muted)", padding: 20 }}>
                      No pooled jobs yet.
                    </td>
                  </tr>
                ) : (
                  recentJobs.map((j) => (
                    <tr key={j.jobId}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{j.company || "Company"}</div>
                        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{j.title}</div>
                      </td>
                      <td><span className="badge teal">{j.source || "unknown"}</span></td>
                      <td style={{ fontSize: 12.5, color: "var(--muted)" }}>{j.location || "Unspecified"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent System Runs */}
        <div className="card">
          <strong style={{ fontSize: 15 }}>Recent Agent Runs</strong>
          <div className="table-wrap">
            <table style={{ minWidth: 420 }}>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>User</th>
                  <th>LLM</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentRuns.length === 0 ? (
                  <tr>
                    <td colSpan={4} style={{ textAlign: "center", color: "var(--muted)", padding: 20 }}>
                      No runs recorded yet.
                    </td>
                  </tr>
                ) : (
                  recentRuns.map((r, idx) => (
                    <tr key={`${r.agent}-${r.startedAt}-${idx}`}>
                      <td style={{ fontWeight: 600 }}>{r.agent}</td>
                      <td style={{ fontSize: 12, color: "var(--muted)" }}>{r.userId || "system"}</td>
                      <td>{r.llmCallsUsed ?? 0}</td>
                      <td>
                        <span className={r.error ? "badge warn" : "badge"}>
                          {r.error ? "Error" : r.status || "done"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
