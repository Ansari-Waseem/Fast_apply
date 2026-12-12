import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";

const TriageSchema = z.object({
  category: z.enum(["relevant", "ignore"]),
  reason: z.string().min(1),
});

const SmokeState = Annotation.Root({
  inputText: Annotation({ reducer: (_, y) => y, default: () => "" }),
  decision: Annotation({ reducer: (_, y) => y, default: () => null }),
  status: Annotation({ reducer: (_, y) => y, default: () => "pending" }),
});

/**
 * Minimal LangGraph.js workflow used in M0 to verify stateful routing
 * and structured LLM integration end-to-end.
 */
export function buildSmokeGraph(llmClient) {
  async function classifyNode(state) {
    const decision = await llmClient.generateStructured(
      TriageSchema,
      `Classify whether this message looks like a software/AI job post: "${state.inputText}"`,
      {
        mockResponse: {
          category: state.inputText.toLowerCase().includes("engineer")
            ? "relevant"
            : "ignore",
          reason: "Mock classification based on role keyword",
        },
      }
    );

    return { decision };
  }

  function markRelevantNode() {
    return { status: "queued_for_matching" };
  }

  function markIgnoredNode() {
    return { status: "filtered_out" };
  }

  function routeDecision(state) {
    return state.decision?.category === "relevant" ? "relevant" : "ignore";
  }

  const graph = new StateGraph(SmokeState)
    .addNode("classify", classifyNode)
    .addNode("markRelevant", markRelevantNode)
    .addNode("markIgnored", markIgnoredNode)
    .addEdge(START, "classify")
    .addConditionalEdges("classify", routeDecision, {
      relevant: "markRelevant",
      ignore: "markIgnored",
    })
    .addEdge("markRelevant", END)
    .addEdge("markIgnored", END);

  return graph.compile();
}
