import React from "react";
import { Box, Text } from "ink";
import { DesignTokens } from "../tokens.js";

export type StructuredPayload =
  | { type: "table"; title?: string; headers: string[]; rows: string[][] }
  | { type: "bar_chart"; title?: string; items: Array<{ label: string; value: number; max?: number; unit?: string }> }
  | { type: "progress"; title?: string; value: number; max: number; label?: string }
  | { type: "kv"; title?: string; entries: Array<{ key: string; value: string }> }
  | { type: "tree"; title?: string; lines: string[] }
  | { type: "diff"; title?: string; before: string[]; after: string[] }
  | { type: "checklist"; title?: string; items: Array<{ label: string; done: boolean }> };

export function extractStructuredViews(text: string): {
  cleanText: string;
  views: StructuredPayload[];
} {
  const views: StructuredPayload[] = [];
  const cleanText = text
    .replace(/<render_view>\s*([\s\S]*?)\s*<\/render_view>/gi, (_m, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as StructuredPayload;
        if (parsed && typeof parsed.type === "string") {
          views.push(parsed);
        }
      } catch {
        // Strip malformed <render_view> tags so raw XML never leaks into UI
        return "";
      }
      return "";
    })
    .trim();

  return { cleanText, views };
}

export const StructuredView: React.FC<{ view: StructuredPayload; tokens: DesignTokens }> = ({
  view,
  tokens,
}) => {
  if (view.type === "table") {
    const widths = view.headers.map((h, col) =>
      Math.max(h.length, ...view.rows.map((r) => (r[col] ?? "").length))
    );
    const fmtRow = (cols: string[]) => cols.map((c, i) => (c ?? "").padEnd(widths[i] ?? 4)).join("  ");
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={tokens.border} paddingX={1} marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        <Text bold color={tokens.secondary}>
          {fmtRow(view.headers)}
        </Text>
        <Text color={tokens.muted}>{widths.map((w) => "─".repeat(w)).join("  ")}</Text>
        {view.rows.map((row, rIdx) => (
          <Text key={rIdx} color={tokens.fg}>
            {fmtRow(row)}
          </Text>
        ))}
      </Box>
    );
  }

  if (view.type === "bar_chart") {
    const maxVal = Math.max(1, ...view.items.map((i) => i.max ?? i.value));
    const maxLabel = Math.max(8, ...view.items.map((i) => i.label.length));
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={tokens.border} paddingX={1} marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        {view.items.map((item, idx) => {
          const barLen = Math.max(1, Math.round((item.value / maxVal) * 20));
          return (
            <Text key={idx}>
              <Text color={tokens.fg}>{item.label.padEnd(maxLabel)} </Text>
              <Text color={tokens.secondary}>{"█".repeat(barLen)}</Text>
              <Text color={tokens.muted}>
                {" "}
                {item.value}
                {item.unit ?? ""}
              </Text>
            </Text>
          );
        })}
      </Box>
    );
  }

  if (view.type === "progress") {
    const pct = Math.max(0, Math.min(100, Math.round((view.value / Math.max(1, view.max)) * 100)));
    const filled = Math.round((pct / 100) * 20);
    return (
      <Box flexDirection="column" marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        <Text>
          <Text color={tokens.success}>[{"█".repeat(filled)}</Text>
          <Text color={tokens.muted}>{"░".repeat(20 - filled)}]</Text>
          <Text color={tokens.fg}>
            {" "}
            {pct}% {view.label ?? ""}
          </Text>
        </Text>
      </Box>
    );
  }

  if (view.type === "kv") {
    const maxK = Math.max(6, ...view.entries.map((e) => e.key.length));
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={tokens.border} paddingX={1} marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        {view.entries.map((e, i) => (
          <Text key={i}>
            <Text color={tokens.muted}>{e.key.padEnd(maxK)} : </Text>
            <Text color={tokens.fg}>{e.value}</Text>
          </Text>
        ))}
      </Box>
    );
  }

  if (view.type === "tree") {
    return (
      <Box flexDirection="column" paddingX={1} marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        {view.lines.map((l, i) => (
          <Text key={i} color={tokens.fg}>
            {l}
          </Text>
        ))}
      </Box>
    );
  }

  if (view.type === "diff") {
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={tokens.border} paddingX={1} marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        {view.before.map((l, i) => (
          <Text key={`b_${i}`} color={tokens.error}>
            - {l}
          </Text>
        ))}
        {view.after.map((l, i) => (
          <Text key={`a_${i}`} color={tokens.success}>
            + {l}
          </Text>
        ))}
      </Box>
    );
  }

  if (view.type === "checklist") {
    return (
      <Box flexDirection="column" paddingX={1} marginBottom={1}>
        {view.title ? (
          <Text bold color={tokens.primary}>
            {view.title}
          </Text>
        ) : null}
        {view.items.map((it, i) => (
          <Text key={i}>
            <Text color={it.done ? tokens.success : tokens.muted}>{it.done ? "✓ " : "○ "}</Text>
            <Text color={tokens.fg}>{it.label}</Text>
          </Text>
        ))}
      </Box>
    );
  }

  return null;
};
