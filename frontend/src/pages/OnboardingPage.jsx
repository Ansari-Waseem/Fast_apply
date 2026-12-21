import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api.js";

export default function OnboardingPage({ me, refreshMe }) {
  const nav = useNavigate();
  const [tgLink, setTgLink] = useState("");
  const [roles, setRoles] = useState("Full Stack Engineer, Node.js Developer");
  const [locations, setLocations] = useState("Bengaluru, Hyderabad, Remote");
  const [dailyCap, setDailyCap] = useState(10);
  const [groqKey, setGroqKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const timer = setInterval(() => {
      refreshMe?.().catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [refreshMe]);

  async function handleGetTgLink() {
    const res = await api.telegramLink();
    setTgLink(res.link);
    window.open(res.link, "_blank", "noopener,noreferrer");
  }

  async function handlePdfUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMsg("Parsing resume PDF...");
    try {
      await api.uploadResume(file);
      await refreshMe();
      setMsg("Resume parsed and verified skills locked ✓");
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleLaunch(e) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      await api.savePreferences({
        targetRoles: roles,
        locations,
        dailyApplications: Number(dailyCap),
        groqApiKey: groqKey || undefined,
      });
      await refreshMe();
      nav("/");
    } catch (err) {
      setMsg(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 780 }}>
      <div className="card">
        <h2 style={{ margin: "0 0 6px" }}>Set Up Your Personal Copilot</h2>
        <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--muted)" }}>
          Signed in as <strong>{me?.email}</strong>. Everything runs in your own Google &amp; Telegram.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 18 }}>
          <div className="card" style={{ padding: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <strong>1. Google Account (Gmail + Drive)</strong>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Reads job alerts &amp; saves tailored PDFs</div>
            </div>
            <span className={me?.badges?.googleConnected ? "badge" : "badge warn"}>
              {me?.badges?.googleConnected ? "Connected ✓" : "Missing"}
            </span>
          </div>

          <div className="card" style={{ padding: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <strong>2. Connect Telegram (1-Click)</strong>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                {me?.badges?.telegramConnected ? "Linked to your Telegram ✓" : "Click button and tap Start in Telegram"}
              </div>
              {tgLink && !me?.badges?.telegramConnected && (
                <div style={{ fontSize: 11.5, marginTop: 4 }}>
                  <a href={tgLink} target="_blank" rel="noreferrer">{tgLink}</a>
                </div>
              )}
            </div>
            {me?.badges?.telegramConnected ? (
              <span className="badge">Connected ✓</span>
            ) : (
              <button type="button" className="btn good" onClick={handleGetTgLink}>Connect Telegram</button>
            )}
          </div>

          <div className="card" style={{ padding: 14, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <strong>3. Upload Master Resume (PDF)</strong>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>
                {me?.badges?.resumeUploaded
                  ? `Skills locked: ${(me.skillsPreview || []).join(", ")}`
                  : "AI only tailors using verified items from your PDF"}
              </div>
            </div>
            <label className="btn" style={{ cursor: "pointer" }}>
              {me?.badges?.resumeUploaded ? "Replace PDF" : "Upload PDF"}
              <input type="file" accept=".pdf" style={{ display: "none" }} onChange={handlePdfUpload} />
            </label>
          </div>
        </div>

        <form onSubmit={handleLaunch}>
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
              <label>Your Free Groq API Key (BYOK)</label>
              <input
                type="password"
                placeholder="gsk_..."
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
              />
            </div>
          </div>

          {msg && <div style={{ marginTop: 12, fontSize: 13, color: "var(--good)" }}>{msg}</div>}

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 18 }}>
            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? "Saving..." : "Save & Launch My Copilot →"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
