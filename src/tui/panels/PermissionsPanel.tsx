import React from "react";
import { Box, Text } from "ink";
import { CapabilityCategory, PermissionMode, PermissionPolicy } from "../../security/policy.js";
import { DesignTokens } from "../tokens.js";

const LABELS: Record<CapabilityCategory, string> = {
  readOnly: "Filesystem read",
  fileCreate: "File creation",
  fileModify: "Filesystem write",
  fileDelete: "File deletion",
  network: "Network access",
  packageInstall: "Package installation",
  processManage: "Process management",
  systemConfig: "System settings",
  serviceManage: "Service management",
  privileged: "Privileged execution",
  sensitiveFiles: "Sensitive files",
};

export interface PermissionsPanelProps {
  policy: PermissionPolicy;
  cursor: number;
  tokens: DesignTokens;
}

export const PermissionsPanel: React.FC<PermissionsPanelProps> = ({ policy, cursor, tokens }) => {
  const entries = Object.entries(policy.categories) as Array<[CapabilityCategory, PermissionMode]>;
  const activeIdx = cursor % entries.length;

  return (
    <Box borderStyle="round" borderColor={tokens.warning} paddingX={2} flexDirection="column" marginBottom={1}>
      <Text bold color={tokens.warning}>
        Permissions Dashboard <Text color={tokens.muted}>(Up/Down • Space/Enter cycle • Esc close)</Text>
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {entries.map(([cat, mode], idx) => {
          const selected = idx === activeIdx;
          const modeColor =
            mode === "always"
              ? tokens.success
              : mode === "deny"
                ? tokens.error
                : mode === "session"
                  ? tokens.secondary
                  : tokens.warning;
          return (
            <Text key={cat}>
              <Text color={selected ? tokens.primary : tokens.muted}>{selected ? "❯ " : "  "}</Text>
              <Text color={selected ? tokens.fg : tokens.muted} bold={selected}>
                {(LABELS[cat] || cat).padEnd(22)}
              </Text>
              <Text color={modeColor} bold>
                {mode.toUpperCase()}
              </Text>
            </Text>
          );
        })}
      </Box>
      <Box marginTop={1} flexDirection="column">
        <Text color={tokens.muted}>
          Sensitive paths ({policy.sensitivePathPatterns.length}): {policy.sensitivePathPatterns.slice(0, 4).join(", ")}
        </Text>
        <Text color={tokens.muted}>
          Directory rules: {policy.directoryRules.length === 0 ? "none configured" : `${policy.directoryRules.length} rules`}
        </Text>
      </Box>
    </Box>
  );
};
