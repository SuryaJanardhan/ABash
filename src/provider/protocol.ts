export interface BashToolCall {
  id: string;
  command: string;
  reason?: string;
  protocol: "native" | "structured_fallback";
}

export interface RawNativeToolCall {
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

export const BASH_TOOL_DEFINITION = {
  type: "function" as const,
  function: {
    name: "bash",
    description:
      "Execute a single Bash command on the user's Linux system. All file, process, package, and system operations must use this tool.",
    parameters: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "The exact Bash command to run.",
        },
        reason: {
          type: "string",
          description: "Brief explanation of why this command is needed.",
        },
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
};

export function parseNativeToolCalls(rawCalls: RawNativeToolCall[] | undefined): BashToolCall[] {
  if (!rawCalls || rawCalls.length === 0) return [];
  const parsed: BashToolCall[] = [];

  for (let i = 0; i < rawCalls.length; i++) {
    const call = rawCalls[i];
    if (call.function?.name !== "bash") continue;
    const rawArgs = call.function.arguments ?? "";
    try {
      const obj = JSON.parse(rawArgs) as { command?: unknown; reason?: unknown };
      if (typeof obj.command === "string" && obj.command.trim().length > 0) {
        parsed.push({
          id: call.id || `call_${i}`,
          command: obj.command.trim(),
          reason: typeof obj.reason === "string" ? obj.reason.trim() : undefined,
          protocol: "native",
        });
      }
    } catch {
      // Ignore malformed native tool call JSON; fallback parser may still inspect text
    }
  }
  return parsed;
}

/**
 * Validated structured-output fallback for open-weights models that emit
 * <bash_cmd>{"command": "...", "reason": "..."}</bash_cmd> or a tagged JSON block.
 */
export function parseStructuredFallback(text: string): BashToolCall | null {
  if (!text) return null;

  const tagMatch = text.match(/<bash_cmd>\s*([\s\S]*?)\s*<\/bash_cmd>/i);
  const jsonCandidate = tagMatch ? tagMatch[1] : extractJsonBlock(text);
  if (!jsonCandidate) {
    const pyCall = text.match(/\[?bash\(\s*command\s*=\s*(['"])([\s\S]*?)\1(?:\s*,\s*reason\s*=\s*(['"])([\s\S]*?)\3)?\s*\)\]?/i);
    if (pyCall && pyCall[2].trim()) {
      return {
        id: `fallback_${Date.now()}`,
        command: pyCall[2].trim(),
        reason: pyCall[4]?.trim(),
        protocol: "structured_fallback",
      };
    }
    return null;
  }

  try {
    const obj = JSON.parse(jsonCandidate) as {
      tool?: unknown;
      name?: unknown;
      command?: unknown;
      reason?: unknown;
      parameters?: { command?: unknown; reason?: unknown };
      arguments?: { command?: unknown; reason?: unknown };
    };
    const inner = obj.parameters ?? obj.arguments ?? obj;
    if (obj.tool && obj.tool !== "bash") return null;
    if (obj.name && obj.name !== "bash") return null;
    if (typeof inner.command === "string" && inner.command.trim().length > 0) {
      return {
        id: `fallback_${Date.now()}`,
        command: inner.command.trim(),
        reason: typeof inner.reason === "string" ? inner.reason.trim() : undefined,
        protocol: "structured_fallback",
      };
    }
  } catch {
    return null;
  }

  // Match Python-style [bash(command="...", reason="...")] emitted by Llama 4 Scout
  const pyCall = text.match(/\[?bash\(\s*command\s*=\s*(['"])([\s\S]*?)\1(?:\s*,\s*reason\s*=\s*(['"])([\s\S]*?)\3)?\s*\)\]?/i);
  if (pyCall && pyCall[2].trim()) {
    return {
      id: `fallback_${Date.now()}`,
      command: pyCall[2].trim(),
      reason: pyCall[4]?.trim(),
      protocol: "structured_fallback",
    };
  }

  return null;
}

function extractJsonBlock(text: string): string | null {
  const fenced = text.match(/```(?:json|bash_cmd)?\s*(\{[\s\S]*?"command"\s*:[\s\S]*?\})\s*```/i);
  if (fenced) return fenced[1];

  // Match bare inline Llama 3.3 tool-call JSON: {"name": "bash", "parameters": {"command": "..."}}
  const inlineTool = text.match(/(\{"name"\s*:\s*"bash"[\s\S]*?"command"\s*:[\s\S]*?\}\s*\})/i);
  if (inlineTool) return inlineTool[1];

  // Match bare single-line {"command": "..."}
  const inlineCmd = text.match(/(\{"command"\s*:\s*"[^"]+"[^}]*\})/i);
  if (inlineCmd) return inlineCmd[1];

  return null;
}

export function stripStructuredTags(text: string): string {
  return text
    .replace(/<bash_cmd>[\s\S]*?<\/bash_cmd>/gi, "")
    .replace(/<local_context>[\s\S]*?<\/local_context>/gi, "")
    .replace(/\{"name"\s*:\s*"bash"[\s\S]*?\}\s*\}/gi, "")
    .replace(/^\[Response\]\s*/i, "")
    .trim();
}
