import React, { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import { api } from "./api.js";
import HomePage from "./pages/HomePage.jsx";
import HowItWorksPage from "./pages/HowItWorksPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import OnboardingPage from "./pages/OnboardingPage.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import ScannedJobsPage from "./pages/ScannedJobsPage.jsx";
import EmailsPage from "./pages/EmailsPage.jsx";
import ExtensionPage from "./pages/ExtensionPage.jsx";
import SettingsPage from "./pages/SettingsPage.jsx";
import AdminPage from "./pages/AdminPage.jsx";
import AdminSystemPage from "./pages/AdminSystemPage.jsx";
import AdminDemoPage from "./pages/AdminDemoPage.jsx";

export default function App() {
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const refreshMe = useCallback(async () => {
    try {
      const user = await api.me();
      setMe(user);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  async function handleLogout() {
    await api.logout();
    setMe(null);
  }

  if (loading) return <div className="container">Loading...</div>;

  return (
    <BrowserRouter>
      {!me && (
        <Link to="/login" className="promo-banner">
          <span>Let Fast Apply tailor &amp; autofill your job applications.</span>
          <span style={{ fontWeight: 700 }}>Try it now ›</span>
        </Link>
      )}
      <div className="nav-wrap">
        <header className="navbar">
          <Link to="/" className="brand" onClick={() => setMenuOpen(false)}>
            <svg width="26" height="26" viewBox="0 0 26 32" fill="none" aria-hidden="true">
              <path className="ribbon-bottom" d="M4.03 31.2C2.13 27.89 1.17 26.24 1.6 24.64C2.03 23.04 3.66 22.1 6.93 20.21L20.97 12.11L22 13.9C23.42 16.35 24.12 17.57 23.8 18.77C23.48 19.97 22.25 20.68 19.8 22.09L4.03 31.2Z" />
              <path className="ribbon-top" d="M3 17.3C1.59 14.85 0.88 13.63 1.2 12.43C1.52 11.23 2.75 10.52 5.2 9.11L20.97 0L22 1.79C23.42 4.24 24.12 5.47 23.8 6.67C23.48 7.87 22.25 8.58 19.8 9.99L4.03 19.09L3 17.3Z" />
            </svg>
            <span>Fast Apply</span>
          </Link>

          <nav className="nav-links">
            {me ? (
              me.role === "admin" ? (
                <>
                  <Link to="/admin/dashboard">Users &amp; Health</Link>
                  <Link to="/admin/system">System &amp; Pool</Link>
                  <Link to="/admin/demo">Demo</Link>
                </>
              ) : (
                <>
                  <Link to="/dashboard">Dashboard</Link>
                  <Link to="/scanned">Scanned Jobs</Link>
                  <Link to="/emails">Gmail &amp; Replies</Link>
                  <Link to="/extension">Extension</Link>
                  <Link to="/settings">Settings</Link>
                </>
              )
            ) : (
              <>
                <Link to="/how-it-works">How It Works</Link>
                <Link to="/extension">Copilot Extension</Link>
              </>
            )}
          </nav>

          <div className="nav-actions">
            {me ? (
              <>
                <span className="nav-email">{me.email}</span>
                <button className="btn sm" onClick={handleLogout}>Logout</button>
              </>
            ) : (
              <>
                <Link to="/login" style={{ fontSize: 13.5, fontWeight: 500, padding: "0 8px" }}>Log in</Link>
                <Link to="/login" className="btn primary sm">Join now</Link>
              </>
            )}
            <button
              type="button"
              className="hamburger-btn"
              aria-label="Toggle menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              {menuOpen ? "✕" : "☰"}
            </button>
          </div>
        </header>

        {menuOpen && (
          <div className="mobile-menu" onClick={() => setMenuOpen(false)}>
            {me ? (
              me.role === "admin" ? (
                <>
                  <Link to="/admin/dashboard">Users &amp; Health</Link>
                  <Link to="/admin/system">System &amp; Pool</Link>
                  <Link to="/admin/demo">Demo</Link>
                </>
              ) : (
                <>
                  <Link to="/dashboard">Dashboard</Link>
                  <Link to="/scanned">Scanned Jobs</Link>
                  <Link to="/emails">Gmail &amp; Replies</Link>
                  <Link to="/extension">Extension</Link>
                  <Link to="/settings">Settings</Link>
                </>
              )
            ) : (
              <>
                <Link to="/how-it-works">How It Works</Link>
                <Link to="/extension">Copilot Extension</Link>
                <Link to="/login">Sign in / Join now</Link>
              </>
            )}
          </div>
        )}
      </div>

      <Routes>
        <Route path="/" element={me ? <Navigate to={me.role === "admin" ? "/admin/dashboard" : "/dashboard"} /> : <HomePage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/extension" element={me?.role === "admin" ? <Navigate to="/admin/demo" /> : <ExtensionPage me={me} />} />
        <Route path="/login" element={me ? <Navigate to={me.role === "admin" ? "/admin/dashboard" : "/dashboard"} /> : <LoginPage />} />
        <Route
          path="/onboarding"
          element={!me ? <Navigate to="/login" /> : me.role === "admin" ? <Navigate to="/admin/demo" /> : <OnboardingPage me={me} refreshMe={refreshMe} />}
        />
        <Route
          path="/dashboard"
          element={!me ? <Navigate to="/login" /> : me.role === "admin" ? <Navigate to="/admin/dashboard" /> : <DashboardPage me={me} />}
        />
        <Route
          path="/scanned"
          element={!me ? <Navigate to="/login" /> : me.role === "admin" ? <Navigate to="/admin/demo" /> : <ScannedJobsPage />}
        />
        <Route
          path="/emails"
          element={!me ? <Navigate to="/login" /> : me.role === "admin" ? <Navigate to="/admin/demo" /> : <EmailsPage me={me} />}
        />
        <Route
          path="/settings"
          element={!me ? <Navigate to="/login" /> : me.role === "admin" ? <Navigate to="/admin/demo" /> : <SettingsPage me={me} refreshMe={refreshMe} />}
        />
        <Route path="/admin" element={me?.role === "admin" ? <Navigate to="/admin/dashboard" /> : <Navigate to="/" />} />
        <Route path="/admin/dashboard" element={me?.role === "admin" ? <AdminPage /> : <Navigate to="/" />} />
        <Route path="/admin/system" element={me?.role === "admin" ? <AdminSystemPage /> : <Navigate to="/" />} />
        <Route path="/admin/demo" element={me?.role === "admin" ? <AdminDemoPage me={me} refreshMe={refreshMe} /> : <Navigate to="/" />} />
      </Routes>

      {me && (
        <footer className="footer">
          Fast Apply · Truthful AI Resumes · Safe 1-Click Autofill
        </footer>
      )}
    </BrowserRouter>
  );
}
