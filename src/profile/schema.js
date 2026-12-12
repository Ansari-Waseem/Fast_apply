import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const BulletSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  skills: z.array(z.string()).default([]),
  metrics: z.array(z.string()).default([]),
});

export const MasterProfileSchema = z.object({
  basics: z.object({
    fullName: z.string().min(1),
    headline: z.string().min(1),
    email: z.string().email(),
    phone: z.string().optional().default(""),
    location: z.string().min(1),
    yearsOfExperience: z.number().min(0),
    summary: z.string().min(1),
    links: z
      .array(
        z.object({
          label: z.string().min(1),
          url: z.string().url(),
        })
      )
      .default([]),
  }),
  skills: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        aliases: z.array(z.string()).default([]),
        category: z.string().default("technical"),
        level: z.enum(["strong", "intermediate", "familiar"]).default("intermediate"),
      })
    )
    .min(1),
  experience: z
    .array(
      z.object({
        id: z.string().min(1),
        company: z.string().min(1),
        title: z.string().min(1),
        location: z.string().optional().default(""),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        bullets: z.array(BulletSchema).min(1),
      })
    )
    .default([]),
  projects: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        link: z.string().optional().default(""),
        summary: z.string().min(1),
        bullets: z.array(BulletSchema).min(1),
      })
    )
    .default([]),
  education: z
    .array(
      z.object({
        id: z.string().min(1),
        institution: z.string().min(1),
        degree: z.string().min(1),
        field: z.string().min(1),
        startDate: z.string().min(1),
        endDate: z.string().min(1),
        gpa: z.string().optional().default(""),
      })
    )
    .default([]),
  certifications: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        issuer: z.string().min(1),
        date: z.string().min(1),
      })
    )
    .default([]),
});

/**
 * Loads and validates profile/master_profile.json (the single source of truth for resumes).
 */
export function loadMasterProfile(
  profilePath = path.resolve(process.cwd(), "profile/master_profile.json")
) {
  if (!fs.existsSync(profilePath)) {
    throw new Error(
      `Master profile not found at ${profilePath}. Copy profile/master_profile.example.json to profile/master_profile.json and fill in your verified facts.`
    );
  }

  const raw = JSON.parse(fs.readFileSync(profilePath, "utf8"));
  return MasterProfileSchema.parse(raw);
}
