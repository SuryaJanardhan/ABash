import React from "react";
import { Box, Text } from "ink";
import { ApprovalChoice } from "../../agent/runtime.js";
import { PolicyEvaluation } from "../../security/policy.js";
import { highlightBashTokens } from "../highlight.js";
import { DesignTokens } from "../tokens.js";

export const APPROVAL_OPTIONS: Array<{
  key: string;
  num: string;
  label: string;
  choice: ApprovalChoice;
}> = [
  { key: "n", num: "1", label: "Deny (Safest)", choice: "deny" },
  { key: "y", num: "2", label: "Allow once", choice: "once" },
  { key: "s", num: "3", label: "Allow for this session", choice: "session" },
  { key: "a", num: "4", label: "Always allow this capability", choice: "always" },
];

export interface ApprovalModalProps {
  command: string;
  reason?: string;
  policy: PolicyEvaluation;
  cursor: number;
  tokens: DesignTokens;
}

export const ApprovalModal: React.FC<ApprovalModalProps> = ({
  command,
  reason,
  policy,
  cursor,
  tokens,
}) => {
  const riskLevel =
    policy.destructive || policy.bypassRisk
      ? "HIGH RISK"
      : policy.privileged
        ? "PRIVILEGED"
        : "REVIEW";
  const borderColor =
    riskLevel === "HIGH RISK" ? tokens.error : tokens.warning;

  return (
    <Box
      borderStyle="round"
      borderColor={borderColor}
      paddingX={2}
      flexDirection="column"
      marginBottom={1}
    >
      <Box justifyContent="space-between">
        <Text bold color={borderColor}>
          Approval Required [{riskLevel}]
        </Text>
        <Text color={tokens.muted}>{policy.categories.join(", ")}</Text>
      </Box>

      <Box marginTop={1}>
        <Text color={tokens.muted}>$ </Text>
        {highlightBashTokens(command).map((s, i) => (
          <Text key={i} color={tokens.noColor ? undefined : s.color} bold={s.bold}>
            {s.text}
          </Text>
        ))}
      </Box>

      {policy.resolvedPaths.length > 0 ? (
        <Text color={tokens.muted}>
          Affected: {policy.resolvedPaths.slice(0, 4).join(", ")}
        </Text>
      ) : null}

      {reason ? <Text color={tokens.muted}>Reason: {reason}</Text> : null}

      {policy.reasons.length > 0 ? (
        <Text color={tokens.error}>Risk: {policy.reasons.join("; ")}</Text>
      ) : null}

      <Box flexDirection="column" marginTop={1}>
        {APPROVAL_OPTIONS.map((opt, idx) => {
          const selected = idx === cursor;
          const color =
            opt.choice === "deny"
              ? tokens.error
              : opt.choice === "once"
                ? tokens.success
                : opt.choice === "session"
                  ? tokens.secondary
                  : tokens.warning;
          return (
            <Text key={opt.key} color={selected ? color : tokens.muted} bold={selected}>
              {selected ? "❯ " : "  "}
              {opt.num}. {opt.label} [{opt.key}]
            </Text>
          );
        })}
      </Box>
    </Box>
  );
};
