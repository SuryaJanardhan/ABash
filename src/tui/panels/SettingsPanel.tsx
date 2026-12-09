import React from "react";
import { Box, Text } from "ink";
import { AbashConfig, DEFAULT_CONFIG, ThemeName } from "../../config/types.js";
import { DesignTokens } from "../tokens.js";

export const SETTINGS_CATEGORIES = [
  { id: "general", label: "General", desc: "Core runtime & TUI mode defaults" },
  { id: "provider", label: "AI Provider", desc: "Cloudflare Workers AI credentials (masked)" },
  { id: "models", label: "Models", desc: "Active tier, fast & reasoning model IDs" },
  { id: "permissions", label: "Permissions", desc: "Capability & path access enforcement" },
  { id: "memory", label: "Memory", desc: "Local SQLite FTS5 + vector RAG storage" },
  { id: "sessions", label: "Sessions", desc: "Session persistence & resume behavior" },
  { id: "context", label: "Context Mgmt", desc: "Auto-compaction threshold & token budget" },
  { id: "bash", label: "Bash Execution", desc: "Command timeout, line & byte truncation caps" },
  { id: "appearance", label: "Appearance", desc: "Theme (dark/light/cyberpunk/mono/native)" },
  { id: "shortcuts", label: "Shortcuts", desc: "Keyboard bindings reference" },
  { id: "skills", label: "Skills", desc: "Built-in & ~/.config/abash/skills loading" },
  { id: "advanced", label: "Advanced", desc: "Step limits, retries & restore defaults" },
] as const;

export const THEME_ORDER: ThemeName[] = [
  "dark",
  "tokyonight",
  "catppuccin",
  "light",
  "cyberpunk",
  "monochrome",
  "native",
];

export interface SettingsPanelProps {
  config: AbashConfig;
  tokens: DesignTokens;
  catCursor: number;
  cols: number;
  credsSummary: string;
  onActionHint?: string;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  config,
  tokens,
  catCursor,
  cols,
  credsSummary,
}) => {
  const idx = catCursor % SETTINGS_CATEGORIES.length;
  const activeCat = SETTINGS_CATEGORIES[idx];
  const wide = cols >= 88;

  const renderDetail = () => {
    switch (activeCat.id) {
      case "general":
        return (
          <>
            <Text color={tokens.fg}>TUI Mode: <Text color={tokens.secondary}>{config.tuiMode}</Text></Text>
            <Text color={tokens.muted}>Space/Enter cycles TUI mode (inline / fullscreen).</Text>
          </>
        );
      case "provider":
        return (
          <>
            <Text color={tokens.fg}>Provider: <Text color={tokens.secondary}>Cloudflare Workers AI</Text></Text>
            <Text color={tokens.fg}>Credentials: <Text color={tokens.success}>{credsSummary}</Text></Text>
            <Text color={tokens.muted}>Tokens are masked and never logged or sent in prompts.</Text>
          </>
        );
      case "models":
        return (
          <>
            <Text color={tokens.fg}>Active Tier: <Text color={tokens.primary} bold>{config.models.activeTier}</Text></Text>
            <Text color={tokens.muted}>Fast: {config.models.fast}</Text>
            <Text color={tokens.muted}>Reasoning: {config.models.reasoning}</Text>
            <Text color={tokens.muted}>Press Space/Enter to toggle fast/reasoning tier.</Text>
          </>
        );
      case "permissions":
        return (
          <Text color={tokens.muted}>Use /permissions for interactive capability & path rules.</Text>
        );
      case "memory":
        return (
          <Text color={tokens.muted}>Local SQLite FTS5 + 256-dim vector RAG in ~/.local/share/abash/abash.db.</Text>
        );
      case "sessions":
        return (
          <Text color={tokens.muted}>Sessions auto-saved locally. Use /sessions to browse, fork, or export.</Text>
        );
      case "context":
        return (
          <>
            <Text color={tokens.fg}>Daily Neuron Limit: <Text color={tokens.secondary}>{config.limits.dailyNeuronLimit}</Text></Text>
            <Text color={tokens.muted}>Auto-compacts when context exceeds ~6000 estimated tokens.</Text>
          </>
        );
      case "bash":
        return (
          <>
            <Text color={tokens.fg}>Timeout: <Text color={tokens.secondary}>{config.limits.commandTimeoutMs}ms</Text></Text>
            <Text color={tokens.fg}>Max Output: <Text color={tokens.secondary}>{config.limits.maxOutputLines} lines / {config.limits.maxOutputBytes} bytes</Text></Text>
            <Text color={tokens.muted}>Press +/- to adjust timeout by 5s.</Text>
          </>
        );
      case "appearance":
        return (
          <>
            <Text color={tokens.fg}>Theme: <Text color={tokens.primary} bold>{config.theme}</Text></Text>
            <Text color={tokens.muted}>Press Space/Enter to cycle: dark, light, cyberpunk, monochrome, native.</Text>
          </>
        );
      case "shortcuts":
        return (
          <>
            <Text color={tokens.fg}>Ctrl+O : Inspect/expand Bash output</Text>
            <Text color={tokens.fg}>Ctrl+Y : Copy last command or output</Text>
            <Text color={tokens.fg}>Ctrl+J : Insert newline in composer</Text>
            <Text color={tokens.fg}>Ctrl+C : Interrupt running turn / clear input</Text>
          </>
        );
      case "skills":
        return <Text color={tokens.muted}>10 built-in Linux skills + ~/.config/abash/skills/*/SKILL.md</Text>;
      case "advanced":
        return (
          <>
            <Text color={tokens.fg}>Max Steps/Turn: <Text color={tokens.secondary}>{config.limits.maxSteps}</Text></Text>
            <Text color={tokens.fg}>Retries/Step: <Text color={tokens.secondary}>{config.limits.maxRetriesPerStep}</Text></Text>
            <Text color={tokens.warning}>Press R to restore default settings ({DEFAULT_CONFIG.theme}, {DEFAULT_CONFIG.limits.maxSteps} steps).</Text>
          </>
        );
    }
  };

  return (
    <Box borderStyle="round" borderColor={tokens.primary} paddingX={2} flexDirection="column" marginBottom={1}>
      <Text bold color={tokens.primary}>
        Settings <Text color={tokens.muted}>(Up/Down category • Space/Enter edit • R defaults • Esc close)</Text>
      </Text>
      <Box flexDirection={wide ? "row" : "column"} marginTop={1}>
        <Box flexDirection="column" width={wide ? 26 : undefined} marginRight={wide ? 2 : 0}>
          {SETTINGS_CATEGORIES.map((c, i) => (
            <Text key={c.id} color={i === idx ? tokens.primary : tokens.muted} bold={i === idx}>
              {i === idx ? "❯ " : "  "}
              {c.label}
            </Text>
          ))}
        </Box>
        <Box flexDirection="column" borderStyle="single" borderColor={tokens.border} paddingX={1} flexGrow={1}>
          <Text bold color={tokens.secondary}>
            {activeCat.label}
          </Text>
          <Text color={tokens.muted}>{activeCat.desc}</Text>
          <Box flexDirection="column" marginTop={1}>
            {renderDetail()}
          </Box>
        </Box>
      </Box>
    </Box>
  );
};
