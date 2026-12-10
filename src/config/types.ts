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

export type ThemeName =
  | "dark"
  | "light"
  | "cyberpunk"
  | "monochrome"
  | "native"
  | "tokyonight"
  | "catppuccin";

export interface AbashConfig {
  userName: string;
  models: ModelConfig;
  limits: ExecutionLimits;
  theme: ThemeName;
  tuiMode: "inline" | "fullscreen";
}

export const DEFAULT_CONFIG: AbashConfig = {
  userName: "master Surya",
  models: {
    fast: "@cf/meta/llama-4-scout-17b-16e-instruct",
    reasoning: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    fallback: "@cf/meta/llama-4-scout-17b-16e-instruct",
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
