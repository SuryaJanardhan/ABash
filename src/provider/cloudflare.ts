import { CloudflareCredentials } from "../config/types.js";
import {
  BASH_TOOL_DEFINITION,
  BashToolCall,
  parseNativeToolCalls,
  parseStructuredFallback,
  RawNativeToolCall,
} from "./protocol.js";
import { UsageTracker } from "./usage.js";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ChatMessage {
  role: ChatRole;
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: RawNativeToolCall[];
}

export interface CompletionResult {
  content: string;
  toolCalls: BashToolCall[];
  modelUsed: string;
  promptTokens: number;
  completionTokens: number;
}

export interface CloudflareModelInfo {
  id: string;
  name?: string;
  description?: string;
  task?: { name?: string };
}

export class QuotaExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExhaustedError";
  }
}

export interface ChatOptions {
  model: string;
  fallbackModel?: string;
  messages: ChatMessage[];
  disableTools?: boolean;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  onToken?: (chunk: string) => void;
}

export class CloudflareProvider {
  constructor(
    private readonly credentials: CloudflareCredentials,
    private readonly usageTracker: UsageTracker,
    private readonly dailyNeuronLimit: number
  ) {}

  public async chat(options: ChatOptions): Promise<CompletionResult> {
    if (!this.credentials.accountId || !this.credentials.apiToken) {
      throw new Error(
        "Cloudflare credentials missing. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN or run `abash doctor`."
      );
    }

    if (this.usageTracker.isOverLimit(this.dailyNeuronLimit)) {
      const u = this.usageTracker.getUsage();
      throw new QuotaExhaustedError(
        `Daily Cloudflare free-tier budget reached (${u.estimatedNeurons}/${this.dailyNeuronLimit} est. Neurons used on ${u.utcDate} UTC). Resets at 00:00 UTC. Refusing to switch to paid inference.`
      );
    }

    try {
      return await this.chatWithRetries(options.model, options);
    } catch (err) {
      if (err instanceof QuotaExhaustedError || (err as Error)?.name === "AbortError") {
        throw err;
      }
      if (options.fallbackModel && options.fallbackModel !== options.model) {
        return await this.chatWithRetries(options.fallbackModel, options);
      }
      throw err;
    }
  }

