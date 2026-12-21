import React from "react";
import { Link } from "react-router-dom";

const STEPS = [
  {
    num: "01",
    title: "Connect Google & Telegram",
    desc: "Sign in with Google to use your own Gmail & Drive. Tap once to link Telegram alerts.",
  },
  {
    num: "02",
    title: "Upload Master Resume",
    desc: "Upload your PDF once. Your verified skills & projects are locked as ground truth.",
  },
  {
    num: "03",
    title: "1-Tap Approve Matches",
    desc: "Get high-match 24–48h jobs on Telegram with a tailored PDF ready on your Drive.",
  },
  {
    num: "04",
    title: "1-Click Autofill & Prep",
    desc: "Open the Apply link, click Autofill in Chrome, and review your 10-Min Cheat Sheet.",
  },
];

export default function HowItWorksPage() {
  return (
    <div className="container" style={{ maxWidth: 920 }}>
      <div style={{ textAlign: "center", marginBottom: 34 }}>
        <span className="badge teal" style={{ marginBottom: 10 }}>Simple 4-Step Flow</span>
        <h1 style={{ margin: "0 0 10px", fontSize: 34, color: "var(--heading)" }}>How It Works</h1>
        <p style={{ margin: 0, color: "var(--muted)", fontSize: 15 }}>
          Set up once in 2 minutes—let your copilot handle the daily busywork.
        </p>
      </div>

      <div className="form-grid" style={{ gap: 18 }}>
        {STEPS.map((s) => (
          <div key={s.num} className="card">
            <span className="badge teal" style={{ marginBottom: 10 }}>Step {s.num}</span>
            <h3 style={{ margin: "0 0 6px", fontSize: 17, color: "var(--heading)" }}>{s.title}</h3>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.55 }}>{s.desc}</p>
          </div>
        ))}
      </div>

      <div style={{ textAlign: "center", marginTop: 32 }}>
        <Link to="/login" className="btn cta">Get Started Free →</Link>
      </div>
    </div>
  );
}
