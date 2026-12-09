import React from "react";
import { Box, Text } from "ink";
import { SessionRecord } from "../../memory/store.js";
import { DesignTokens } from "../tokens.js";

export interface SessionsPanelProps {
  sessions: SessionRecord[];
  messageCounts: Record<string, number>;
  cursor: number;
  searchQuery: string;
  confirmDeleteId: string | null;
  statusMessage?: string;
  cols: number;
  tokens: DesignTokens;
}

export const SessionsPanel: React.FC<SessionsPanelProps> = ({
  sessions,
  messageCounts,
  cursor,
  searchQuery,
  confirmDeleteId,
  statusMessage,
  cols,
  tokens,
}) => {
  const wide = cols >= 90;
  const idx = sessions.length > 0 ? cursor % sessions.length : 0;
  const selected = sessions[idx];

  return (
    <Box borderStyle="round" borderColor={tokens.primary} paddingX={2} flexDirection="column" marginBottom={1}>
      <Text bold color={tokens.primary}>
        Session Browser{" "}
        <Text color={tokens.muted}>(Enter resume • f fork • e export • d delete • / search • Esc close)</Text>
      </Text>
      {searchQuery ? (
        <Text color={tokens.secondary}>Filter: {searchQuery}</Text>
      ) : null}

      {confirmDeleteId ? (
        <Box borderStyle="single" borderColor={tokens.error} paddingX={1} marginY={1}>
          <Text color={tokens.error} bold>
            Delete session {confirmDeleteId}? Press [y] to confirm or [n] to cancel.
          </Text>
        </Box>
      ) : null}

      {statusMessage ? <Text color={tokens.success}>{statusMessage}</Text> : null}

      {sessions.length === 0 ? (
        <Text color={tokens.muted}>No matching sessions.</Text>
      ) : (
        <Box flexDirection={wide ? "row" : "column"} marginTop={1}>
          <Box flexDirection="column" width={wide ? 42 : undefined} marginRight={wide ? 2 : 0}>
            {sessions.slice(0, 10).map((s, i) => (
              <Text key={s.id} color={i === idx ? tokens.primary : tokens.fg} bold={i === idx}>
                {i === idx ? "❯ " : "  "}
                {s.id} • {s.title.slice(0, 26)}
              </Text>
            ))}
          </Box>
          {selected && wide ? (
            <Box flexDirection="column" borderStyle="single" borderColor={tokens.border} paddingX={1} flexGrow={1}>
              <Text bold color={tokens.secondary}>
                {selected.title}
              </Text>
              <Text color={tokens.muted}>ID: {selected.id} • Status: {selected.status}</Text>
              <Text color={tokens.muted}>Updated: {selected.updatedAt.slice(0, 19).replace("T", " ")}</Text>
              <Text color={tokens.muted}>Messages: {messageCounts[selected.id] ?? 0} • CWD: {selected.cwd}</Text>
              {selected.summary ? (
                <Text color={tokens.fg}>Summary: {selected.summary.slice(0, 160)}</Text>
              ) : (
                <Text color={tokens.muted}>No compacted summary yet.</Text>
              )}
            </Box>
          ) : null}
        </Box>
      )}
    </Box>
  );
};
