import React from "react";
import figlet from "figlet";
import { Box, Text } from "ink";
import { DesignTokens } from "../tokens.js";

export interface DashboardProps {
  tokens: DesignTokens;
  warnings?: string[];
}

const BAND_COLORS = ["#a78bfa", "#818cf8", "#38bdf8", "#22d3ee", "#34d399", "#f472b6"];

let cachedBannerLines: string[] | null = null;

function getBannerLines(): string[] {
  if (cachedBannerLines) return cachedBannerLines;
  try {
    const raw = figlet.textSync("ABASH", { font: "ANSI Shadow" });
    cachedBannerLines = raw.split("\n").filter((l) => l.trim().length > 0);
  } catch {
    cachedBannerLines = ["  [ ABASH ]  "];
  }
  return cachedBannerLines;
}

export const Dashboard: React.FC<DashboardProps> = ({ tokens, warnings = [] }) => {
  const lines = tokens.unicode ? getBannerLines() : ["  [ ABASH ]  "];

  return (
    <Box flexDirection="column" marginBottom={1} paddingLeft={1}>
      {lines.map((line, idx) => (
        <Text
          key={idx}
          bold
          color={tokens.noColor ? undefined : BAND_COLORS[idx % BAND_COLORS.length]}
        >
          {line}
        </Text>
      ))}
      {warnings.map((w, i) => (
        <Text key={i} color={tokens.warning} bold>
          ! {w}
        </Text>
      ))}
    </Box>
  );
};
