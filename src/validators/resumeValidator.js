// Common technical terms and degree markers checked in addition to profile & JD skills.
const KNOWN_TECH_AND_DEGREES = [
  "python", "java", "c++", "c#", "golang", "rust", "ruby", "php", "swift", "kotlin",
  "typescript", "javascript", "node.js", "nodejs", "react", "next.js", "nextjs", "angular", "vue",
  "express", "fastapi", "django", "flask", "spring", "spring boot",
  "mongodb", "postgresql", "postgres", "mysql", "redis", "elasticsearch", "dynamodb", "sqlite",
  "docker", "kubernetes", "k8s", "terraform", "ansible", "jenkins", "github actions",
  "aws", "gcp", "azure", "kafka", "rabbitmq", "graphql", "grpc", "rest",
  "pytorch", "tensorflow", "scikit-learn", "huggingface", "langchain", "langgraph",
  "openai", "groq", "ollama", "pinecone", "weaviate", "chroma", "playwright", "zod",
  "phd", "doctorate", "mba", "masters", "b.tech", "m.tech", "b.sc", "m.sc", "b.e", "b.s", "m.s",
];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholeTerm(text, term) {
  const lower = String(text ?? "").toLowerCase();
  const cleanTerm = String(term ?? "").toLowerCase().trim();
  if (!cleanTerm) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(cleanTerm)}($|[^a-z0-9])`, "i");
  return pattern.test(lower);
}

/**
 * Extracts normalized numeric tokens (e.g., "35%", "12000", "2.5") from text.
 */
export function extractNumbers(text) {
  const matches = String(text ?? "").match(/\d+(?:[.,]\d+)?%?/g) ?? [];
  return matches.map((n) => n.replace(/,/g, "").toLowerCase());
}

/**
 * Builds the set of all verified technologies, aliases, and degrees present in master_profile.json.
 */
function buildAllowedTerms(profile) {
  const allowed = new Set();

  for (const sk of profile.skills ?? []) {
    allowed.add(sk.name.toLowerCase());
    for (const alias of sk.aliases ?? []) {
      allowed.add(alias.toLowerCase());
    }
  }

  for (const edu of profile.education ?? []) {
    allowed.add(edu.degree.toLowerCase());
    allowed.add(edu.field.toLowerCase());
  }

  // Also allow terms explicitly written in source experience/project bullets or summary
  const sourceTexts = [
    profile.basics?.summary ?? "",
    profile.basics?.headline ?? "",
    ...(profile.experience ?? []).flatMap((e) => e.bullets.map((b) => b.text)),
    ...(profile.projects ?? []).flatMap((p) => [p.summary, ...p.bullets.map((b) => b.text)]),
  ].join(" ");

  for (const term of KNOWN_TECH_AND_DEGREES) {
    if (containsWholeTerm(sourceTexts, term)) {
      allowed.add(term);
    }
  }

  return allowed;
}

/**
 * Validates that every ID, company, title, date, number, skill, and degree
 * in the tailored resume exists in master_profile.json. Never lets hallucinations pass.
 */
export function validateTailoredResume(tailored, profile, { jobSkills = [] } = {}) {
  const errors = [];

  if (!tailored || typeof tailored !== "object") {
    return { valid: false, errors: ["Tailored resume payload is empty or invalid."] };
  }

  const skillById = new Map((profile.skills ?? []).map((s) => [s.id, s]));
  const expById = new Map((profile.experience ?? []).map((e) => [e.id, e]));
  const projById = new Map((profile.projects ?? []).map((p) => [p.id, p]));
  const eduById = new Map((profile.education ?? []).map((e) => [e.id, e]));
  const certById = new Map((profile.certifications ?? []).map((c) => [c.id, c]));

  // 1. Validate selected skill, education, and certification IDs
  for (const id of tailored.selectedSkillIds ?? []) {
    if (!skillById.has(id)) {
      errors.push(`Unknown skill ID "${id}" not found in master_profile.`);
    }
  }
  for (const id of tailored.educationIds ?? []) {
    if (!eduById.has(id)) {
      errors.push(`Unknown education ID "${id}" not found in master_profile.`);
    }
  }
  for (const id of tailored.certificationIds ?? []) {
    if (!certById.has(id)) {
      errors.push(`Unknown certification ID "${id}" not found in master_profile.`);
    }
  }

  if ((tailored.selectedSkillIds ?? []).length === 0) {
    errors.push("At least one verified skill ID must be selected.");
  }

  const allowedTerms = buildAllowedTerms(profile);
  const termsToGuard = Array.from(
    new Set([
      ...KNOWN_TECH_AND_DEGREES,
      ...(jobSkills ?? []).map((s) => String(s).toLowerCase().trim()).filter(Boolean),
    ])
  );

  function checkTextTruthfulness(label, text, allowedNumbersSet) {
    for (const num of extractNumbers(text)) {
      if (!allowedNumbersSet.has(num)) {
        errors.push(`Unverified number/metric "${num}" in ${label}.`);
      }
    }

    for (const term of termsToGuard) {
      if (containsWholeTerm(text, term) && !allowedTerms.has(term)) {
        errors.push(`Unverified skill/term "${term}" in ${label} not present in master_profile.`);
      }
    }
  }

  // Summary numbers/terms allowed from basics + all referenced bullet metrics
  const summaryNumbers = new Set([
    ...extractNumbers(profile.basics?.summary ?? ""),
    ...extractNumbers(String(profile.basics?.yearsOfExperience ?? "")),
    ...(profile.experience ?? []).flatMap((e) =>
      e.bullets.flatMap((b) => [...extractNumbers(b.text), ...(b.metrics ?? []).flatMap(extractNumbers)])
    ),
    ...(profile.projects ?? []).flatMap((p) =>
      p.bullets.flatMap((b) => [...extractNumbers(b.text), ...(b.metrics ?? []).flatMap(extractNumbers)])
    ),
  ]);
  checkTextTruthfulness("summary", tailored.summary ?? "", summaryNumbers);

  // 2. Validate experience entries, dates, employers, titles, and bullets
  let totalBullets = 0;
  for (const exp of tailored.experience ?? []) {
    const srcExp = expById.get(exp.id);
    if (!srcExp) {
      errors.push(`Unknown experience ID "${exp.id}" not found in master_profile.`);
      continue;
    }

    if (exp.company.trim() !== srcExp.company.trim()) {
      errors.push(`Employer mismatch for "${exp.id}": got "${exp.company}", expected "${srcExp.company}".`);
    }
    if (exp.title.trim() !== srcExp.title.trim()) {
      errors.push(`Title mismatch for "${exp.id}": got "${exp.title}", expected "${srcExp.title}".`);
    }
    if (exp.startDate.trim() !== srcExp.startDate.trim() || exp.endDate.trim() !== srcExp.endDate.trim()) {
      errors.push(`Date mismatch for "${exp.id}": got "${exp.startDate} - ${exp.endDate}".`);
    }

    const bulletById = new Map(srcExp.bullets.map((b) => [b.id, b]));
    for (const b of exp.bullets ?? []) {
      const srcBullet = bulletById.get(b.id);
      if (!srcBullet) {
        errors.push(`Unknown bullet ID "${b.id}" under experience "${exp.id}".`);
        continue;
      }
      totalBullets += 1;
      const allowedNums = new Set([
        ...extractNumbers(srcBullet.text),
        ...(srcBullet.metrics ?? []).flatMap(extractNumbers),
      ]);
      checkTextTruthfulness(`bullet ${b.id}`, b.text, allowedNums);
    }
  }

  // 3. Validate project entries, names, and bullets
  for (const proj of tailored.projects ?? []) {
    const srcProj = projById.get(proj.id);
    if (!srcProj) {
      errors.push(`Unknown project ID "${proj.id}" not found in master_profile.`);
      continue;
    }

    if (String(proj.name ?? "").trim() !== srcProj.name.trim()) {
      errors.push(`Project name mismatch for "${proj.id}": got "${proj.name}", expected "${srcProj.name}".`);
    }

    const bulletById = new Map(srcProj.bullets.map((b) => [b.id, b]));
    for (const b of proj.bullets ?? []) {
      const srcBullet = bulletById.get(b.id);
      if (!srcBullet) {
        errors.push(`Unknown bullet ID "${b.id}" under project "${proj.id}".`);
        continue;
      }
      totalBullets += 1;
      const allowedNums = new Set([
        ...extractNumbers(srcBullet.text),
        ...(srcBullet.metrics ?? []).flatMap(extractNumbers),
      ]);
      checkTextTruthfulness(`bullet ${b.id}`, b.text, allowedNums);
    }
  }

  if (totalBullets === 0) {
    errors.push("Tailored resume must include at least one verified experience or project bullet.");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
