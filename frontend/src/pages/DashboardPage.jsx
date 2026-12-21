import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api.js";
import CompanyIcon from "../components/CompanyIcon.jsx";

export default function DashboardPage({ me }) {
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [prepJob, setPrepJob] = useState(null);
  const [compareJob, setCompareJob] = useState(null);
  const [compareMode, setCompareMode] = useState("diff");
  const [pdfDiff, setPdfDiff] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const res = await api.dashboard();
    setData(res);
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function handleScanNow() {
    setBusy(true);
    try {
      await api.scanNow();
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle() {
    await api.toggleAutomation();
    await load();
  }

  async function handleOpenCompare(job) {
    setCompareJob(job);
    setCompareMode("diff");
    setPdfDiff(null);
    api.pdfDiff(job.jobId).then(setPdfDiff).catch(() => setPdfDiff({ beforeLines: [], afterLines: [] }));
  }

  const b = data?.badges ?? me?.badges ?? {};
  const k = data?.kpis ?? {};
  const auto = data?.automation ?? {};
  const matchedJobs = (data?.jobsList || []).filter(
    (j) =>
      (j.matchScore ?? 0) >= 70 ||
      ["awaiting_approval", "prepared", "applied", "interview", "needs_manual"].includes(j.status)
  );

  return (
    <div className="container">
      <div className="grid-3" style={{ marginBottom: 18 }}>
        <div className="card kpi-link" onClick={() => nav("/scanned")}>
          <div className="kpi-label">Jobs Scanned →</div>
          <div className="kpi-val">{k.scannedCount ?? 0}</div>
        </div>
        <div className="card kpi-link" onClick={() => nav("/dashboard")}>
          <div className="kpi-label">Matches &amp; Tailored PDFs</div>
          <div className="kpi-val">{k.matchedCount ?? 0} / {k.pdfsReadyCount ?? 0}</div>
        </div>
        <div className="card kpi-link" onClick={() => nav("/emails")}>
          <div className="kpi-label">Gmail &amp; Interviews →</div>
          <div className="kpi-val">{k.appliedCount ?? 0} / {k.interviewCount ?? 0}</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span className={b.googleConnected ? "badge" : "badge warn"}>Google {b.googleConnected ? "✓" : "!"}</span>
            <span className={b.telegramConnected ? "badge" : "badge warn"}>Telegram {b.telegramConnected ? "✓" : "!"}</span>
            <span className={b.resumeUploaded ? "badge" : "badge warn"}>Resume {b.resumeUploaded ? "✓" : "!"}</span>
            <span className={b.aiKeySet ? "badge" : "badge warn"}>AI Key {b.aiKeySet ? "✓" : "!"}</span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn sm" onClick={handleToggle}>
              Automation: {auto.isActive ? "ON" : "PAUSED"}
            </button>
            <button className="btn primary sm" onClick={handleScanNow} disabled={busy}>
              {busy ? "Scanning..." : "Run Scan Now"}
            </button>
          </div>
        </div>

        <div style={{ marginTop: 12, fontSize: 12.5, color: "var(--muted)" }}>
          Status: <strong>{auto.lastRunStatus || "Ready"}</strong>
          {auto.lastRunAt ? ` · Last run: ${new Date(auto.lastRunAt).toLocaleString()}` : ""}
        </div>
      </div>

      <div className="card">
        <div style={{ marginBottom: 6 }}>
          <h3 style={{ margin: 0, fontSize: 16, color: "var(--heading)" }}>
            Matched Jobs &amp; Ready PDFs ({matchedJobs.length})
          </h3>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th>Role</th>
                <th>Match</th>
                <th>Status</th>
                <th>Resume</th>
                <th>Apply</th>
                <th>Prep</th>
              </tr>
            </thead>
            <tbody>
              {matchedJobs.length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ textAlign: "center", color: "var(--muted)" }}>
                    No ≥70% matches yet — click <strong>Run Scan Now</strong> or view{" "}
                    <Link to="/scanned" style={{ color: "var(--primary-bright)", fontWeight: 600 }}>Scanned Jobs</Link>.
                  </td>
                </tr>
              ) : (
                matchedJobs.map((j) => (
                  <tr key={j.jobId}>
                    <td>
                      <div className="company-cell">
                        <CompanyIcon name={j.company} />
                        <strong>{j.company}</strong>
                      </div>
                    </td>
                    <td>{j.title}</td>
                    <td><span className="badge">{j.matchScore}%</span></td>
                    <td>{j.status}</td>
                    <td>
                      {j.drivePdfUrl ? (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <a href={j.drivePdfUrl} target="_blank" rel="noreferrer" style={{ color: "var(--primary-bright)", fontWeight: 600 }}>
                            Open PDF
                          </a>
                          {j.hasCompare && (
                            <button className="btn sm" onClick={() => handleOpenCompare(j)}>
                              Compare
                            </button>
                          )}
                        </div>
                      ) : "—"}
                    </td>
                    <td>
                      {j.applyUrl ? (
                        <a href={j.applyUrl} target="_blank" rel="noreferrer" style={{ color: "var(--primary-bright)", fontWeight: 600 }}>
                          Apply Link
                        </a>
                      ) : "—"}
                    </td>
                    <td>
                      {j.interviewPrep ? (
                        <button className="btn sm" onClick={() => setPrepJob(j)}>10-Min Prep</button>
                      ) : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {compareJob && (
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: 1180, padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
              <div>
                <strong style={{ fontSize: 16, color: "var(--heading)" }}>
                  Compare Resumes — {compareJob.company} · {compareJob.title}
                </strong>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button
                  className={`btn sm ${compareMode === "diff" ? "primary" : ""}`}
                  onClick={() => setCompareMode("diff")}
                >
                  Highlighted Line Diff
                </button>
                <button
                  className={`btn sm ${compareMode === "pdf" ? "primary" : ""}`}
                  onClick={() => setCompareMode("pdf")}
                >
                  Raw PDFs
                </button>
                <button className="btn sm" onClick={() => setCompareJob(null)}>✕</button>
              </div>
            </div>

            {compareMode === "diff" ? (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10, fontSize: 12, color: "var(--muted)" }}>
                  <span style={{ background: "#dff9ff", color: "#0a88a4", padding: "2px 8px", borderRadius: 4, fontWeight: 600 }}>
                    Cyan Line Highlight
                  </span>
                  <span>= New or tailored line in your new Resume PDF</span>
                </div>
                <div className="grid-2" style={{ gap: 14 }}>
                  <div className="card" style={{ padding: 16, maxHeight: "66vh", overflowY: "auto", background: "#fcfcfd" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 10 }}>
                      BEFORE — MASTER RESUME
                    </div>
                    {!pdfDiff ? (
                      <div style={{ fontSize: 13, color: "var(--muted)" }}>Extracting PDF lines...</div>
                    ) : (
                      (pdfDiff.beforeLines || []).map((l, i) => (
                        <div
                          key={i}
                          style={{
                            fontSize: 12,
                            lineHeight: 1.55,
                            padding: "2px 6px",
                            borderRadius: 4,
                            marginBottom: 2,
                            background: l.changed ? "#f1f5f9" : "transparent",
                            color: l.changed ? "#64748b" : "var(--text)",
                          }}
                        >
                          {l.text}
                        </div>
                      ))
                    )}
                  </div>

                  <div className="card" style={{ padding: 20, maxHeight: "66vh", overflowY: "auto", border: "1.5px solid #cffafe", borderRadius: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#0e7490", marginBottom: 12 }}>
                      AFTER — TAILORED RESUME (CHANGES HIGHLIGHTED)
                    </div>
                    {!pdfDiff ? (
                      <div style={{ fontSize: 13, color: "var(--muted)" }}>Comparing PDF lines...</div>
                    ) : (
                      (() => {
                        const beforeWordSet = new Set(
                          (pdfDiff.beforeLines || [])
                            .flatMap((b) => b.text.toLowerCase().split(/\s+/))
                            .map((w) => w.replace(/[^a-z0-9.+#-]/g, ""))
                            .filter(Boolean)
                        );
                        return (pdfDiff.afterLines || []).map((l, i) => (
                          <div key={i} style={{ fontSize: 12.5, lineHeight: 1.7, marginBottom: 4, color: "var(--text)" }}>
                            {!l.changed ? (
                              l.text
                            ) : (
                              l.text.split(/(\s+)/).map((tok, ti) => {
                                const clean = tok.toLowerCase().replace(/[^a-z0-9.+#-]/g, "");
                                const isNewWord = clean.length > 0 && !beforeWordSet.has(clean);
                                return isNewWord ? (
                                  <mark
                                    key={ti}
                                    style={{
                                      background: "#cffafe",
                                      color: "#0e7490",
                                      padding: "1px 3px",
                                      borderRadius: 3,
                                      fontWeight: 500,
                                    }}
                                  >
                                    {tok}
                                  </mark>
                                ) : (
                                  <React.Fragment key={ti}>{tok}</React.Fragment>
                                );
                              })
                            )}
                          </div>
                        ));
                      })()
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="grid-2" style={{ gap: 14 }}>
                <div className="card soft" style={{ padding: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 8 }}>
                    BEFORE — MASTER RESUME PDF
                  </div>
                  <iframe
                    title="Master Resume PDF"
                    src="/api/dashboard/master-pdf#toolbar=0&navpanes=0&view=FitH"
                    style={{ width: "100%", height: "68vh", border: "1px solid var(--border)", borderRadius: 10, background: "#fff" }}
                  />
                </div>

                <div className="card soft" style={{ padding: 10, borderColor: "var(--primary-light)" }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)", marginBottom: 8 }}>
                    AFTER — TAILORED RESUME PDF
                  </div>
                  <iframe
                    title="Tailored Resume PDF"
                    src={
                      compareJob.drivePdfUrl?.startsWith("/api/")
                        ? `${compareJob.drivePdfUrl}#toolbar=0&navpanes=0&view=FitH`
                        : compareJob.drivePdfUrl
                    }
                    style={{ width: "100%", height: "68vh", border: "1px solid var(--border)", borderRadius: 10, background: "#fff" }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {prepJob && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <div>
                <strong>10-Min Interview Cheat Sheet</strong>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{prepJob.company} · {prepJob.title}</div>
              </div>
              <button className="btn sm" onClick={() => setPrepJob(null)}>✕</button>
            </div>
            <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
              <strong>Revise Before Interview:</strong>
              <ul>{(prepJob.interviewPrep.reviseTopics || []).map((t, i) => <li key={i}>{t}</li>)}</ul>
              <strong>Brush Up (Gap):</strong>
              <ul>{(prepJob.interviewPrep.gapTopics || []).map((t, i) => <li key={i}>{t}</li>)}</ul>
              {prepJob.interviewPrep.projectToPitch && (
                <p><strong>Project to Pitch:</strong> {prepJob.interviewPrep.projectToPitch}</p>
              )}
              <strong>Likely Questions:</strong>
              <ul>{(prepJob.interviewPrep.likelyQuestions || []).map((q, i) => <li key={i}>{q}</li>)}</ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
