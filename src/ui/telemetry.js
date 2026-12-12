import { EventEmitter } from "node:events";

/**
 * Shared in-process event bus that broadcasts audit events, run updates,
 * and live agent running/done states to connected SSE UI clients in real time.
 */
export const telemetryBus = new EventEmitter();
telemetryBus.setMaxListeners(50);

const liveAgentStates = new Map();
let runWatermark = null;

export function emitTelemetry(type, payload) {
  telemetryBus.emit("update", {
    type,
    timestamp: new Date().toISOString(),
    payload,
  });
}

export function resetLiveAgentStates() {
  liveAgentStates.clear();
  runWatermark = new Date();
  emitTelemetry("reset", { watermark: runWatermark.toISOString() });
}

export function getRunWatermark() {
  return runWatermark;
}

export function setAgentLiveState(agentId, status, action = null) {
  liveAgentStates.set(agentId, {
    status,
    action: action ?? (status === "running" ? "working..." : "completed"),
    updatedAt: new Date().toISOString(),
  });
  emitTelemetry("agent_state", { agentId, status, action });
}

export function getAgentLiveState(agentId) {
  return liveAgentStates.get(agentId) ?? null;
}
