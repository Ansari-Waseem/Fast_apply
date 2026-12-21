import React, { useEffect, useState } from "react";
import { api } from "../api.js";

export default function EmailsPage({ me }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    api.dashboard().then(setData).catch(() => {});
  }, []);

  const emails = data?.emailsList || [];
  const drafts = data?.draftsList || [];
  const badges = data?.badges ?? me?.badges ?? {};

  return (
    <div className="container">
      <div className="card" style={{ marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20, color: "var(--heading)" }}>Gmail Monitoring &amp; Recruiter Replies</h2>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
              Tracks recruiter responses, updates application status, and saves interview/follow-up drafts (never auto-sent).
            </div>
          </div>
          <span className={badges.googleConnected ? "badge" : "badge warn"}>
            {badges.googleConnected ? "Gmail Monitoring Active ✓" : "Connect Google Required"}
          </span>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <h3 style={{ margin: "0 0 8px", fontSize: 16, color: "var(--heading)" }}>
          Interview &amp; Follow-Up Gmail Drafts ({drafts.length})
        </h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th>Role</th>
                <th>Status</th>
                <th>Follow-Ups</th>
                <th>Draft / Proposed Slots</th>
              </tr>
            </thead>
            <tbody>
              {drafts.length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: "center", color: "var(--muted)" }}>No recruiter interview or follow-up drafts yet.</td></tr>
              ) : (
                drafts.map((d) => (
                  <tr key={d.applicationId}>
                    <td><strong>{d.company}</strong></td>
                    <td>{d.title}</td>
                    <td><span className="badge teal">{d.status}</span></td>
                    <td>{d.followUpCount}</td>
                    <td>{(d.proposedSlots || []).length ? d.proposedSlots.join(" | ") : d.pendingDraftStatus}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3 style={{ margin: "0 0 8px", fontSize: 16, color: "var(--heading)" }}>
          Scanned Recruiter &amp; Alert Emails ({emails.length})
        </h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>From</th>
                <th>Subject</th>
                <th>Category</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {emails.length === 0 ? (
                <tr><td colSpan="5" style={{ textAlign: "center", color: "var(--muted)" }}>No scanned emails recorded yet.</td></tr>
              ) : (
                emails.map((em) => (
                  <tr key={em.messageId}>
                    <td>{em.date ? new Date(em.date).toLocaleDateString() : "—"}</td>
                    <td>{em.from}</td>
                    <td><strong>{em.subject}</strong></td>
                    <td><span className="badge teal">{em.classification}</span></td>
                    <td>{em.summary || "—"}</td>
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
