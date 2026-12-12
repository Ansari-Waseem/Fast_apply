import fs from "node:fs";
import path from "node:path";

const CATEGORY_LABELS = {
  language: "Languages",
  frontend: "Frontend",
  backend: "Backend & Databases",
  database: "Backend & Databases",
  devops: "Cloud & DevOps",
  cloud: "Cloud & DevOps",
  ai: "AI Engineering",
  payments: "Payments & Security",
  security: "Payments & Security",
  technical: "Technical",
};

/**
 * Escapes HTML special characters so untrusted strings cannot break template markup.
 */
export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildGroupedSkillsHtml(selectedSkillIds, skillById) {
  const grouped = new Map();
  const seen = new Set();

  for (const id of selectedSkillIds ?? []) {
    const sk = skillById.get(id);
    if (!sk || seen.has(sk.id)) continue;
    seen.add(sk.id);
    const label = CATEGORY_LABELS[sk.category] ?? sk.category ?? "Technical";
    if (!grouped.has(label)) grouped.set(label, []);
    grouped.get(label).push(sk.name);
  }

  return Array.from(grouped.entries())
    .map(
      ([label, names]) =>
        `<div class="skill-row"><strong>${escapeHtml(label)}:</strong> ${names.map(escapeHtml).join(", ")}</div>`
    )
    .join("");
}

/**
 * Populates resume_template.html strictly using validated tailored items + verified master_profile metadata,
 * matching Waseem's clean 1-page grouped-skills layout.
 */
export function buildResumeHtml({
  tailored,
  profile,
  templatePath = path.resolve(process.cwd(), "profile/resume_template.html"),
}) {
  const template = fs.readFileSync(templatePath, "utf8");

  const skillById = new Map((profile.skills ?? []).map((s) => [s.id, s]));
  const expById = new Map((profile.experience ?? []).map((e) => [e.id, e]));
  const eduById = new Map((profile.education ?? []).map((e) => [e.id, e]));
  const certById = new Map((profile.certifications ?? []).map((c) => [c.id, c]));
  const projById = new Map((profile.projects ?? []).map((p) => [p.id, p]));

  const contactLines = [
    profile.basics.email,
    [profile.basics.phone, profile.basics.location].filter(Boolean).join(" | "),
    ...(profile.basics.links ?? []).map((l) => l.url.replace(/^https?:\/\//, "")),
  ].filter(Boolean);

  const contactBlock = contactLines.map((line) => `<div>${escapeHtml(line)}</div>`).join("");
  const skillsBlock = buildGroupedSkillsHtml(tailored.selectedSkillIds, skillById);

  const experienceHtml =
    (tailored.experience ?? []).length > 0
      ? `<section><h2>Professional Experience</h2>${tailored.experience
          .map((exp) => {
            const srcExp = expById.get(exp.id);
            const loc = srcExp?.location ?? "";
            const techStack = Array.from(
              new Set((srcExp?.bullets ?? []).flatMap((b) => b.skills ?? []))
            ).join(", ");
            const bullets = exp.bullets.map((b) => `<li>${escapeHtml(b.text)}</li>`).join("");
            return `<div class="entry">
              <div class="entry-head"><span>${escapeHtml(exp.title)} — ${escapeHtml(exp.company)}</span><span>${escapeHtml(loc)}</span></div>
              <div class="entry-sub"><span>${escapeHtml(techStack)}</span><span>${escapeHtml(exp.startDate)} – ${escapeHtml(exp.endDate)}</span></div>
              <ul>${bullets}</ul>
            </div>`;
          })
          .join("")}</section>`
      : "";

  const projectsHtml =
    (tailored.projects ?? []).length > 0
      ? `<section><h2>Projects</h2>${tailored.projects
          .map((proj) => {
            const srcProj = projById.get(proj.id);
            const techStack = Array.from(
              new Set((srcProj?.bullets ?? []).flatMap((b) => b.skills ?? []))
            ).join(", ");
            const linkLabel = srcProj?.link ? escapeHtml(srcProj.link.replace(/^https?:\/\//, "")) : "";
            const bullets = proj.bullets.map((b) => `<li>${escapeHtml(b.text)}</li>`).join("");
            return `<div class="entry">
              <div class="entry-head"><span>${escapeHtml(proj.name)}</span><span>${linkLabel}</span></div>
              ${techStack ? `<div class="entry-sub"><span>${escapeHtml(techStack)}</span><span></span></div>` : ""}
              <ul>${bullets}</ul>
            </div>`;
          })
          .join("")}</section>`
      : "";

  const educationItems = (tailored.educationIds ?? [])
    .map((id) => eduById.get(id))
    .filter(Boolean);
  const educationHtml =
    educationItems.length > 0
      ? `<section><h2>Education &amp; Certifications</h2>${educationItems
          .map(
            (ed) =>
              `<div class="entry">
                <div class="entry-head"><span>${escapeHtml(ed.institution)}</span><span>${ed.gpa ? `CGPA: ${escapeHtml(ed.gpa)}` : ""}</span></div>
                <div class="entry-sub"><span>${escapeHtml(ed.degree)} in ${escapeHtml(ed.field)}</span><span>${escapeHtml(ed.startDate)} – ${escapeHtml(ed.endDate)}</span></div>
              </div>`
          )
          .join("")}</section>`
      : "";

  const certItems = (tailored.certificationIds ?? [])
    .map((id) => certById.get(id))
    .filter(Boolean);
  const certsHtml =
    certItems.length > 0
      ? `<section><h2>Certifications</h2><ul>${certItems
          .map(
            (c) =>
              `<li>${escapeHtml(c.name)} — ${escapeHtml(c.issuer)} (${escapeHtml(c.date)})</li>`
          )
          .join("")}</ul></section>`
      : "";

  return template
    .replace("{{FULL_NAME}}", escapeHtml(profile.basics.fullName))
    .replace("{{HEADLINE}}", escapeHtml(profile.basics.headline))
    .replace("{{CONTACT_BLOCK}}", contactBlock)
    .replace("{{SUMMARY}}", escapeHtml(tailored.summary))
    .replace("{{SKILLS_BLOCK}}", skillsBlock)
    .replace("{{EXPERIENCE_SECTION}}", experienceHtml)
    .replace("{{PROJECTS_SECTION}}", projectsHtml)
    .replace("{{EDUCATION_SECTION}}", educationHtml)
    .replace("{{CERTIFICATIONS_SECTION}}", certsHtml);
}

/**
 * Renders an HTML resume string to a PDF file using Playwright Chromium.
 */
export async function renderResumePdf({ html, outputPath }) {
  const dir = path.dirname(outputPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const { chromium } = await import("playwright");
  const browser = await chromium.launch();

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.pdf({
      path: outputPath,
      format: "A4",
      printBackground: true,
      margin: { top: "10mm", bottom: "10mm", left: "11mm", right: "11mm" },
    });
    return outputPath;
  } finally {
    await browser.close();
  }
}
