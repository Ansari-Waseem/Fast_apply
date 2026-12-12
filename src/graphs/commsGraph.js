import { tool } from "@langchain/core/tools";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { findAvailableSlots } from "../utils/calendar.js";

export const DraftEmailSchema = z.object({
  subject: z.string().min(1),
  body: z.string().min(1),
});

const CommsState = Annotation.Root({
  mode: Annotation({ reducer: (_, y) => y, default: () => "follow_up" }),
  application: Annotation({ reducer: (_, y) => y, default: () => null }),
  profile: Annotation({ reducer: (_, y) => y, default: () => null }),
  availableSlots: Annotation({ reducer: (_, y) => y, default: () => [] }),
  draftContent: Annotation({ reducer: (_, y) => y, default: () => null }),
  draftResult: Annotation({ reducer: (_, y) => y, default: () => null }),
  status: Annotation({ reducer: (_, y) => y, default: () => "pending" }),
});

/**
 * LangGraph Comms Workflow (M5):
 * Uses typed LangChain tools (`check_calendar_slots` and `create_gmail_draft`)
 * to prepare interview availability or follow-up drafts ONLY (never sends emails).
 */
export function buildCommsGraph({
  llmClient,
  googleService,
  now = new Date(),
}) {
  const checkCalendarSlotsTool = tool(
    async ({ daysAhead }) => {
      const timeMin = now.toISOString();
      const timeMax = new Date(now.getTime() + daysAhead * 86400000).toISOString();
      const busySlots = await googleService.getCalendarBusySlots({ timeMin, timeMax });
      return JSON.stringify(
        findAvailableSlots({
          busySlots,
          startDate: now,
          daysAhead,
          maxSlots: 3,
        })
      );
    },
    {
      name: "check_calendar_slots",
      description: "Queries Google Calendar free/busy and returns conflict-free interview slots.",
      schema: z.object({
        daysAhead: z.number().int().min(1).max(14).default(5),
      }),
    }
  );

  const createGmailDraftTool = tool(
    async ({ to, subject, body, threadId }) => {
      const res = await googleService.createGmailDraft({
        to,
        subject,
        body,
        threadId: threadId || null,
      });
      return JSON.stringify(res);
    },
    {
      name: "create_gmail_draft",
      description: "Creates a Gmail Draft reply (never sends email automatically).",
      schema: z.object({
        to: z.string().min(1),
        subject: z.string().min(1),
        body: z.string().min(1),
        threadId: z.string().nullable().optional(),
      }),
    }
  );

  async function calendarNode() {
    const raw = await checkCalendarSlotsTool.invoke({ daysAhead: 5 });
    const availableSlots = JSON.parse(raw);
    return { availableSlots };
  }

  async function draftWriterNode(state) {
    const app = state.application;
    const candidateName = state.profile?.basics?.fullName ?? "Candidate";
    const isInterview = state.mode === "interview_reply";

    const prompt = isInterview
      ? [
          "Write a polite, concise interview availability reply email as JSON with keys: subject, body.",
          `Candidate Name: ${candidateName}`,
          `Company: ${app.company}`,
          `Role: ${app.title}`,
          `Available Calendar Slots: ${state.availableSlots.map((s) => s.label).join(" | ") || "Flexible weekdays 10 AM - 6 PM"}`,
          `Interview Context: ${app.interviewDetails?.summary ?? "Interview invitation"}`,
        ].join("\n")
      : [
          "Write a polite, brief application follow-up email as JSON with keys: subject, body.",
          `Candidate Name: ${candidateName}`,
          `Company: ${app.company}`,
          `Role: ${app.title}`,
          `Follow-up Number: ${(app.followUps?.length ?? 0) + 1}`,
        ].join("\n");

    const mockResponse = isInterview
      ? {
          subject: `Re: Interview Availability — ${app.title} at ${app.company}`,
          body: `Hi,\n\nThank you for the interview invitation for the ${app.title} role at ${app.company}. I am available at any of these times:\n${state.availableSlots.map((s) => `- ${s.label}`).join("\n")}\n\nBest regards,\n${candidateName}`,
        }
      : {
          subject: `Following up: ${app.title} Application — ${candidateName}`,
          body: `Hi,\n\nI wanted to kindly follow up on my application for the ${app.title} role at ${app.company}. Please let me know if you need any additional information.\n\nBest regards,\n${candidateName}`,
        };

    const draftContent = await llmClient.generateStructured(DraftEmailSchema, prompt, {
      mockResponse: llmClient.provider === "mock" ? mockResponse : undefined,
    });

    return { draftContent };
  }

  async function createDraftNode(state) {
    const app = state.application;
    const to = app.recruiterContact?.email;
    if (!to) {
      return { status: "skipped_no_recipient" };
    }

    const raw = await createGmailDraftTool.invoke({
      to,
      subject: state.draftContent.subject,
      body: state.draftContent.body,
      threadId: app.lastThreadId ?? null,
    });

    return {
      draftResult: JSON.parse(raw),
      status: "draft_created",
    };
  }

  function routeStart(state) {
    return state.mode === "interview_reply" ? "calendar" : "draftWriter";
  }

  const graph = new StateGraph(CommsState)
    .addNode("calendar", calendarNode)
    .addNode("draftWriter", draftWriterNode)
    .addNode("createDraft", createDraftNode)
    .addConditionalEdges(START, routeStart, {
      calendar: "calendar",
      draftWriter: "draftWriter",
    })
    .addEdge("calendar", "draftWriter")
    .addEdge("draftWriter", "createDraft")
    .addEdge("createDraft", END);

  return graph.compile();
}
