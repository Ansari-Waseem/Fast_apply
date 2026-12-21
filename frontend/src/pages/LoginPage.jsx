import React from "react";

export default function LoginPage() {
  const googleAuthHref = `${import.meta.env.VITE_API_URL || ""}/auth/google`;

  return (
    <div className="container" style={{ maxWidth: 460, marginTop: 48 }}>
      <div className="card" style={{ textAlign: "center", padding: 34 }}>
        <span className="badge teal" style={{ marginBottom: 14 }}>
          Free AI Job Copilot
        </span>
        <h1 style={{ margin: "0 0 10px", fontSize: 28, color: "var(--heading)" }}>
          Sign in to Fast Apply
        </h1>
        <p style={{ color: "var(--muted)", fontSize: 14, lineHeight: 1.6, margin: "0 0 24px" }}>
          Connect your Google account to scan your job alerts, save tailored PDFs to your Drive, and track replies.
        </p>
        <a
          href={googleAuthHref}
          className="btn"
          style={{
            width: "100%",
            padding: "13px 18px",
            fontSize: 15,
            fontWeight: 700,
            borderColor: "var(--border-strong)",
          }}
        >
          <span style={{ color: "var(--primary-bright)", fontWeight: 900, fontSize: 17 }}>G</span>
          Continue with Google
        </a>
        <div style={{ marginTop: 14, fontSize: 12, color: "var(--subtle)" }}>
          Secure OAuth 2.0 · We never see your Google password.
        </div>
      </div>
    </div>
  );
}
