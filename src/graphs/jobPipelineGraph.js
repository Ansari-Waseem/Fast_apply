import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runExtractionAgent } from "../agents/extraction.js";
import { runMatchingAgent } from "../agents/matching.js";
import { runResumeAgent } from "../agents/resume.js";
import { validateTailoredResume } from "../validators/resumeValidator.js";
import { setAgentLiveState } from "../ui/telemetry.js";

const JobPipelineState = Annotation.Root({
  jobId: Annotation({ reducer: (_, y) => y, default: () => "manual" }),
  rawText: Annotation({ reducer: (_, y) => y, default: () => "" }),
  extracted: Annotation({ reducer: (_, y) => y, default: () => null }),
  matchScore: Annotation({ reducer: (_, y) => y, default: () => 0 }),
  matchDetails: Annotation({ reducer: (_, y) => y, default: () => null }),
  tailored: Annotation({ reducer: (_, y) => y, default: () => null }),
  ragTopIds: Annotation({ reducer: (_, y) => y, default: () => [] }),
  validationErrors: Annotation({ reducer: (_, y) => y, default: () => [] }),
  retryCount: Annotation({ reducer: (_, y) => y, default: () => 0 }),
  status: Annotation({ reducer: (_, y) => y, default: () => "discovered" }),
});

/**
 * M1 Vertical Slice LangGraph Pipeline:
 * Extract -> Hybrid Match -> (if >= threshold) RAG Resume Tailor <-> Truthfulness Validator Loop.
 */
export function buildJobPipelineGraph({
  llmClient,
  embeddingsClient,
  profile,
  config,
  auditStore = null,
  logger = null,
  now = new Date(),
}) {
  const maxRetries = config.caps?.maxRetries ?? 2;

  async function extractNode(state) {
    setAgentLiveState("extraction", "running", "parsing job description");
    try {
      const res = await runExtractionAgent({
        job: { jobId: state.jobId, rawText: state.rawText },
        llmClient,
        auditStore,
        logger,
      });
      setAgentLiveState("extraction", "done", "job_extracted");
      return { extracted: res.extracted, status: res.status };
    } catch (err) {
      setAgentLiveState("extraction", "error", err.message);
      throw err;
    }
  }

  async function matchNode(state) {
    setAgentLiveState("matching", "running", "scoring job fit");
    try {
      const res = await runMatchingAgent({
        jobId: state.jobId,
        extracted: state.extracted,
        profile,
        matchingConfig: config.matching,
        embeddingsClient,
        llmClient,
        auditStore,
        logger,
        now,
      });
      setAgentLiveState("matching", "done", res.status);
      return {
        status: res.status,
        matchScore: res.matchScore,
        matchDetails: res.matchDetails,
      };
    } catch (err) {
      setAgentLiveState("matching", "error", err.message);
      throw err;
    }
  }

  async function tailorNode(state) {
    setAgentLiveState("resume", "running", "tailoring resume");
    try {
      const res = await runResumeAgent({
        jobId: state.jobId,
        extracted: state.extracted,
        profile,
        embeddingsClient,
        llmClient,
        validationFeedback: state.validationErrors,
        auditStore,
        logger,
      });
      setAgentLiveState("resume", "done", "resume_tailored_draft");
      return { tailored: res.tailored, ragTopIds: res.ragTopIds };
    } catch (err) {
      setAgentLiveState("resume", "error", err.message);
      throw err;
    }
  }

  async function validateNode(state) {
    setAgentLiveState("validator", "running", "checking truthfulness");
    const result = validateTailoredResume(state.tailored, profile, {
      jobSkills: state.extracted?.requiredSkills ?? [],
    });

    if (result.valid) {
      setAgentLiveState("validator", "done", "resume_validated");
      setAgentLiveState("validator", "running", "retrying validation");
    await auditStore?.logEvent({
        entityType: "job",
        entityId: state.jobId,
        action: "resume_validated",
        actor: "truthfulness_validator",
        details: { retryCount: state.retryCount },
      });
      return { validationErrors: [], status: "validated" };
    }

    setAgentLiveState("validator", "running", "retrying validation");
    await auditStore?.logEvent({
      entityType: "job",
      entityId: state.jobId,
      action: "resume_validation_failed",
      actor: "truthfulness_validator",
      details: { retryCount: state.retryCount, errors: result.errors },
    });

    return {
      validationErrors: result.errors,
      retryCount: state.retryCount + 1,
      status: "validation_failed",
    };
  }

  async function flagManualNode(state) {
    setAgentLiveState("validator", "error", "needs_manual");
    await auditStore?.logEvent({
      entityType: "job",
      entityId: state.jobId,
      action: "flagged_needs_manual",
      actor: "job_pipeline_graph",
      details: { reason: "resume_validation_exhausted", errors: state.validationErrors },
    });
    return { status: "needs_manual" };
  }

  function routeAfterMatch(state) {
    return state.status === "matched" ? "matched" : "stop";
  }

  function routeAfterValidate(state) {
    if (state.status === "validated") return "valid";
    if (state.retryCount <= maxRetries) return "retry";
    return "exhausted";
  }

  const graph = new StateGraph(JobPipelineState)
    .addNode("extract", extractNode)
    .addNode("match", matchNode)
    .addNode("tailor", tailorNode)
    .addNode("validate", validateNode)
    .addNode("flagManual", flagManualNode)
    .addEdge(START, "extract")
    .addEdge("extract", "match")
    .addConditionalEdges("match", routeAfterMatch, {
      matched: "tailor",
      stop: END,
    })
    .addEdge("tailor", "validate")
    .addConditionalEdges("validate", routeAfterValidate, {
      valid: END,
      retry: "tailor",
      exhausted: "flagManual",
    })
    .addEdge("flagManual", END);

  return graph.compile();
}
