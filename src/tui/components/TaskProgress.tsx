import React from "react";
import { Box, Text } from "ink";
import { DesignTokens } from "../tokens.js";

export interface ProgressStep {
  label: string;
  status: "done" | "active" | "pending" | "failed";
  command?: string;
}

export interface TaskProgressProps {
  steps: ProgressStep[];
  tokens: DesignTokens;
  expanded?: boolean;
}

export const TaskProgress: React.FC<TaskProgressProps> = ({ steps, tokens, expanded = false }) => {
  if (steps.length === 0) return null;

  return (
    <Box flexDirection="column" marginBottom={1} paddingLeft={1}>
      <Text bold color={tokens.primary}>
        ◆ Task Progress
      </Text>
      {steps.map((step, i) => {
        const glyph =
          step.status === "done"
            ? "✓"
            : step.status === "active"
              ? "◉"
              : step.status === "failed"
                ? "✗"
                : "○";
        const color =
          step.status === "done"
            ? tokens.success
            : step.status === "active"
              ? tokens.secondary
              : step.status === "failed"
                ? tokens.error
                : tokens.muted;

        return (
          <Box key={i} flexDirection="column" paddingLeft={2}>
            <Text>
              <Text color={color} bold>
                {glyph}{" "}
              </Text>
              <Text color={step.status === "pending" ? tokens.muted : tokens.fg}>{step.label}</Text>
            </Text>
            {expanded && step.command ? (
              <Text color={tokens.muted} dimColor>
                {"    $ "}
                {step.command}
              </Text>
            ) : null}
          </Box>
        );
      })}
    </Box>
  );
};
