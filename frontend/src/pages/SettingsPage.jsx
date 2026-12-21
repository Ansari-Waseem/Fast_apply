import React, { useState } from "react";
import { api } from "../api.js";

export default function SettingsPage({ me, refreshMe }) {
  const prefs = me?.preferences ?? {};
  const [roles, setRoles] = useState((prefs.targetRoles || []).join(", ") || "Full Stack Engineer, Node.js Developer");
  const [locations, setLocations] = useState((prefs.locations || []).join(", ") || "Bengaluru, Hyderabad, Remote");
  const [dailyCap, setDailyCap] = useState(prefs.dailyApplications || 10);
  const [minScore, setMinScore] = useState(prefs.minMatchScore || 70);
  const [groqKey, setGroqKey] = useState("");
  const [saved, setSaved] = useState("");
  const [resumeMsg, setResumeMsg] = useState("");

  async function handleResumeChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResumeMsg("Parsing new resume PDF...");
    try {
      await api.uploadResume(file);
      await refreshMe?.();
      setResumeMsg("Master Resume updated ✓ Next scan will use your new skills & RAG profile.");
    } catch (err) {
      setResumeMsg(err.message);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaved("");
    await api.savePreferences({
      targetRoles: roles,
      locations,
      dailyApplications: Number(dailyCap),
      minMatchScore: Number(minScore),
      groqApiKey: groqKey || undefined,
    });
    await refreshMe?.();
    setSaved("Preferences saved ✓");
  }

  return (
    <div className="container" style={{ maxWidth: 760 }}>
      <div className="card">
        <h2 style={{ margin: "0 0 6px", color: "var(--heading)" }}>Copilot Settings</h2>
        <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--muted)" }}>
          Account: <strong>{me?.email}</strong>
        </p>

        <div className="card soft" style={{ padding: 14, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <strong>Master Resume (PDF)</strong>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
              {me?.skillsPreview?.length
                ? `Current skills: ${me.skillsPreview.join(", ")}`
                : "Upload your resume PDF to update your matching profile."}
            </div>
            {resumeMsg && <div style={{ fontSize: 12.5, color: "var(--success)", marginTop: 4, fontWeight: 600 }}>{resumeMsg}</div>}
          </div>
          <label className="btn sm" style={{ cursor: "pointer" }}>
            Replace Resume PDF
            <input type="file" accept=".pdf" style={{ display: "none" }} onChange={handleResumeChange} />
          </label>
        </div>

        <form onSubmit={handleSave}>
          <div className="form-grid">
            <div className="field">
              <label>Target Roles (comma-separated)</label>
              <input value={roles} onChange={(e) => setRoles(e.target.value)} required />
            </div>
            <div className="field">
              <label>Preferred Locations</label>
              <input value={locations} onChange={(e) => setLocations(e.target.value)} required />
            </div>
            <div className="field">
              <label>Daily Applications Cap</label>
              <select value={dailyCap} onChange={(e) => setDailyCap(e.target.value)}>
                <option value={5}>5 per day</option>
                <option value={10}>10 per day</option>
                <option value={15}>15 per day</option>
              </select>
            </div>
            <div className="field">
              <label>Minimum Match Score (%)</label>
              <input type="number" min="40" max="95" value={minScore} onChange={(e) => setMinScore(e.target.value)} />
            </div>
          </div>

          <div className="field" style={{ marginTop: 14 }}>
            <label>Update Groq API Key (BYOK — leave blank to keep current)</label>
            <input type="password" placeholder="gsk_..." value={groqKey} onChange={(e) => setGroqKey(e.target.value)} />
          </div>

          {saved && <div style={{ marginTop: 12, fontSize: 13, color: "var(--success)", fontWeight: 600 }}>{saved}</div>}

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}>
            <button type="submit" className="btn primary">Save Settings</button>
          </div>
        </form>
      </div>
    </div>
  );
}
