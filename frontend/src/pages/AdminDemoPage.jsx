import React, { useState } from "react";
import DashboardPage from "./DashboardPage.jsx";
import ScannedJobsPage from "./ScannedJobsPage.jsx";
import EmailsPage from "./EmailsPage.jsx";
import ExtensionPage from "./ExtensionPage.jsx";
import SettingsPage from "./SettingsPage.jsx";
import OnboardingPage from "./OnboardingPage.jsx";

const DEMO_TABS = [
  { id: "dashboard", label: "Dashboard" },
  { id: "scanned", label: "Scanned Jobs" },
  { id: "emails", label: "Gmail & Replies" },
  { id: "extension", label: "Extension" },
  { id: "settings", label: "Settings" },
  { id: "onboarding", label: "Onboarding" },
];

export default function AdminDemoPage({ me, refreshMe }) {
  const [tab, setTab] = useState("dashboard");

  return (
    <div>
      <div className="container" style={{ paddingBottom: 0 }}>
        <div
          className="card soft"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            padding: "12px 18px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="badge teal">User Experience Demo</span>
            <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
              Previewing user-facing screens as {me?.email}
            </span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {DEMO_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={tab === t.id ? "btn primary sm" : "btn sm"}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tab === "dashboard" && <DashboardPage me={me} />}
      {tab === "scanned" && <ScannedJobsPage />}
      {tab === "emails" && <EmailsPage me={me} />}
      {tab === "extension" && <ExtensionPage me={me} />}
      {tab === "settings" && <SettingsPage me={me} refreshMe={refreshMe} />}
      {tab === "onboarding" && <OnboardingPage me={me} refreshMe={refreshMe} />}
    </div>
  );
}
