import React, { useEffect, useRef, useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import { AgentRuntime, ApprovalChoice } from "../agent/runtime.js";
import { saveConfig } from "../config/index.js";
import { AbashConfig } from "../config/types.js";
import { MemoryStore } from "../memory/store.js";
import { UsageTracker } from "../provider/usage.js";
import {
  CapabilityCategory,
  PermissionMode,
  PolicyEvaluation,
} from "../security/policy.js";
import { loadAllSkills } from "../skills/loader.js";
import { getTheme } from "./theme.js";

interface FeedItem {
  id: string;
  kind: "user" | "assistant" | "command" | "status" | "error";
  text: string;
  detail?: string;
  exitCode?: number | null;
  durationMs?: number;
}

interface PendingApproval {
  command: string;
  reason?: string;
  policy: PolicyEvaluation;
  resolve: (choice: ApprovalChoice) => void;
}

type ActivePanel =
  | null
  | "permissions"
  | "memory"
  | "sessions"
  | "settings"
  | "skills"
  | "model";

export interface AppProps {
  agent: AgentRuntime;
  config: AbashConfig;
  tracker: UsageTracker;
  memory: MemoryStore;
  sessionId: string;
  osLabel: string;
}

const SPINNER_FRAMES = ["|", "/", "-", "\\"];
const PERM_MODES: PermissionMode[] = ["always", "ask", "session", "deny"];

export const App: React.FC<AppProps> = ({
  agent,
  config: initialConfig,
  tracker,
  memory,
  sessionId,
  osLabel,
}) => {
  const { exit } = useApp();
  const [config, setConfig] = useState<AbashConfig>(initialConfig);
  const theme = getTheme(config.theme);

  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const [busy, setBusy] = useState(false);
  const [spinnerIdx, setSpinnerIdx] = useState(0);
  const [expandOutputs, setExpandOutputs] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [panelCursor, setPanelCursor] = useState(0);
  const [contextTokens, setContextTokens] = useState(agent.getContextTokens());
  const [usage, setUsage] = useState(tracker.getUsage());

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => {
      setSpinnerIdx((i) => (i + 1) % SPINNER_FRAMES.length);
    }, 120);
    return () => clearInterval(timer);
  }, [busy]);

  const appendFeed = (item: Omit<FeedItem, "id">) => {
    setFeed((prev) => [...prev.slice(-60), { ...item, id: `${Date.now()}_${Math.random()}` }]);
  };

  const handleSubmitPrompt = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);

    if (trimmed === "/exit" || trimmed === "/quit") {
      exit();
      return;
    }
    if (trimmed === "/help") {
      appendFeed({
        kind: "status",
        text: "Commands: /permissions, /memory, /sessions, /settings, /model, /skills, /compact, /clear, /usage, /theme, /exit | Keys: Ctrl+O toggle output, Ctrl+C cancel",
      });
      return;
    }
    if (trimmed === "/clear") {
      agent.reset();
      setFeed([]);
      setContextTokens(agent.getContextTokens());
      appendFeed({ kind: "status", text: "Conversation cleared." });
      return;
    }
    if (trimmed === "/compact") {
      const count = agent.compactNow();
      setContextTokens(agent.getContextTokens());
      appendFeed({ kind: "status", text: `Compacted ${count} older messages.` });
      return;
    }
    if (trimmed === "/usage") {
      const u = tracker.getUsage();
      setUsage(u);
      appendFeed({
        kind: "status",
        text: `UTC ${u.utcDate}: req=${u.requests}, tokens=${u.promptTokens}+${u.completionTokens}, est_neurons=${u.estimatedNeurons}/${config.limits.dailyNeuronLimit}`,
      });
      return;
    }
    if (trimmed === "/theme") {
      const nextTheme = config.theme === "dark" ? "light" : "dark";
      const next = { ...config, theme: nextTheme } as AbashConfig;
      setConfig(next);
      saveConfig(next);
      appendFeed({ kind: "status", text: `Switched theme to ${nextTheme}.` });
      return;
    }
    if (trimmed === "/permissions") {
      setPanelCursor(0);
      setActivePanel("permissions");
      return;
    }
    if (trimmed === "/memory") {
      setPanelCursor(0);
      setActivePanel("memory");
      return;
    }
    if (trimmed === "/sessions") {
      setPanelCursor(0);
      setActivePanel("sessions");
      return;
    }
    if (trimmed === "/settings") {
      setPanelCursor(0);
      setActivePanel("settings");
      return;
    }
    if (trimmed === "/skills") {
      setPanelCursor(0);
      setActivePanel("skills");
      return;
    }
    if (trimmed === "/model") {
      setPanelCursor(0);
      setActivePanel("model");
      return;
    }

    appendFeed({ kind: "user", text: trimmed });
    setBusy(true);
    setStreamingText("");

    const ac = new AbortController();
    abortRef.current = ac;

    let accText = "";
    try {
      const res = await agent.runTurn(
        trimmed,
        {
          onToken: (chunk) => {
            accText += chunk;
            setStreamingText(accText);
          },
          onCommandPlanned: (call, policy) =>
            new Promise<ApprovalChoice>((resolve) => {
              setPendingApproval({
                command: call.command,
                reason: call.reason,
                policy,
                resolve,
              });
            }),
          onCommandResult: (call, result) => {
            const combined = [result.truncatedStdout.trim(), result.truncatedStderr.trim()]
              .filter(Boolean)
              .join("\n");
            appendFeed({
              kind: "command",
              text: call.command,
              detail: combined || "(no output)",
              exitCode: result.exitCode,
              durationMs: result.durationMs,
            });
          },
          onStatus: (msg) => appendFeed({ kind: "status", text: msg }),
          onCompaction: (n) => appendFeed({ kind: "status", text: `Auto-compacted ${n} messages.` }),
        },
        ac.signal
      );

      setStreamingText("");
      if (res.finalResponse) {
        appendFeed({ kind: "assistant", text: res.finalResponse });
      }
      setContextTokens(res.contextTokens);
      setUsage(tracker.getUsage());
    } catch (err) {
      setStreamingText("");
      appendFeed({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      if (busy && abortRef.current) {
        abortRef.current.abort();
        return;
      }
      exit();
      return;
    }

    if (key.ctrl && input === "o") {
      setExpandOutputs((v) => !v);
      return;
    }

    if (pendingApproval) {
      const ch = input.toLowerCase();
      if (ch === "y") {
        const res = pendingApproval.resolve;
        setPendingApproval(null);
        res("once");
      } else if (ch === "s") {
        const res = pendingApproval.resolve;
        setPendingApproval(null);
        res("session");
      } else if (ch === "a") {
        const res = pendingApproval.resolve;
        setPendingApproval(null);
        res("always");
      } else if (ch === "n" || key.escape) {
        const res = pendingApproval.resolve;
        setPendingApproval(null);
        res("deny");
      }
      return;
    }

    if (activePanel) {
      if (key.escape || input === "q") {
        setActivePanel(null);
        return;
      }
      if (key.upArrow) {
        setPanelCursor((c) => Math.max(0, c - 1));
        return;
      }
      if (key.downArrow) {
        setPanelCursor((c) => c + 1);
        return;
      }

      if (activePanel === "permissions" && (key.return || input === " ")) {
        const policy = agent.permissions.getPolicy();
        const cats = Object.keys(policy.categories) as CapabilityCategory[];
        const cat = cats[panelCursor % cats.length];
        const curIdx = PERM_MODES.indexOf(policy.categories[cat]);
        policy.categories[cat] = PERM_MODES[(curIdx + 1) % PERM_MODES.length];
        agent.permissions.updatePolicy({ ...policy });
        setFeed((f) => [...f]);
        return;
      }

      if (activePanel === "model" && key.return) {
        const nextTier: "fast" | "reasoning" = panelCursor % 2 === 0 ? "fast" : "reasoning";
        const next = { ...config, models: { ...config.models, activeTier: nextTier } };
        setConfig(next);
        saveConfig(next);
        setActivePanel(null);
        appendFeed({ kind: "status", text: `Model tier set to ${nextTier} (${next.models[nextTier]}).` });
        return;
      }

      if (activePanel === "settings" && key.return) {
        const nextTheme = config.theme === "dark" ? "light" : "dark";
        const next = { ...config, theme: nextTheme } as AbashConfig;
        setConfig(next);
        saveConfig(next);
        return;
      }

      if (activePanel === "memory" && (input === "d" || key.delete)) {
        const mems = memory.listMemories(undefined, 15);
        const target = mems[panelCursor];
        if (target) {
          memory.deleteMemory(target.id);
          setPanelCursor((c) => Math.max(0, c - 1));
        }
        return;
      }
      return;
    }

    if (busy) return;

    if (key.return) {
      const val = inputValue;
      setInputValue("");
      void handleSubmitPrompt(val);
      return;
    }
    if (key.backspace || key.delete) {
      setInputValue((v) => v.slice(0, -1));
      return;
    }
    if (key.upArrow && cmdHistory.length > 0) {
      const nextIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setInputValue(cmdHistory[nextIdx]);
      return;
    }
    if (key.downArrow) {
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInputValue("");
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInputValue(cmdHistory[nextIdx]);
      }
      return;
    }
    if (input && !key.ctrl && !key.meta) {
      setInputValue((v) => v + input);
    }
  });

  const activeModel = config.models[config.models.activeTier];
  const pctQuota = Math.min(100, Math.round((usage.estimatedNeurons / config.limits.dailyNeuronLimit) * 100));

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box borderStyle="round" borderColor={theme.border} paddingX={1} flexDirection="column">
        <Box justifyContent="space-between">
          <Text bold color={theme.primary}>
            ABash <Text color={theme.muted}>v0.2.0 | {osLabel}</Text>
          </Text>
          <Text color={theme.muted}>
            Session: <Text color={theme.accent}>{sessionId}</Text>
          </Text>
        </Box>
        <Box justifyContent="space-between">
          <Text color={theme.muted}>
            Model: <Text color={theme.text}>{activeModel}</Text> ({config.models.activeTier})
          </Text>
          <Text color={pctQuota > 85 ? theme.error : theme.success}>
            Quota: ~{usage.estimatedNeurons}/{config.limits.dailyNeuronLimit} Neurons ({pctQuota}%) | Ctx: ~{contextTokens} tok
          </Text>
        </Box>
      </Box>

      <Box flexDirection="column" marginTop={1}>
        {feed.length === 0 && !busy && (
          <Text color={theme.muted}>
            Ask anything about your Linux system. Type /help for panels & commands.
          </Text>
        )}

        {feed.map((item) => {
          if (item.kind === "user") {
            return (
              <Box key={item.id} marginBottom={1}>
                <Text bold color={theme.primary}>you&gt; </Text>
                <Text color={theme.text}>{item.text}</Text>
              </Box>
            );
          }
          if (item.kind === "assistant") {
            return (
              <Box key={item.id} marginBottom={1} flexDirection="column">
                <Text bold color={theme.accent}>abash&gt;</Text>
                <Text color={theme.text}>{item.text}</Text>
              </Box>
            );
          }
          if (item.kind === "command") {
            const ok = item.exitCode === 0;
            const preview = item.detail
              ? expandOutputs
                ? item.detail
                : item.detail.split("\n").slice(0, 4).join("\n")
              : "";
            return (
              <Box
                key={item.id}
                flexDirection="column"
                borderStyle="single"
                borderColor={ok ? theme.success : theme.error}
                paddingX={1}
                marginBottom={1}
              >
                <Text color={theme.command}>
                  $ {item.text}{" "}
                  <Text color={ok ? theme.success : theme.error}>
                    [exit={item.exitCode ?? "?"} | {item.durationMs}ms]
                  </Text>
                </Text>
                {preview ? <Text color={theme.muted}>{preview}</Text> : null}
              </Box>
            );
          }
          if (item.kind === "error") {
            return (
              <Box key={item.id} marginBottom={1}>
                <Text color={theme.error}>[error] {item.text}</Text>
              </Box>
            );
          }
          return (
            <Box key={item.id} marginBottom={1}>
              <Text color={theme.warning}>[info] {item.text}</Text>
            </Box>
          );
        })}

        {streamingText ? (
          <Box marginBottom={1} flexDirection="column">
            <Text bold color={theme.accent}>abash&gt;</Text>
            <Text color={theme.text}>{streamingText}</Text>
          </Box>
        ) : null}

        {busy && !pendingApproval && (
          <Text color={theme.primary}>
            {SPINNER_FRAMES[spinnerIdx]} Working... (Ctrl+C to cancel)
          </Text>
        )}
      </Box>

      {pendingApproval && (
        <Box borderStyle="double" borderColor={theme.warning} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.warning}>
            Approval Required ({pendingApproval.policy.categories.join(", ")})
          </Text>
          <Text color={theme.command}>$ {pendingApproval.command}</Text>
          {pendingApproval.reason ? <Text color={theme.muted}>Reason: {pendingApproval.reason}</Text> : null}
          {pendingApproval.policy.reasons.length > 0 ? (
            <Text color={theme.error}>Flags: {pendingApproval.policy.reasons.join("; ")}</Text>
          ) : null}
          <Text color={theme.text}>
            Press [y] once | [s] allow this session | [a] always allow | [n] deny
          </Text>
        </Box>
      )}

      {activePanel === "permissions" && (
        <Box borderStyle="round" borderColor={theme.warning} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.warning}>Permissions (Up/Down, Enter/Space to cycle, Esc to close)</Text>
          {(Object.entries(agent.permissions.getPolicy().categories) as Array<[CapabilityCategory, PermissionMode]>).map(
            ([cat, mode], idx) => (
              <Text key={cat} color={idx === panelCursor % 11 ? theme.primary : theme.text}>
                {idx === panelCursor % 11 ? "> " : "  "}
                {cat.padEnd(16)} : {mode}
              </Text>
            )
          )}
        </Box>
      )}

      {activePanel === "model" && (
        <Box borderStyle="round" borderColor={theme.primary} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.primary}>Select Model Tier (Up/Down, Enter to select, Esc to close)</Text>
          <Text color={panelCursor % 2 === 0 ? theme.primary : theme.text}>
            {panelCursor % 2 === 0 ? "> " : "  "}fast: {config.models.fast}
          </Text>
          <Text color={panelCursor % 2 === 1 ? theme.primary : theme.text}>
            {panelCursor % 2 === 1 ? "> " : "  "}reasoning: {config.models.reasoning}
          </Text>
        </Box>
      )}

      {activePanel === "memory" && (
        <Box borderStyle="round" borderColor={theme.accent} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.accent}>Local Memory Browser (Up/Down, d to delete, Esc to close)</Text>
          {memory.listMemories(undefined, 10).map((m, idx) => (
            <Text key={m.id} color={idx === panelCursor ? theme.primary : theme.text}>
              {idx === panelCursor ? "> " : "  "}[{m.layer}] {m.content.slice(0, 75)}
            </Text>
          ))}
        </Box>
      )}

      {activePanel === "sessions" && (
        <Box borderStyle="round" borderColor={theme.primary} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.primary}>Recent Sessions (Esc to close)</Text>
          {memory.listSessions(8).map((s) => (
            <Text key={s.id} color={theme.text}>
              {s.id} | {s.status} | {s.title.slice(0, 45)} | {s.updatedAt.slice(0, 16)}
            </Text>
          ))}
        </Box>
      )}

      {activePanel === "skills" && (
        <Box borderStyle="round" borderColor={theme.success} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.success}>Loaded Skills (Esc to close)</Text>
          {loadAllSkills().map((sk) => (
            <Text key={sk.name} color={theme.text}>
              - {sk.name} ({sk.source}): {sk.description}
            </Text>
          ))}
        </Box>
      )}

      {activePanel === "settings" && (
        <Box borderStyle="round" borderColor={theme.primary} paddingX={1} flexDirection="column" marginY={1}>
          <Text bold color={theme.primary}>Settings (Enter to toggle theme, Esc to close)</Text>
          <Text color={theme.text}>&gt; Theme: {config.theme}</Text>
          <Text color={theme.muted}>  Max steps: {config.limits.maxSteps}</Text>
          <Text color={theme.muted}>  Daily Neuron limit: {config.limits.dailyNeuronLimit}</Text>
        </Box>
      )}

      {!pendingApproval && !activePanel && (
        <Box borderStyle="round" borderColor={theme.border} paddingX={1}>
          <Text bold color={theme.primary}>abash&gt; </Text>
          <Text color={theme.text}>{inputValue}</Text>
          <Text color={theme.muted}>_</Text>
        </Box>
      )}
    </Box>
  );
};
