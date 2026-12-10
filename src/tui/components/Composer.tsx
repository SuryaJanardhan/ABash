import React from "react";
import { Box, Text } from "ink";
import { SlashCommandItem } from "../autocomplete.js";
import { DesignTokens } from "../tokens.js";

export interface ComposerProps {
  value: string;
  cursorPos: number;
  busy: boolean;
  cols: number;
  tokens: DesignTokens;
  slashMatches: SlashCommandItem[];
  slashCursor: number;
  pathMatches: string[];
  pathCursor: number;
}

export const Composer: React.FC<ComposerProps> = ({
  value,
  cursorPos,
  busy,
  cols,
  tokens,
  slashMatches,
  slashCursor,
  pathMatches,
  pathCursor,
}) => {
  const divider = "─".repeat(Math.max(30, cols - 2));
  const clamped = Math.max(0, Math.min(cursorPos, value.length));
  const lines = value.split("\n");

  // Map flat cursorPos to (lineIdx, colIdx)
  let remaining = clamped;
  let curLine = 0;
  let curCol = 0;
  for (let i = 0; i < lines.length; i++) {
    if (remaining <= lines[i].length) {
      curLine = i;
      curCol = remaining;
      break;
    }
    remaining -= lines[i].length + 1;
  }

  return (
    <Box flexDirection="column">
      <Text color={tokens.border}>{divider}</Text>

      {value.length === 0 ? (
        <Box paddingX={1}>
          <Text bold color={tokens.primary}>
            ▸{" "}
          </Text>
          <Text backgroundColor={tokens.primary} color={tokens.name === "light" ? "white" : "black"}>
            {" "}
          </Text>
          <Text color={tokens.muted}>
            {busy
              ? " Type next prompt (queued) or Esc/Ctrl+C to interrupt…"
              : " Ask Abash anything… (/ commands, @ files, Ctrl+J newline)"}
          </Text>
        </Box>
      ) : (
        lines.map((lineText, idx) => {
          const isCursorLine = idx === curLine;
          const before = isCursorLine ? lineText.slice(0, curCol) : lineText;
          const curChar = isCursorLine ? lineText[curCol] ?? " " : "";
          const after = isCursorLine ? lineText.slice(curCol + 1) : "";

          return (
            <Box key={idx} paddingX={1}>
              <Text bold color={tokens.primary}>
                {idx === 0 ? "▸ " : "  "}
              </Text>
              <Text color={tokens.fg}>
                {before}
                {isCursorLine ? (
                  <Text
                    backgroundColor={tokens.primary}
                    color={tokens.name === "light" ? "white" : "black"}
                  >
                    {curChar}
                  </Text>
                ) : null}
                {after}
              </Text>
            </Box>
          );
        })
      )}

      <Text color={tokens.border}>{divider}</Text>

      {slashMatches.length > 0 && (
        <Box flexDirection="column" paddingX={2} marginBottom={1}>
          {slashMatches.slice(0, 6).map((item, idx) => {
            const selected = idx === slashCursor % slashMatches.length;
            return (
              <Text key={item.cmd}>
                <Text color={selected ? tokens.primary : tokens.muted} bold={selected}>
                  {selected ? "❯ " : "  "}
                  {item.cmd.padEnd(15)}
                </Text>
                <Text color={tokens.muted}>{item.desc}</Text>
                {item.shortcut ? <Text color={tokens.secondary}> [{item.shortcut}]</Text> : null}
              </Text>
            );
          })}
        </Box>
      )}

      {pathMatches.length > 0 && (
        <Box flexDirection="column" paddingX={2} marginBottom={1}>
          {pathMatches.map((p, idx) => {
            const selected = idx === pathCursor % pathMatches.length;
            return (
              <Text key={p} color={selected ? tokens.secondary : tokens.muted} bold={selected}>
                {selected ? "❯ " : "  "}@{p}
              </Text>
            );
          })}
        </Box>
      )}
    </Box>
  );
};
