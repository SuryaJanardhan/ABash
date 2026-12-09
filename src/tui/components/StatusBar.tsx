import React from "react";
import { Box, Text } from "ink";
import path from "node:path";
import { DesignTokens } from "../tokens.js";

export interface StatusBarProps {
  tokens: DesignTokens;
  agentState: "idle" | "thinking" | "running" | "approval";
  model: string;
  tier: string;
  cwd: string;
  contextTokens: number;
  maxContextTokens: number;
  neuronsUsed: number;
  neuronLimit: number;
  sessionId: string;
  permissionMode: string;
  durationSec?: string;
  cols: number;
}

function miniBar(ratio: number, width = 6): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

export const StatusBar: React.FC<StatusBarProps> = ({
  tokens,
  agentState,
  model,
  tier,
  cwd,
  contextTokens,
  maxContextTokens,
  neuronsUsed,
  neuronLimit,
  sessionId,
  permissionMode,
  durationSec,
  cols,
}) => {
  const narrow = cols < 85;
  const ultraWide = cols >= 120;
  const shortModel = model.split("/").pop() || model;
  const shortDir = path.basename(cwd) || cwd;

  const stateColor =
    agentState === "idle"
      ? tokens.success
      : agentState === "approval"
        ? tokens.warning
        : tokens.secondary;

  const qRatio = neuronsUsed / Math.max(1, neuronLimit);
  const qPct = Math.min(100, Math.round(qRatio * 100));
  const cRatio = contextTokens / Math.max(1, maxContextTokens);
  const cPct = Math.min(100, Math.round(cRatio * 100));

  return (
    <Box justifyContent="space-between" paddingX={1}>
      <Text>
        <Text color={stateColor} bold>
          ● {agentState.toUpperCase()}
        </Text>
        {durationSec && agentState !== "idle" ? (
          <Text color={tokens.muted}> ({durationSec}s)</Text>
        ) : null}
        <Text color={tokens.muted}> • </Text>
        <Text color={tokens.fg}>{shortModel}</Text>
        <Text color={tokens.muted}> ({tier})</Text>
        {!narrow ? (
          <Text color={tokens.muted}>
            {" "}
            • {shortDir} • Ctrl+P palette
          </Text>
        ) : null}
        {ultraWide ? <Text color={tokens.primary}> • {sessionId}</Text> : null}
      </Text>

      <Text>
        <Text color={qPct > 85 ? tokens.error : tokens.success}>
          [{miniBar(qRatio)}] {qPct}% ({neuronsUsed}/{neuronLimit} est)
        </Text>
        {!narrow ? (
          <Text color={cPct > 80 ? tokens.warning : tokens.muted}>
            {" "}
            • Ctx [{miniBar(cRatio, 5)}] ~{contextTokens}t
          </Text>
        ) : null}
      </Text>
    </Box>
  );
};
