import React, { useEffect, useState } from "react";
import { Box, Text } from "ink";
import { DesignTokens, gradientSpans } from "../tokens.js";

const FRAMES_UNICODE = ["⣾", "⣽", "⣻", "⢿", "⡿", "⣟", "⣯", "⣷"];
const FRAMES_ASCII = ["|", "/", "-", "\\"];

export interface SpinnerProps {
  label: string;
  startedAtMs: number;
  tokens: DesignTokens;
  hint?: string;
}

export const Spinner: React.FC<SpinnerProps> = ({ label, startedAtMs, tokens, hint }) => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 85);
    return () => clearInterval(timer);
  }, []);

  const frames = tokens.unicode ? FRAMES_UNICODE : FRAMES_ASCII;
  const frame = frames[tick % frames.length];
  const elapsed = ((Date.now() - startedAtMs) / 1000).toFixed(1);
  const grad = gradientSpans(label, tokens.primary, tokens.secondary);

  return (
    <Box marginBottom={1}>
      <Text color={tokens.secondary} bold>
        {frame}{" "}
      </Text>
      {grad.map((g, i) => (
        <Text key={i} color={g.color}>
          {g.char}
        </Text>
      ))}
      <Text color={tokens.muted}>
        {" "}
        ({elapsed}s{hint ? ` • ${hint}` : ""})
      </Text>
    </Box>
  );
};
