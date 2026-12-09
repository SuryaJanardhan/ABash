import React from "react";
import { Box, Text } from "ink";
import { fuzzyMatch, SLASH_COMMANDS } from "../autocomplete.js";
import { DesignTokens } from "../tokens.js";

export interface CommandPaletteProps {
  query: string;
  cursor: number;
  tokens: DesignTokens;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ query, cursor, tokens }) => {
  const filtered = query.trim()
    ? SLASH_COMMANDS.filter((c) => fuzzyMatch(query.trim(), c.cmd.slice(1)) || fuzzyMatch(query.trim(), c.desc))
    : SLASH_COMMANDS;
  const activeIdx = filtered.length > 0 ? cursor % filtered.length : 0;

  return (
    <Box
      borderStyle="round"
      borderColor={tokens.primary}
      paddingX={2}
      flexDirection="column"
      marginBottom={1}
    >
      <Box justifyContent="space-between">
        <Text bold color={tokens.primary}>
          Command Palette
        </Text>
        <Text color={tokens.muted}>Up/Down • Enter run • Esc close</Text>
      </Box>

      <Box borderStyle="single" borderColor={tokens.border} paddingX={1} marginY={1}>
        <Text color={tokens.secondary} bold>
          &gt;{" "}
        </Text>
        <Text color={tokens.fg}>{query || ""}</Text>
        <Text backgroundColor={tokens.primary} color={tokens.name === "light" ? "white" : "black"}>
          {" "}
        </Text>
        {!query ? <Text color={tokens.muted}> Type to filter commands…</Text> : null}
      </Box>

      {filtered.length === 0 ? (
        <Text color={tokens.muted}>No matching commands.</Text>
      ) : (
        filtered.slice(0, 9).map((item, idx) => {
          const selected = idx === activeIdx;
          return (
            <Box key={item.cmd} justifyContent="space-between">
              <Text>
                <Text color={selected ? tokens.primary : tokens.muted} bold={selected}>
                  {selected ? "❯ " : "  "}
                  {item.cmd.padEnd(15)}
                </Text>
                <Text color={selected ? tokens.fg : tokens.muted}>{item.desc}</Text>
              </Text>
              {item.shortcut ? (
                <Text color={tokens.secondary} dimColor={!selected}>
                  [{item.shortcut}]
                </Text>
              ) : null}
            </Box>
          );
        })
      )}
    </Box>
  );
};