  private async chatWithRetries(model: string, options: ChatOptions): Promise<CompletionResult> {
    const maxAttempts = 3;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.streamCompletion(model, options);
      } catch (err) {
        lastError = err;
        if (err instanceof QuotaExhaustedError || (err as Error)?.name === "AbortError") {
          throw err;
        }
        const status = (err as { status?: number })?.status;
        const retryable = status === 429 || (status !== undefined && status >= 500);
        if (!retryable || attempt === maxAttempts) {
          throw err;
        }
        const delayMs = 800 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 250);
        await sleep(delayMs, options.signal);
      }
    }

    throw lastError;
  }

  private async streamCompletion(model: string, options: ChatOptions): Promise<CompletionResult> {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      this.credentials.accountId
    )}/ai/v1/chat/completions`;

    // Use non-streaming JSON when tools are enabled so Cloudflare returns reliable native tool_calls
    const useStream = Boolean(options.disableTools);

    const body: Record<string, unknown> = {
      model,
      messages: options.messages,
      stream: useStream,
      max_tokens: options.maxTokens ?? 1024,
      temperature: options.temperature ?? 0.2,
    };
    if (!options.disableTools) {
      body.tools = [BASH_TOOL_DEFINITION];
      body.tool_choice = "auto";
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.credentials.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      if (res.status === 402 || /neuron|quota|free allocation|exceeded/i.test(errText)) {
        this.usageTracker.markExhausted();
        throw new QuotaExhaustedError(
          `Cloudflare Workers AI free-tier quota exhausted (HTTP ${res.status}). Resets at 00:00 UTC.`
        );
      }
      const err = new Error(`Cloudflare API error (${res.status}): ${errText.slice(0, 300)}`) as Error & {
        status?: number;
      };
      err.status = res.status;
      throw err;
    }

    if (!useStream) {
      const rawBody = await res.text();
      let json: {
        choices?: Array<{
          message?: {
            content?: string | number | null;
            tool_calls?: RawNativeToolCall[];
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; neurons?: number };
      };
      try {
        json = JSON.parse(rawBody);
      } catch (e) {
        throw new Error(`Cloudflare returned non-JSON response (${(e as Error).message}): ${rawBody.slice(0, 200)}`);
      }
      const msg = json.choices?.[0]?.message;
      const content =
        msg?.content !== undefined && msg?.content !== null ? String(msg.content) : "";
      const promptTokens = json.usage?.prompt_tokens ?? 100;
      const completionTokens = json.usage?.completion_tokens ?? Math.max(1, Math.ceil(content.length / 4));
      const actualNeurons = json.usage?.neurons;

      this.usageTracker.record(
        model,
        promptTokens,
        completionTokens,
        actualNeurons && actualNeurons > 0 ? actualNeurons : undefined
      );

      let toolCalls = parseNativeToolCalls(msg?.tool_calls);
      if (toolCalls.length === 0) {
        const fallback = parseStructuredFallback(content);
        if (fallback) toolCalls = [fallback];
      }
      if (toolCalls.length === 0 && content) {
        options.onToken?.(content);
      }

      return {
        content,
        toolCalls,
        modelUsed: model,
        promptTokens,
        completionTokens,
      };
    }

    if (!res.body) {
      throw new Error("Empty response body from Cloudflare Workers AI.");
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let promptTokens = 0;
    let completionTokens = 0;
    let actualNeurons = 0;
    const toolCallAcc = new Map<number, { id: string; name: string; arguments: string }>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;

        let parsed: {
          choices?: Array<{
            delta?: {
              content?: string | number | null;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; neurons?: number };
        };

        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }

        if (parsed.usage) {
          if (typeof parsed.usage.prompt_tokens === "number" && parsed.usage.prompt_tokens > 0) {
            promptTokens += parsed.usage.prompt_tokens;
          }
          if (typeof parsed.usage.completion_tokens === "number" && parsed.usage.completion_tokens > 0) {
            completionTokens += parsed.usage.completion_tokens;
          }
          if (typeof parsed.usage.neurons === "number" && parsed.usage.neurons > 0) {
            actualNeurons += parsed.usage.neurons;
          }
        }

        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;

        if (delta.content !== undefined && delta.content !== null) {
          const textChunk = String(delta.content);
          if (textChunk.length > 0) {
            content += textChunk;
            options.onToken?.(textChunk);
          }
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const existing = toolCallAcc.get(idx) ?? { id: tc.id ?? `call_${idx}`, name: "", arguments: "" };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) existing.arguments += tc.function.arguments;
            toolCallAcc.set(idx, existing);
          }
        }
      }
    }

    // Approximate token counts if Cloudflare SSE stream omitted usage metadata
    if (promptTokens === 0) {
      const promptChars = options.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
      promptTokens = Math.max(1, Math.ceil(promptChars / 4));
    }
    if (completionTokens === 0) {
      completionTokens = Math.max(1, Math.ceil((content.length + toolCallAcc.size * 60) / 4));
    }

    this.usageTracker.record(
      model,
      promptTokens,
      completionTokens,
      actualNeurons > 0 ? actualNeurons : undefined
    );

    const nativeCalls: RawNativeToolCall[] = Array.from(toolCallAcc.values()).map((tc) => ({
      id: tc.id,
      type: "function",
      function: { name: tc.name, arguments: tc.arguments },
    }));

    let toolCalls = parseNativeToolCalls(nativeCalls);
    if (toolCalls.length === 0) {
      const fallback = parseStructuredFallback(content);
      if (fallback) toolCalls = [fallback];
    }

    return {
      content,
      toolCalls,
      modelUsed: model,
      promptTokens,
      completionTokens,
    };
  }

  public async listModels(task: string = "Text Generation"): Promise<CloudflareModelInfo[]> {
    if (!this.credentials.accountId || !this.credentials.apiToken) {
      throw new Error("Cloudflare credentials missing.");
    }
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      this.credentials.accountId
    )}/ai/models/search?task=${encodeURIComponent(task)}&per_page=50`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.credentials.apiToken}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Cloudflare models (HTTP ${res.status})`);
    }
    const json = (await res.json()) as { result?: CloudflareModelInfo[] };
    return json.result ?? [];
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      },
      { once: true }
    );
  });
}
