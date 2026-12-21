import React, { useState } from "react";
import { Link } from "react-router-dom";

const CATEGORIES = [
  { title: "Software Engineering", sub: "Full Stack, Backend, AI" },
  { title: "Product & Design", sub: "PM, UI/UX, Research" },
  { title: "Data & Analytics", sub: "Data Science, ML, BI" },
  { title: "Marketing", sub: "Growth, Content, Brand" },
  { title: "Sales", sub: "Account Exec, SDR" },
  { title: "Finance & Strategy", sub: "Analyst, FP&A, Ops" },
  { title: "Operations", sub: "Supply Chain, BizOps" },
  { title: "All Categories →", sub: "Explore 1,000+ ATS boards" },
];

const FAQS = [
  {
    q: "Is Fast Apply free to use?",
    a: "Yes! Sign in with Google, connect Telegram, and use your own free Groq API key (BYOK) + local Chrome Extension at $0.",
  },
  {
    q: "Does AI invent fake skills on my resume?",
    a: "Never. Our LangGraph Truthfulness Validator checks every tailored bullet against your verified Master Profile and blocks any unverified claim.",
  },
  {
    q: "How does the 1-Click Autofill Extension work?",
    a: "When you open a Greenhouse, Lever, or Workday application page, click Autofill Application in Chrome to fill fields and attach your tailored PDF.",
  },
  {
    q: "How do you get fresh jobs without spam?",
    a: "We pull fresh 24–48h openings directly from official company ATS boards (Greenhouse, Lever, Ashby, Workday) and your job alert emails.",
  },
  {
    q: "Does it send emails or submit applications without asking me?",
    a: "No. You approve matches in 1 tap on Telegram, review autofilled forms before clicking Submit, and recruiter replies are saved as Gmail Drafts only.",
  },
];

