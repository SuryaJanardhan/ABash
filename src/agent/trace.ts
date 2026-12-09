export interface TurnTrace {
  complexity: string;
  modelUsed: string;
  escalated: boolean;
  contextSections: Array<{ name: string; tokens: number }>;
  retrievedMemories: Array<{ id: string; layer: string; score: number }>;
  retrievalLatencyMs: number;
  modelCalls: number;
  modelLatencyMs: number;
  bashCalls: number;
  bashLatencyMs: number;
  compactedMessages: number;
  retries: number;
  finalStatus: "completed" | "aborted" | "step_limit" | "error";
}

export function formatTraceSummary(trace: TurnTrace): string {
  const secText = trace.contextSections.map((s) => `${s.name}:${s.tokens}t`).join(", ");
  const memText =
    trace.retrievedMemories.length > 0
      ? trace.retrievedMemories.map((m) => `${m.id.slice(0, 6)}(${m.score.toFixed(2)})`).join(", ")
      : "none";

  return [
    `Trace [${trace.finalStatus}] complexity=${trace.complexity} model=${trace.modelUsed}${trace.escalated ? " (escalated)" : ""}`,
    `  Context: ${secText || "minimal"}`,
    `  RAG: ${memText} (${trace.retrievalLatencyMs}ms)`,
    `  Timing: model=${trace.modelCalls} calls/${trace.modelLatencyMs}ms, bash=${trace.bashCalls} calls/${trace.bashLatencyMs}ms, retries=${trace.retries}`,
  ].join("\n");
}
