import React, { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";

export default function ExtensionPage({ me }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const res = await api.extensionToken();
    await navigator.clipboard?.writeText(res.token).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 4000);
  }

  return (
    <div className="container" style={{ maxWidth: 860 }}>
      <div className="card">
        <span className="badge teal" style={{ marginBottom: 10 }}>Chrome Extension (Manifest V3)</span>
        <h1 style={{ margin: "0 0 8px", fontSize: 28, color: "var(--heading)" }}>
          1-Click Safe Autofill Copilot
        </h1>
        <p style={{ margin: "0 0 20px", fontSize: 14, color: "var(--muted)", lineHeight: 1.6 }}>
          Autofill Greenhouse, Lever, Workday &amp; career applications with your verified profile and tailored resume PDF in 2 seconds.
        </p>

        {me ? (
          <div className="card soft" style={{ marginBottom: 20, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div>
              <strong>Pair Extension With Your Account</strong>
              <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                Copy your personal token and paste it into the extension popup.
              </div>
            </div>
            <button className="btn primary" onClick={handleCopy}>
              {copied ? "Token Copied ✓" : "Copy Extension Token"}
            </button>
          </div>
        ) : (
          <div style={{ marginBottom: 20 }}>
            <Link to="/login" className="btn cta">Sign in to Pair Extension →</Link>
          </div>
        )}

        <div className="grid-3">
          <div className="card soft">
            <strong>1. Install in Chrome</strong>
            <p style={{ fontSize: 13, color: "var(--muted)", margin: "6px 0 0", lineHeight: 1.5 }}>
              Open <code>chrome://extensions</code>, enable Developer mode, and click <strong>Load unpacked</strong> → select <code>extension/</code>.
            </p>
          </div>
          <div className="card soft">
            <strong>2. Paste Token Once</strong>
            <p style={{ fontSize: 13, color: "var(--muted)", margin: "6px 0 0", lineHeight: 1.5 }}>
              Click the extension icon in Chrome, paste your token, and click <strong>Save Connection</strong>.
            </p>
          </div>
          <div className="card soft">
            <strong>3. Click Autofill</strong>
            <p style={{ fontSize: 13, color: "var(--muted)", margin: "6px 0 0", lineHeight: 1.5 }}>
              On any job Apply form, click <strong>Autofill Application</strong>—fields + tailored PDF attach automatically.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
