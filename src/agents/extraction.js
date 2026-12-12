import { z } from "zod";

export const JobExtractionSchema = z.object({
  company: z.string().nullable().optional().default("Unknown Company"),
  title: z.string().nullable().optional().default("Untitled Role"),
  description: z.string().nullable().optional().default(""),
  requiredSkills: z.array(z.string()).nullable().optional().default([]),
  niceToHaveSkills: z.array(z.string()).nullable().optional().default([]),
  minExperienceYears: z.number().min(0).nullable().optional().default(null),
  maxExperienceYears: z.number().min(0).nullable().optional().default(null),
  location: z.string().nullable().optional().default("Unspecified"),
  employmentType: z
    .enum(["full_time", "part_time", "contract", "internship", "unknown"])
    .nullable()
    .optional()
    .default("unknown"),
  remoteMode: z
    .enum(["remote", "hybrid", "onsite", "unknown"])
    .nullable()
    .optional()
    .default("unknown"),
  postedAt: z.string().nullable().optional().default(null),
  applyUrl: z.string().nullable().optional().default(null),
});

/**
 * Agent 3: Extraction Agent (discovered -> extracted).
 * Converts raw job description text into a validated structured JSON object via LangChain + Zod.
 */
export async function runExtractionAgent({
  job,
  llmClient,
  auditStore = null,
  logger = null,
  mockResponse = null,
}) {
  if (!job?.rawText || typeof job.rawText !== "string") {
    throw new Error("Extraction Agent requires job.rawText.");
  }

  const prompt = [
    "Extract structured job posting fields strictly from the job text below.",
    "Do NOT invent skills, URLs, or dates that are not present in the text. Use null if missing, and copy any brief context/snippet into description.",
    "",
    "--- JOB TEXT ---",
    job.rawText.slice(0, 12000),
  ].join("\n");

  const rawExtracted = await llmClient.generateStructured(JobExtractionSchema, prompt, {
    mockResponse: mockResponse ?? undefined,
  });

  const extracted = {
    ...rawExtracted,
    company: rawExtracted.company?.trim() || job.company || "Unknown Company",
    title: rawExtracted.title?.trim() || job.title || "Untitled Role",
    description: rawExtracted.description?.trim() || job.rawText.slice(0, 500),
    requiredSkills: rawExtracted.requiredSkills ?? [],
    niceToHaveSkills: rawExtracted.niceToHaveSkills ?? [],
    location: rawExtracted.location?.trim() || "Unspecified",
    employmentType: rawExtracted.employmentType ?? "unknown",
    remoteMode: rawExtracted.remoteMode ?? "unknown",
  };

  await auditStore?.logEvent({
    entityType: "job",
    entityId: job.jobId ?? job.dedupeKey ?? "manual",
    action: "job_extracted",
    actor: "extraction_agent",
    details: {
      company: extracted.company,
      title: extracted.title,
      skillsCount: extracted.requiredSkills.length,
    },
  });

  logger?.info(
    { company: extracted.company, title: extracted.title },
    "Extraction Agent parsed job"
  );

  return {
    status: "extracted",
    extracted,
  };
}
