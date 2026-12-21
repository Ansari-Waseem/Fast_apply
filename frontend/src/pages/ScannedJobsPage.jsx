import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import CompanyIcon from "../components/CompanyIcon.jsx";

function StatusPieChart({ slices }) {
  const total = slices.reduce((s, x) => s + x.count, 0) || 1;
  const r = 56;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="chart-grid">
      <div style={{ display: "flex", justifyContent: "center" }}>
        <svg width="164" height="164" viewBox="0 0 164 164" role="img" aria-label="Job scan breakdown">
          <circle cx="82" cy="82" r={r} fill="none" stroke="#eceff5" strokeWidth="22" />
          {slices.map((s) => {
            if (!s.count) return null;
            const len = (s.count / total) * circ;
            const el = (
              <circle
                key={s.label}
                cx="82"
                cy="82"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth="22"
                strokeDasharray={`${len} ${circ - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 82 82)"
              />
            );
            offset += len;
            return el;
          })}
          <text x="82" y="78" textAnchor="middle" fontSize="22" fontWeight="800" fill="#1b232c">
            {slices.reduce((s, x) => s + x.count, 0)}
          </text>
          <text x="82" y="96" textAnchor="middle" fontSize="11" fill="#6b727f">
            Total Scanned
          </text>
        </svg>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        {slices.map((s) => {
          const pct = Math.round((s.count / total) * 100);
          return (
            <div key={s.label} className="card soft" style={{ padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, fontWeight: 600 }}>
                <span style={{ width: 10, height: 10, borderRadius: 999, background: s.color, display: "inline-block" }} />
                <span>{s.label}</span>
              </div>
              <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700, color: "var(--heading)" }}>
                {s.count} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>({pct}%)</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function ScannedJobsPage() {
  const [jobs, setJobs] = useState([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("filtered");

  useEffect(() => {
    api.dashboard().then((res) => setJobs(res.jobsList || [])).catch(() => {});
  }, []);

  const matchedCount = jobs.filter((j) => (j.matchScore ?? 0) >= 70 || ["prepared", "applied", "awaiting_approval", "interview"].includes(j.status)).length;
  const filteredCount = jobs.filter((j) => j.status === "filtered").length;
  const failedCount = jobs.filter((j) => j.status === "failed").length;
  const pendingCount = Math.max(0, jobs.length - matchedCount - filteredCount - failedCount);

  const slices = [
    { label: "Matched (≥70%)", count: matchedCount, color: "#1e9e6a" },
    { label: "Filtered Out", count: filteredCount, color: "#12a1c0" },
    { label: "Discovered / Queue", count: pendingCount, color: "#94a3b8" },
    { label: "Failed / Skipped", count: failedCount, color: "#f59e0b" },
  ];

  const visible = jobs.filter((j) => {
    if (statusFilter === "all") {
      // Keep matched/prepared jobs on Dashboard only unless explicitly filtered
    } else if (j.status !== statusFilter) {
      return false;
    }
    if (query.trim() && !`${j.company} ${j.title} ${j.location} ${j.source}`.toLowerCase().includes(query.toLowerCase())) {
      return false;
    }
    return true;
  });

  return (
    <div className="container">
      <div className="card" style={{ marginBottom: 18 }}>
        <div style={{ marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 20, color: "var(--heading)" }}>All Scanned Jobs Overview</h2>
          <div style={{ fontSize: 13, color: "var(--muted)" }}>
            Breakdown of fresh 24–48h jobs scanned across ATS boards, LinkedIn &amp; Gmail
          </div>
        </div>

        <StatusPieChart slices={slices} />
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 10 }}>
          <input
            placeholder="Search company, role, source..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ padding: "8px 12px", borderRadius: 999, border: "1px solid var(--border-strong)", minWidth: 230, fontSize: 13 }}
          />
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["filtered", "discovered", "failed", "all"].map((st) => (
              <button
                key={st}
                className={`btn sm ${statusFilter === st ? "primary" : ""}`}
                onClick={() => setStatusFilter(st)}
              >
                {st === "all" ? `All (${jobs.length})` : st}
              </button>
            ))}
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th>Role</th>
                <th>Source</th>
                <th>Score</th>
                <th>Status</th>
                <th>Apply</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr><td colSpan="6" style={{ textAlign: "center", color: "var(--muted)" }}>No scanned jobs match this filter.</td></tr>
              ) : (
                visible.map((j) => (
                  <tr key={j.jobId}>
                    <td>
                      <div className="company-cell">
                        <CompanyIcon name={j.company} />
                        <strong>{j.company}</strong>
                      </div>
                    </td>
                    <td>{j.title}</td>
                    <td><span className="badge teal">{j.source}</span></td>
                    <td><span className="badge">{j.matchScore}%</span></td>
                    <td>{j.status}</td>
                    <td>
                      {j.applyUrl ? (
                        <a href={j.applyUrl} target="_blank" rel="noreferrer" style={{ color: "var(--primary-bright)", fontWeight: 600 }}>
                          Apply Link
                        </a>
                      ) : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
