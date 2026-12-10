import React from "react";
import { Box, Text } from "ink";
import { highlightBashTokens } from "../highlight.js";
import { DesignTokens } from "../tokens.js";

export type BashExecStatus =
  | "pending_approval"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed_out";

export interface BashBlockProps {
  command: string;
  cwd?: string;
  status: BashExecStatus;
  durationMs?: number;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  expanded?: boolean;
  tokens: DesignTokens;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const BashBlock: React.FC<BashBlockProps> = ({
  command,
  cwd,
  status,
  durationMs,
  exitCode,
  stdout = "",
  stderr = "",
  expanded = false,
  tokens,
}) => {
  const cmdSpans = highlightBashTokens(command);

  const badge =
    status === "completed"
      ? { glyph: "✓", color: tokens.success, label: "completed" }
      : status === "failed"
        ? { glyph: "✗", color: tokens.error, label: `failed (exit ${exitCode ?? "?"})` }
        : status === "timed_out"
          ? { glyph: "⏱", color: tokens.warning, label: "timed out" }
          : status === "cancelled"
            ? { glyph: "■", color: tokens.warning, label: "cancelled" }
            : status === "pending_approval"
              ? { glyph: "?", color: tokens.warning, label: "pending approval" }
              : { glyph: "◉", color: tokens.secondary, label: "running" };

  const outLines = stdout
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  const errLines = stderr
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  const totalLines = outLines.length + errLines.length;
  const totalBytes = Buffer.byteLength(stdout + stderr, "utf8");

  const maxOut = expanded ? 35 : 4;
  const shownOut = outLines.slice(0, maxOut);
  // Never hide critical stderr lines inside collapsed output
  const shownErr = errLines.slice(0, expanded ? 35 : 8);
  const hiddenOut = Math.max(0, outLines.length - shownOut.length);

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text>
        <Text color={badge.color} bold>
          ┃ {badge.glyph}{" "}
        </Text>
        <Text
          backgroundColor={tokens.noColor ? undefined : badge.color}
          color={tokens.noColor ? undefined : "black"}
          bold
        >
          {" BASH "}
        </Text>
        <Text> </Text>
        {cmdSpans.map((s, i) => (
          <Text key={i} color={tokens.noColor ? undefined : s.color} bold={s.bold}>
            {s.text}
          </Text>
        ))}
        <Text color={status === "failed" || status === "timed_out" ? badge.color : tokens.muted}>
          {" "}
          [{badge.label}
          {durationMs !== undefined ? ` • ${durationMs}ms` : ""}
          {totalLines > 0 ? ` • ${totalLines}L / ${formatBytes(totalBytes)}` : ""}]
        </Text>
      </Text>

      {cwd && cwd !== process.cwd() ? (
        <Text color={tokens.muted} dimColor>
          {"  "}cwd: {cwd}
        </Text>
      ) : null}

      {totalLines === 0 && (status === "completed" || status === "failed") ? (
        <Text color={tokens.muted} dimColor>
          {"  ⎿  "}(completed with no output)
        </Text>
      ) : null}

      {shownOut.map((l, idx) => (
        <Text key={`o_${idx}`} color={tokens.muted}>
          {idx === 0 ? "  ⎿  " : "     "}
          {l}
        </Text>
      ))}

      {shownErr.map((l, idx) => (
        <Text key={`e_${idx}`} color={tokens.error}>
          {shownOut.length === 0 && idx === 0 ? "  ⎿  " : "     "}
          {l}
        </Text>
      ))}

      {hiddenOut > 0 ? (
        <Text color={tokens.secondary} dimColor>
          {"     "}… +{hiddenOut} stdout lines (Ctrl+O to expand)
        </Text>
      ) : null}
    </Box>
  );
};
