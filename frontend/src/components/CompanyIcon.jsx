import React from "react";

const ICON_PALETTE = ["#0b5868", "#12a1c0", "#1e9e6a", "#6366f1", "#0284c7", "#0f766e", "#d97706"];

export default function CompanyIcon({ name = "" }) {
  const clean = String(name || "C").trim();
  const letter = clean[0]?.toUpperCase() || "C";
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  return (
    <span className="company-icon" style={{ background: ICON_PALETTE[hash % ICON_PALETTE.length] }}>
      {letter}
    </span>
  );
}
