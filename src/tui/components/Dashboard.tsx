import React from "react";
import { Box, Text } from "ink";
import { ABASH_LOGO_ASCII, ABASH_LOGO_UNICODE, DesignTokens, gradientSpans } from "../tokens.js";

export interface DashboardProps {
  tokens: DesignTokens;
  version: string;
  osLabel: string;
  desktopEnv: string;
  cwd: string;
  model: string;
  tier: string;
  cfStatus: "ready" | "missing_creds" | "quota_exhausted";
  sessionId: string;
  sessionCount: number;
  memoryCount: number;
  permissionSummary: string;
  warnings: string[];
  cols: number;
}

export const Dashboard: React.FC<DashboardProps> = ({
  tokens,
  version,
  osLabel,
  desktopEnv,
  cwd,
  model,
  tier,
  cfStatus,
  sessionId,
  sessionCount,
  memoryCount,
  permissionSummary,
  warnings,
  cols,
}) => {
  const twoCol = cols >= 100;
  const boxWidth = Math.min(106, Math.max(44, cols - 2));
  const logoLines = tokens.unicode ? ABASH_LOGO_UNICODE : ABASH_LOGO_ASCII;
  const cfLabel =
    cfStatus === "ready"
      ? "connected"
      : cfStatus === "quota_exhausted"
        ? "quota exhausted"
        : "credentials missing";
  const cfColor =
    cfStatus === "ready" ? tokens.success : cfStatus === "quota_exhausted" ? tokens.error : tokens.warning;

  return (
    <Box flexDirection="column" marginBottom={1} width={boxWidth}>
      <Box borderStyle="round" borderColor={tokens.border} paddingX={2} flexDirection="column">
        <Box flexDirection="column" marginBottom={1}>
          {logoLines.map((line, idx) => {
            const grad = gradientSpans(line, tokens.primary, tokens.secondary);
            return (
              <Text key={idx}>
                {grad.map((g, gi) => (
                  <Text key={gi} bold color={g.color}>
                    {g.char}
                  </Text>
                ))}
                {idx === 0 ? (
                  <Text color={tokens.secondary} bold>
                    {"   "}Abash v{version}
                  </Text>
                ) : (
                  <Text color={tokens.muted}>{"  "}One tool. Infinite possibilities.</Text>
                )}
              </Text>
            );
          })}
        </Box>

        {!twoCol ? (
          <Box flexDirection="column">
            <Text color={tokens.muted}>
              System  <Text color={tokens.fg}>{osLabel}</Text> ({desktopEnv})
            </Text>
            <Text color={tokens.muted}>
              Dir     <Text color={tokens.fg}>{cwd}</Text>
            </Text>
            <Text color={tokens.muted}>
              Model   <Text color={tokens.secondary}>{model}</Text> ({tier}) • CF:{" "}
              <Text color={cfColor}>{cfLabel}</Text>
            </Text>
            <Text color={tokens.muted}>
              Session <Text color={tokens.primary}>{sessionId}</Text> ({sessionCount} saved) • Memory: {memoryCount}
            </Text>
            <Text color={tokens.muted}>Policy  {permissionSummary}</Text>
          </Box>
        ) : (
          <Box flexDirection="column">
            <Box>
              <Box width={46}>
                <Text color={tokens.muted}>
                  System  <Text color={tokens.fg}>{osLabel}</Text> ({desktopEnv})
                </Text>
              </Box>
              <Text color={tokens.muted}>
                Cloudflare  <Text color={cfColor}>{cfLabel}</Text>
              </Text>
            </Box>
            <Box>
              <Box width={46}>
                <Text color={tokens.muted}>
                  Dir     <Text color={tokens.fg}>{cwd.slice(0, 34)}</Text>
                </Text>
              </Box>
              <Text color={tokens.muted}>
                Model       <Text color={tokens.secondary}>{model}</Text> ({tier})
              </Text>
            </Box>
            <Box>
              <Box width={46}>
                <Text color={tokens.muted}>
                  Session <Text color={tokens.primary}>{sessionId}</Text> ({sessionCount} saved)
                </Text>
              </Box>
              <Text color={tokens.muted}>
                Memory      <Text color={tokens.fg}>{memoryCount} items</Text> (FTS5+Vec)
              </Text>
            </Box>
            <Text color={tokens.muted}>
              Policy  <Text color={tokens.fg}>{permissionSummary}</Text>
            </Text>
          </Box>
        )}

        <Box marginTop={1}>
          <Text color={tokens.muted}>
            <Text color={tokens.secondary}>Ctrl+P</Text> palette • <Text color={tokens.secondary}>/</Text> commands •{" "}
            <Text color={tokens.secondary}>@</Text> files • <Text color={tokens.secondary}>Ctrl+O</Text> details •{" "}
            <Text color={tokens.secondary}>Ctrl+Y</Text> copy
          </Text>
        </Box>

        {warnings.map((w, i) => (
          <Text key={i} color={tokens.warning} bold>
            ! {w}
          </Text>
        ))}
      </Box>
    </Box>
  );
};
