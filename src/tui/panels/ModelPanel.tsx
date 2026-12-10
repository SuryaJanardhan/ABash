import React from "react";
import { Box, Text } from "ink";
import { DesignTokens } from "../tokens.js";

export interface ModelCatalogEntry {
  id: string;
  tier: "fast" | "reasoning";
  contextHint: string;
  toolCalling: string;
  costHint: string;
}

export const KNOWN_MODELS: ModelCatalogEntry[] = [
  {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    tier: "reasoning",
    contextHint: "24K-128K (CF hosted)",
    toolCalling: "native + fallback",
    costHint: "higher Neurons/tok",
  },
  {
    id: "@cf/meta/llama-4-scout-17b-16e-instruct",
    tier: "fast",
    contextHint: "128K",
    toolCalling: "native + fallback",
    costHint: "~7 Neurons/req",
  },
  {
    id: "@cf/meta/llama-3.1-8b-instruct-fast",
    tier: "fast",
    contextHint: "128K",
    toolCalling: "native + fallback",
    costHint: "low Neurons/tok",
  },
  {
    id: "@cf/qwen/qwen2.5-coder-32b-instruct",
    tier: "reasoning",
    contextHint: "32K",
    toolCalling: "structured fallback",
    costHint: "medium Neurons/tok",
  },
  {
    id: "@cf/ibm-granite/granite-4.0-h-micro",
    tier: "fast",
    contextHint: "32K",
    toolCalling: "native + fallback",
    costHint: "lowest Neurons/tok",
  },
];

export interface ModelPanelProps {
  activeModel: string;
  cursor: number;
  tokens: DesignTokens;
}

export const ModelPanel: React.FC<ModelPanelProps> = ({ activeModel, cursor, tokens }) => {
  const idx = cursor % KNOWN_MODELS.length;

  return (
    <Box borderStyle="round" borderColor={tokens.primary} paddingX={2} flexDirection="column" marginBottom={1}>
      <Text bold color={tokens.primary}>
        Cloudflare Model Selector <Text color={tokens.muted}>(Up/Down • Enter activate • Esc close)</Text>
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {KNOWN_MODELS.map((m, i) => {
          const isCurrent = m.id === activeModel;
          const selected = i === idx;
          return (
            <Box key={m.id} flexDirection="column" marginBottom={0}>
              <Text>
                <Text color={selected ? tokens.primary : tokens.muted} bold={selected}>
                  {selected ? "❯ " : "  "}
                  {m.id}
                </Text>
                {isCurrent ? (
                  <Text color={tokens.success} bold>
                    {" "}
                    [ACTIVE]
                  </Text>
                ) : null}
              </Text>
              <Text color={tokens.muted}>
                {"    "}tier={m.tier} • ctx={m.contextHint} • tools={m.toolCalling} • {m.costHint}
              </Text>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};
