export interface CloudflareCredentials {
  accountId: string;
  apiToken: string;
  source: "env" | "keyring" | "file" | "none";
}

export interface ModelConfig {
  fast: string;
  reasoning: string;
  fallback: string;
  activeTier: "fast" | "reasoning";
}

export interface ExecutionLimits {
  maxSteps: number;
  maxRetriesPerStep: number;
  commandTimeoutMs: number;
  maxOutputLines: number;
  maxOutputBytes: number;
  dailyNeuronLimit: number;
}

export interface AbashConfig {
  models: ModelConfig;
  limits: ExecutionLimits;
  theme: "dark" | "light";
  tuiMode: "inline" | "fullscreen";
}

export const DEFAULT_CONFIG: AbashConfig = {
  models: {
    fast: "@cf/meta/llama-3.1-8b-instruct-fast",
    reasoning: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    fallback: "@cf/meta/llama-3.1-8b-instruct-fast",
    activeTier: "reasoning",
  },
  limits: {
    maxSteps: 12,
    maxRetriesPerStep: 2,
    commandTimeoutMs: 30_000,
    maxOutputLines: 120,
    maxOutputBytes: 12_288,
    dailyNeuronLimit: 10_000,
  },
  theme: "dark",
  tuiMode: "inline",
};
