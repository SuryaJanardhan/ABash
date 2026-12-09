import { ChatMessage } from "../provider/cloudflare.js";

export interface TaskState {
  objective: string;
  constraints: string[];
  verifiedFacts: string[];
  importantPaths: string[];
  completedSteps: string[];
  unresolvedErrors: string[];
  archivedExecutionIds: string[];
}

export interface CompactionResult {
  messages: ChatMessage[];
  taskState: TaskState;
  summary: string;
  compactedCount: number;
}

export function estimateContextTokens(messages: ChatMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    chars += (m.content?.length ?? 0) + 16;
  }
  return Math.ceil(chars / 4);
}

export function extractTaskState(messages: ChatMessage[], prior?: TaskState): TaskState {
  const state: TaskState = prior
    ? {
        objective: prior.objective,
        constraints: [...prior.constraints],
        verifiedFacts: [...prior.verifiedFacts],
        importantPaths: [...prior.importantPaths],
        completedSteps: [...prior.completedSteps],
        unresolvedErrors: [...prior.unresolvedErrors],
        archivedExecutionIds: [...prior.archivedExecutionIds],
      }
    : {
        objective: "",
        constraints: [],
        verifiedFacts: [],
        importantPaths: [],
        completedSteps: [],
        unresolvedErrors: [],
        archivedExecutionIds: [],
      };

  const pathRegex = /(?:~|\/[A-Za-z0-9._-]+)(?:\/[A-Za-z0-9._-]+)*/g;

  for (const msg of messages) {
    if (msg.role === "user" && msg.content && !state.objective) {
      if (!msg.content.startsWith("Command result for") && !msg.content.startsWith("[COMPACTED")) {
        state.objective = msg.content.slice(0, 200);
      }
    }
    if (msg.content) {
      const paths = msg.content.match(pathRegex);
      if (paths) {
        for (const p of paths) {
          if (!state.importantPaths.includes(p) && state.importantPaths.length < 15) {
            state.importantPaths.push(p);
          }
        }
      }
      const archMatch = msg.content.match(/archive_id:\s*([a-z0-9-]+)/i);
      if (archMatch && !state.archivedExecutionIds.includes(archMatch[1])) {
        state.archivedExecutionIds.push(archMatch[1]);
      }

      if (/exit_code:\s*0/.test(msg.content) && msg.role === "tool") {
        state.completedSteps.push(`Step ${state.completedSteps.length + 1}: command succeeded`);
      } else if (/exit_code:\s*[1-9]/.test(msg.content)) {
        const line = msg.content.split("\n").find((l) => /error|failed|denied|not found/i.test(l));
        if (line && state.unresolvedErrors.length < 8) {
          state.unresolvedErrors.push(line.slice(0, 140));
        }
      }
    }
    if (msg.tool_calls) {
      for (const tc of msg.tool_calls) {
        try {
          const args = JSON.parse(tc.function?.arguments ?? "{}") as { command?: string };
          if (args.command && state.completedSteps.length < 20) {
            state.completedSteps.push(`Ran: ${args.command.slice(0, 80)}`);
          }
        } catch {
          // ignore
        }
      }
    }
  }

  return state;
}

/**
 * Loss-aware context compaction:
 * Preserves structured TaskState, archive IDs, paths, and unresolved errors
 * independently from natural-language summaries, avoiding summary-of-summary drift.
 */
export function compactMessages(
  messages: ChatMessage[],
  priorState?: TaskState,
  keepRecent = 6
): CompactionResult {
  if (messages.length <= keepRecent + 2) {
    const state = extractTaskState(messages, priorState);
    return { messages, taskState: state, summary: "", compactedCount: 0 };
  }

  const systemMsg = messages[0];
  let splitIdx = messages.length - keepRecent;

  // Never split an assistant tool_calls message from its paired tool result (OpenCode/Codex rule)
  while (splitIdx > 1 && messages[splitIdx]?.role === "tool") {
    splitIdx--;
  }
  if (splitIdx <= 1) {
    const state = extractTaskState(messages, priorState);
    return { messages, taskState: state, summary: "", compactedCount: 0 };
  }

  const middle = messages.slice(1, splitIdx);
  const recent = messages.slice(splitIdx);

  const nonSummaryMiddle = middle.filter(
    (m) => !(m.role === "user" && m.content?.startsWith("[COMPACTED_CONTEXT]"))
  );

  const taskState = extractTaskState(nonSummaryMiddle, priorState);

  const summaryLines = [
    "[COMPACTED_CONTEXT]",
    `Objective: ${taskState.objective || "N/A"}`,
    taskState.importantPaths.length > 0 ? `Paths: ${taskState.importantPaths.join(", ")}` : "",
    taskState.completedSteps.length > 0
      ? `Completed: ${taskState.completedSteps.slice(-6).join(" | ")}`
      : "",
    taskState.unresolvedErrors.length > 0
      ? `Errors: ${taskState.unresolvedErrors.slice(-4).join(" | ")}`
      : "",
    taskState.archivedExecutionIds.length > 0
      ? `ArchivedOutputs: ${taskState.archivedExecutionIds.slice(-6).join(", ")}`
      : "",
  ].filter(Boolean);

  const summaryText = summaryLines.join("\n");
  const compactedMsg: ChatMessage = { role: "user", content: summaryText };

  return {
    messages: [systemMsg, compactedMsg, ...recent],
    taskState,
    summary: summaryText,
    compactedCount: nonSummaryMiddle.length,
  };
}
