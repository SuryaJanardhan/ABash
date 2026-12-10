import React, { useEffect, useState } from "react";
import cliSpinners from "cli-spinners";
import { Box, Text } from "ink";
import { DesignTokens } from "../tokens.js";

export interface SpinnerProps {
  label: string;
  mode?: "thinking" | "running";
  startedAtMs: number;
  tokens: DesignTokens;
  hint?: string;
}

const CYCLE_COLORS = ["#a78bfa", "#22d3ee", "#34d399", "#f472b6", "#fbbf24"];

export const Spinner: React.FC<SpinnerProps> = ({
  label,
  mode = "thinking",
  startedAtMs,
  tokens,
  hint,
}) => {
  const [tick, setTick] = useState(0);

  const spinner = mode === "running" ? cliSpinners.aesthetic : cliSpinners.dots12;
  const barSpinner = cliSpinners.bouncingBar;

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 80);
    return () => clearInterval(timer);
  }, []);

  const frame = tokens.unicode
    ? spinner.frames[tick % spinner.frames.length]
    : cliSpinners.line.frames[tick % cliSpinners.line.frames.length];
  const barFrame = tokens.unicode
    ? barSpinner.frames[tick % barSpinner.frames.length]
    : "";
  const elapsed = ((Date.now() - startedAtMs) / 1000).toFixed(1);
  const animColor = tokens.noColor
    ? undefined
    : CYCLE_COLORS[Math.floor(tick / 3) % CYCLE_COLORS.length];

  return (
    <Box marginBottom={1}>
      <Text color={animColor} bold>
        {frame}{" "}
      </Text>
      {barFrame ? (
        <Text color={tokens.secondary} bold>
          {barFrame}{" "}
        </Text>
      ) : null}
      <Text color={tokens.fg} bold>
        {label}
      </Text>
      <Text color={tokens.muted}>
        {" "}
        ({elapsed}s{hint ? ` • ${hint}` : ""})
      </Text>
    </Box>
  );
};