export default function HomePage() {
  const [openFaq, setOpenFaq] = useState(0);

  return (
    <>
      {/* 1. HERO + PROOF */}
      <div className="container">
        <section className="hero">
          <div className="hero-enter">
            <h1>Get hired 3x faster with your AI job search partner.</h1>
            <p className="hero-sub">
              Find jobs that fit your experience, tailor your resume truthfully, and choose how to apply.
            </p>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <Link to="/login" className="btn cta">
                <span aria-hidden="true" className="cta-glow" />
                <span aria-hidden="true" className="cta-ring" />
                <span style={{ position: "relative" }}>Try for free</span>
              </Link>
            </div>
            <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: "var(--muted)" }}>
              <span style={{ color: "#f59e0b", letterSpacing: 1 }}>★★★★★</span>
              <strong>4.9/5</strong>
              <span>·</span>
              <span>Trusted by job seekers</span>
            </div>

            <div style={{ marginTop: 56 }}>
              <h2 style={{ fontSize: "clamp(26px, 3.2vw, 38px)", fontWeight: 600, color: "var(--heading)", margin: "0 0 8px", lineHeight: 1.18 }}>
                90% of your job search automated with one profile.
              </h2>
              <div className="proof-grid" style={{ gridTemplateColumns: "1fr", gap: 16, borderTop: "none", paddingTop: 16 }}>
                <div style={{ borderBottom: "1px solid var(--border)", paddingBottom: 12 }}>
                  <div className="proof-num">5+ hours</div>
                  <div className="proof-label">Saved on job applications each week</div>
                </div>
                <div style={{ borderBottom: "1px solid var(--border)", paddingBottom: 12 }}>
                  <div className="proof-num">3×</div>
                  <div className="proof-label">Higher interview rate with tailored resumes</div>
                </div>
                <div>
                  <div className="proof-num">10-Min</div>
                  <div className="proof-label">Interview cheat sheet generated per role</div>
                </div>
              </div>
            </div>
          </div>

          <div className="hero-visual">
            <div className="hero-backdrop" />
            <div className="hero-main-card">
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 14, color: "var(--heading)" }}>
                Your Daily Job Matches
              </div>
              <div className="card" style={{ padding: 12, marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong style={{ fontSize: 13.5 }}>Razorpay · Full Stack Engineer</strong>
                  <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Bengaluru · 92% Match</div>
                </div>
                <span className="btn primary sm" style={{ padding: "5px 12px" }}>Apply</span>
              </div>
              <div className="card" style={{ padding: 12, marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong style={{ fontSize: 13.5 }}>Postman · Backend Engineer</strong>
                  <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Remote · 88% Match</div>
                </div>
                <span className="badge">88%</span>
              </div>
              <div className="card" style={{ padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong style={{ fontSize: 13.5 }}>Linear · Product Engineer</strong>
                  <div style={{ fontSize: 11.5, color: "var(--muted)" }}>Remote · 85% Match</div>
                </div>
                <span className="badge">85%</span>
              </div>
            </div>
            <div style={{ textAlign: "center", marginTop: 14 }}>
              <span className="float-pill">⚡ 1-Click Chrome Autofill</span>
            </div>
          </div>
        </section>
      </div>

      {/* 2. FRESH ROLES DARK PANEL */}
      <section className="dark-panel" style={{ marginTop: 10 }}>
        <div className="dark-inner">
          <div style={{ textAlign: "center" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: "clamp(30px, 4.2vw, 52px)", fontWeight: 500 }}>
              Fresh roles, added hourly
            </h2>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 10, fontSize: 13, letterSpacing: "0.06em", color: "#cbd5e1" }}>
              <span>NEW JOBS ADDED TODAY</span>
              <span style={{ background: "#f8fafc", color: "#1b232c", fontWeight: 700, padding: "2px 10px", borderRadius: 6 }}>1,240+</span>
            </div>
          </div>
          <div className="role-grid">
            {CATEGORIES.map((c) => (
              <Link key={c.title} to="/login" className="role-card">
                <div style={{ fontSize: 15, fontWeight: 600, color: "#fff" }}>{c.title}</div>
                <div style={{ fontSize: 12.5, color: "#94a3b8" }}>{c.sub}</div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* 3. AGENT SHOWCASE */}
      <div className="container" style={{ paddingTop: 64 }}>
        <div className="section-head">
          <h2>
            Job searching is busywork.<br />
            <span className="cyan-text">Your Copilot agent takes it on.</span>
          </h2>
        </div>

        <div className="feature-split">
          <div>
            <h3 style={{ fontSize: 28, margin: "0 0 12px", color: "var(--heading)" }}>
              Let Copilot prep &amp; tailor jobs for you
            </h3>
            <p style={{ fontSize: 15, color: "var(--muted)", lineHeight: 1.6, margin: "0 0 20px" }}>
              Every day, our agents discover fresh roles, match them against your skills, and prepare truthful tailored PDFs ready for 1-click apply.
            </p>
            <Link to="/login" className="btn primary">Start for free</Link>
          </div>
          <div className="card soft">
            <div style={{ fontWeight: 700, marginBottom: 12 }}>Software Engineer · Jobgether</div>
            <div className="card" style={{ padding: 12, marginBottom: 8 }}>✓ Preparing application</div>
            <div className="card" style={{ padding: 12, marginBottom: 8 }}>✓ Tailoring resume (0 fake claims)</div>
            <div className="card" style={{ padding: 12, marginBottom: 8 }}>✓ Saving PDF to your Google Drive</div>
            <div className="card" style={{ padding: 12 }}>⚡ Ready for 1-Click Autofill</div>
          </div>
        </div>

        <div className="feature-split">
          <div className="card soft">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <span className="badge">Strong Match</span>
              <strong style={{ fontSize: 22, color: "var(--success)" }}>92 / 100</strong>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {["Node.js", "React", "MongoDB", "LangGraph", "REST APIs", "Docker"].map((s) => (
                <span key={s} className="badge teal">{s}</span>
              ))}
            </div>
          </div>
          <div>
            <h3 style={{ fontSize: 24, margin: "0 0 10px", color: "var(--heading)" }}>
              Truthful keyword &amp; JD matching
            </h3>
            <p style={{ fontSize: 14.5, color: "var(--muted)", lineHeight: 1.6, margin: 0 }}>
              Highlights the exact verified skills and projects recruiters look for—never inventing fake experience.
            </p>
          </div>
        </div>
      </div>

      {/* 4. TESTIMONIALS & LOGOS DARK PANEL */}
      <section className="dark-panel">
        <div className="dark-inner">
          <div style={{ textAlign: "center", marginBottom: 36 }}>
            <h2 style={{ margin: 0, fontSize: "clamp(26px, 3.6vw, 42px)", fontWeight: 500 }}>
              Helping job seekers <span className="cyan-text">move forward.</span>
            </h2>
          </div>
          <div className="grid-2">
            <div className="role-card">
              <p style={{ margin: 0, fontSize: 16, lineHeight: 1.6, color: "#f8fafc" }}>
                “Hands down the best platform for matching fresh roles and tailoring truthful resumes in seconds.”
              </p>
              <div style={{ fontSize: 12.5, color: "#94a3b8" }}>Full Stack Engineer · Bengaluru</div>
            </div>
            <div className="role-card">
              <p style={{ margin: 0, fontSize: 16, lineHeight: 1.6, color: "#f8fafc" }}>
                “I saved hours every week—1-tap Telegram approvals plus the 10-Min Prep sheet got me interview ready fast.”
              </p>
              <div style={{ fontSize: 12.5, color: "#94a3b8" }}>Software Engineer · Hyderabad</div>
            </div>
          </div>
          <div style={{ textAlign: "center", marginTop: 40, fontSize: 13, color: "#94a3b8" }}>
            Companies tracked across Greenhouse, Lever, Ashby &amp; Workday:
            <div style={{ display: "flex", justifyContent: "center", gap: 28, flexWrap: "wrap", marginTop: 14, fontWeight: 700, color: "#cbd5e1" }}>
              <span>Razorpay</span><span>Postman</span><span>Swiggy</span><span>Linear</span><span>Stripe</span><span>Airbnb</span>
            </div>
          </div>
        </div>
      </section>

      {/* 5. EVERYTHING ELSE + TELEGRAM IN POCKET + FAQ */}
      <div className="container" style={{ paddingTop: 64 }}>
        <div className="section-head">
          <h2>Everything else your job search needs</h2>
        </div>
        <div className="grid-2" style={{ marginBottom: 48 }}>
          <div className="card soft">
            <h3 style={{ margin: "0 0 8px", fontSize: 18 }}>Track every application</h3>
            <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "var(--muted)" }}>
              Automatic Gmail monitoring updates statuses from Applied → Interviewing and saves follow-up drafts.
            </p>
            <div className="card" style={{ padding: 12, fontSize: 13 }}>
              <span className="badge">Interviewing</span> &nbsp;NovaAI Labs · Reply draft saved
            </div>
          </div>
          <div className="card soft">
            <h3 style={{ margin: "0 0 8px", fontSize: 18 }}>10-Minute Interview Prep</h3>
            <p style={{ margin: "0 0 14px", fontSize: 13.5, color: "var(--muted)" }}>
              Get core revision topics, skill gaps, project pitch &amp; likely questions for every role.
            </p>
            <div className="card" style={{ padding: 12, fontSize: 13 }}>
              <span className="badge teal">82/100 Score</span> &nbsp;3 core topics ready to revise
            </div>
          </div>
        </div>

        <div className="feature-split" style={{ marginBottom: 56 }}>
          <div>
            <h2 style={{ fontSize: 32, margin: "0 0 10px", color: "var(--heading)" }}>Your job search in your pocket</h2>
            <p style={{ fontSize: 15, color: "var(--muted)", lineHeight: 1.6, margin: "0 0 20px" }}>
              Receive instant match cards on Telegram. Approve or skip in 1 tap—right from your phone.
            </p>
            <Link to="/login" className="btn primary">Connect Telegram Free</Link>
          </div>
          <div className="hero-card" style={{ textAlign: "center" }}>
            <div className="card" style={{ maxWidth: 300, margin: "0 auto", textAlign: "left", padding: 16 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)" }}>@My_Job_Applying_bot</div>
              <div style={{ fontSize: 13, margin: "8px 0" }}>
                <strong>New Match (88/100)</strong><br />Razorpay · Full Stack Engineer
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <span className="btn primary sm">✓ Approve</span>
                <span className="btn sm">Skip</span>
              </div>
            </div>
          </div>
        </div>

        {/* FAQ */}
        <div className="section-head">
          <h2>Got questions?</h2>
        </div>
        <div className="faq-list">
          {FAQS.map((item, idx) => (
            <div key={item.q} className="faq-item" onClick={() => setOpenFaq(openFaq === idx ? -1 : idx)}>
              <div className="faq-q">
                <span>{item.q}</span>
                <span>{openFaq === idx ? "−" : "+"}</span>
              </div>
              {openFaq === idx && <div className="faq-a">{item.a}</div>}
            </div>
          ))}
        </div>

        <div style={{ textAlign: "center", marginTop: 56 }}>
          <h2 style={{ fontSize: 32, margin: "0 0 18px", color: "var(--heading)" }}>
            Get hired 3x faster with your AI job search partner.
          </h2>
          <Link to="/login" className="btn cta">
            <span aria-hidden="true" className="cta-glow" />
            <span aria-hidden="true" className="cta-ring" />
            <span style={{ position: "relative" }}>Try for free</span>
          </Link>
        </div>
      </div>

      {/* DARK FOOTER */}
      <footer className="dark-footer">
        <div className="footer-grid">
          <div className="footer-col">
            <h4>Features</h4>
            <Link to="/extension">Autofill Copilot</Link>
            <Link to="/how-it-works">Tailored Resumes</Link>
            <Link to="/dashboard">10-Min Interview Prep</Link>
          </div>
          <div className="footer-col">
            <h4>Opportunities</h4>
            <Link to="/login">Software Engineering</Link>
            <Link to="/login">Data &amp; AI</Link>
            <Link to="/login">Remote Roles</Link>
          </div>
          <div className="footer-col">
            <h4>Toolkit</h4>
            <Link to="/extension">Chrome Extension</Link>
            <Link to="/onboarding">Telegram Bot</Link>
            <Link to="/settings">Preferences</Link>
          </div>
          <div className="footer-col">
            <h4>Account</h4>
            <Link to="/login">Sign in</Link>
            <Link to="/how-it-works">How It Works</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
