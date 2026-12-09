import { ChatMessage } from "../provider/cloudflare.js";
import { TaskComplexity } from "./complexity.js";

export interface ContextSection {
  name: string;
  content: string;
  priority: number;
  tokens: number;
}

export interface ContextBudgetResult {
  localContextBlock: string;
  sectionsIncluded: Array<{ name: string; tokens: number }>;
  totalContextTokens: number;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function getBudgetForComplexity(complexity: TaskComplexity): number {
  switch (complexity) {
    case "simple":
      return 350;
    case "moderate":
      return 900;
    case "complex":
      return 1800;
  }
}

export function assembleBudgetedContext(
  sections: Array<{ name: string; content: string; priority: number }>,
  complexity: TaskComplexity
): ContextBudgetResult {
  const maxBudget = getBudgetForComplexity(complexity);
  const scored: ContextSection[] = sections
    .filter((s) => s.content.trim().length > 0)
    .map((s) => ({
      ...s,
      tokens: estimateTokens(s.content),
    }))
    .sort((a, b) => b.priority - a.priority);

  const chosen: ContextSection[] = [];
  let usedTokens = 0;

  for (const sec of scored) {
    if (usedTokens + sec.tokens <= maxBudget) {
      chosen.push(sec);
      usedTokens += sec.tokens;
    } else if (usedTokens < maxBudget && sec.priority >= 80) {
      const remainingChars = Math.max(80, (maxBudget - usedTokens) * 4);
      const clipped = sec.content.slice(0, remainingChars) + "\n...[clipped]";
      const clippedTokens = estimateTokens(clipped);
      chosen.push({ ...sec, content: clipped, tokens: clippedTokens });
      usedTokens += clippedTokens;
    }
  }

  return {
    localContextBlock: chosen.map((c) => `[${c.name}]\n${c.content}`).join("\n\n"),
    sectionsIncluded: chosen.map((c) => ({ name: c.name, tokens: c.tokens })),
    totalContextTokens: usedTokens,
  };
}

/**
 * Builds the ephemeral API message payload without mutating stored clean history
 * with stale <local_context> blobs from earlier turns.
 */
export function buildEphemeralMessages(
  history: ChatMessage[],
  localContextBlock: string
): ChatMessage[] {
  if (!localContextBlock.trim() || history.length === 0) return history;
  const copy = [...history];
  for (let i = copy.length - 1; i >= 0; i--) {
    if (copy[i].role === "user" && copy[i].content && !copy[i].content?.startsWith("Command result")) {
      copy[i] = {
        ...copy[i],
        content: `${copy[i].content}\n\n<local_context>\n${localContextBlock}\n</local_context>`,
      };
      break;
    }
  }
  return copy;
}
