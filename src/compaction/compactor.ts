import { ChatMessage } from "../provider/cloudflare.js";

export interface TaskState {
  objective: string;
  decisions: string[];
  importantPaths: string[];
  completedSteps: string[];
  unresolvedErrors: string[];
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
        decisions: [...prior.decisions],
        importantPaths: [...prior.importantPaths],
        completedSteps: [...prior.completedSteps],
        unresolvedErrors: [...prior.unresolvedErrors],
      }
    : {
        objective: "",
        decisions: [],
        importantPaths: [],
        completedSteps: [],
        unresolvedErrors: [],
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
 * Compacts older turns into a structured state + incremental summary,
 * keeping the system prompt and the most recent `keepRecent` messages intact.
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
  const middle = messages.slice(1, messages.length - keepRecent);
  const recent = messages.slice(messages.length - keepRecent);

  const nonSummaryMiddle = middle.filter(
    (m) => !(m.role === "user" && m.content?.startsWith("[COMPACTED_CONTEXT]"))
  );

  const taskState = extractTaskState(nonSummaryMiddle, priorState);

  const summaryLines = [
    "[COMPACTED_CONTEXT]",
    `Objective: ${taskState.objective || "N/A"}`,
    taskState.importantPaths.length > 0
      ? `Paths: ${taskState.importantPaths.join(", ")}`
      : "",
    taskState.completedSteps.length > 0
      ? `Completed: ${taskState.completedSteps.slice(-6).join(" | ")}`
      : "",
    taskState.unresolvedErrors.length > 0
      ? `Errors: ${taskState.unresolvedErrors.slice(-4).join(" | ")}`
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
