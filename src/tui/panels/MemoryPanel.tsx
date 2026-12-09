import React from "react";
import { Box, Text } from "ink";
import { MemoryLayer, MemoryRecord } from "../../memory/store.js";
import { DesignTokens } from "../tokens.js";

export const MEMORY_LAYERS: Array<MemoryLayer | "all"> = [
  "all",
  "episodic",
  "procedural",
  "long_term",
  "semantic",
  "working",
  "session",
];

export interface MemoryPanelProps {
  memories: MemoryRecord[];
  cursor: number;
  layerFilter: MemoryLayer | "all";
  dbSizeLabel: string;
  tokens: DesignTokens;
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({
  memories,
  cursor,
  layerFilter,
  dbSizeLabel,
  tokens,
}) => {
  const idx = memories.length > 0 ? cursor % memories.length : 0;
  const selected = memories[idx];

  return (
    <Box borderStyle="round" borderColor={tokens.secondary} paddingX={2} flexDirection="column" marginBottom={1}>
      <Box justifyContent="space-between">
        <Text bold color={tokens.secondary}>
          Memory Browser <Text color={tokens.muted}>(Tab layer • d delete • Esc close)</Text>
        </Text>
        <Text color={tokens.muted}>
          Layer: <Text color={tokens.primary}>{layerFilter}</Text> • DB: {dbSizeLabel}
        </Text>
      </Box>

      {memories.length === 0 ? (
        <Text color={tokens.muted}>No memories in this layer.</Text>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {memories.slice(0, 8).map((m, i) => (
            <Text key={m.id} color={i === idx ? tokens.primary : tokens.fg} bold={i === idx}>
              {i === idx ? "❯ " : "  "}[{m.layer}] {m.content.slice(0, 66)}
            </Text>
          ))}
          {selected ? (
            <Box borderStyle="single" borderColor={tokens.border} paddingX={1} marginTop={1} flexDirection="column">
              <Text color={tokens.muted}>
                ID: {selected.id.slice(0, 8)} • OS: {selected.osContext || "any"} • Session: {selected.sessionId || "none"} • {selected.updatedAt.slice(0, 16)}
              </Text>
              <Text color={tokens.fg}>{selected.content}</Text>
            </Box>
          ) : null}
        </Box>
      )}
    </Box>
  );
};
