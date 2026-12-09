import React, { useEffect, useRef, useState } from "react";
import { Box, Static, Text, useApp, useInput, useStdout } from "ink";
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
import { highlightBashTokens, parseMarkdownLines, StyledSpan } from "./highlight.js";
import { getTheme, TuiTheme } from "./theme.js";

interface FeedItem {
  id: string;
  kind: "banner" | "user" | "assistant" | "command" | "status" | "error";
  text: string;
  detail?: string;
  exitCode?: number | null;
  durationMs?: number;
  expanded?: boolean;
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

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const PERM_MODES: PermissionMode[] = ["always", "ask", "session", "deny"];
const APPROVAL_OPTIONS: Array<{ key: string; num: string; label: string; choice: ApprovalChoice; color: string }> = [
  { key: "y", num: "1", label: "Yes, allow once", choice: "once", color: "greenBright" },
  { key: "s", num: "2", label: "Yes, allow for this session", choice: "session", color: "cyanBright" },
  { key: "a", num: "3", label: "Always allow this capability", choice: "always", color: "yellowBright" },
  { key: "n", num: "4", label: "No, deny", choice: "deny", color: "redBright" },
];

const SLASH_COMMANDS = [
  { cmd: "/permissions", desc: "Manage capability access rules" },
  { cmd: "/model", desc: "Switch fast or reasoning model" },
  { cmd: "/memory", desc: "Browse or delete local memories" },
  { cmd: "/sessions", desc: "View recent saved sessions" },
  { cmd: "/skills", desc: "Inspect loaded Linux skills" },
  { cmd: "/settings", desc: "Toggle theme and inspect limits" },
  { cmd: "/compact", desc: "Compact older context messages" },
  { cmd: "/usage", desc: "Show Cloudflare Neuron usage" },
  { cmd: "/theme", desc: "Switch dark / light theme" },
  { cmd: "/clear", desc: "Reset current conversation" },
  { cmd: "/help", desc: "Show keyboard & command help" },
  { cmd: "/exit", desc: "Exit ABash" },
];

function renderSpans(spans: StyledSpan[], fallbackColor?: string): React.ReactNode {
  return spans.map((s, i) => (
    <Text
      key={i}
      color={s.color ?? fallbackColor}
      bold={s.bold}
      dimColor={s.dim}
      italic={s.italic}
    >
      {s.text}
    </Text>
  ));
}

function renderQuotaBar(used: number, limit: number): string {
  const width = 8;
  const ratio = Math.max(0, Math.min(1, used / Math.max(1, limit)));
  const filled = Math.round(ratio * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

const StaticFeedItem: React.FC<{
  item: FeedItem;
  theme: TuiTheme;
  osLabel: string;
  sessionId: string;
  activeModel: string;
  activeTier: string;
  cwd: string;
  cols: number;
}> = ({ item, theme, osLabel, sessionId, activeModel, activeTier, cwd, cols }) => {
  if (item.kind === "banner") {
    const boxWidth = Math.min(82, Math.max(52, cols - 2));
    return (
      <Box flexDirection="column" marginBottom={1} width={boxWidth}>
        <Box borderStyle="round" borderColor={theme.accent} paddingX={2} flexDirection="column">
          <Text>
            <Text bold color={theme.accent}>✻ Welcome to ABash</Text>
            <Text color={theme.muted}> v0.2.0</Text>
          </Text>
          <Text color={theme.muted}>
              {osLabel} • {cwd}
          </Text>
          <Text color={theme.muted}>
              Model: <Text color={theme.text}>{activeModel}</Text> ({activeTier}) • Session{" "}
            <Text color={theme.primary}>{sessionId}</Text>
          </Text>
          <Text color={theme.muted}>
              / for commands • Ctrl+O expand outputs • Ctrl+C cancel
          </Text>
        </Box>
      </Box>
    );
  }

  if (item.kind === "user") {
    return (
      <Box marginBottom={1} backgroundColor={theme.userBg} paddingX={1}>
        <Text color={theme.primary} bold>
          ❯{" "}
        </Text>
        <Text color={theme.userText} bold>
          {item.text}
        </Text>
      </Box>
    );
  }

  if (item.kind === "assistant") {
    const mdLines = parseMarkdownLines(item.text);
    return (
      <Box flexDirection="column" marginBottom={1}>
        {mdLines.map((line, idx) => (
          <Box key={idx}>
            <Text color={theme.accent} bold>
              {idx === 0 ? "⏺ " : "  "}
            </Text>
            <Text>{renderSpans(line.spans, theme.text)}</Text>
          </Box>
        ))}
      </Box>
    );
  }

  if (item.kind === "command") {
    const ok = item.exitCode === 0;
    const cmdSpans = highlightBashTokens(item.text);
    const lines = (item.detail || "").split("\n").filter((l, i, arr) => i < arr.length - 1 || l !== "");
    const maxPreview = item.expanded ? 30 : 4;
    const shown = lines.slice(0, maxPreview);
    const hiddenCount = Math.max(0, lines.length - maxPreview);

    return (
      <Box flexDirection="column" marginBottom={1}>
        <Text>
          <Text color={ok ? theme.success : theme.error} bold>
            ⏺{" "}
          </Text>
          <Text bold color={theme.text}>
            Bash
          </Text>
          <Text color={theme.muted}>(</Text>
          {renderSpans(cmdSpans)}
          <Text color={theme.muted}>)</Text>
          <Text color={ok ? theme.muted : theme.error}>
            {" "}
            [{item.durationMs ?? 0}ms{ok ? "" : `, exit ${item.exitCode ?? "?"}`}]
          </Text>
        </Text>
        {shown.map((l, idx) => (
          <Text key={idx} color={ok ? theme.muted : theme.error}>
            {idx === 0 ? "  ⎿  " : "     "}
            {l}
          </Text>
        ))}
        {hiddenCount > 0 && (
          <Text color={theme.muted} dimColor>
            {"     "}… +{hiddenCount} lines (Ctrl+O to expand future outputs)
          </Text>
        )}
      </Box>
    );
  }

  if (item.kind === "error") {
    return (
      <Box marginBottom={1}>
        <Text color={theme.error} bold>
          ⏺ Error:{" "}
        </Text>
        <Text color={theme.error}>{item.text}</Text>
      </Box>
    );
  }

  return (
    <Box marginBottom={1}>
      <Text color={theme.warning}>  ⎿  {item.text}</Text>
    </Box>
  );
};

export const App: React.FC<AppProps> = ({
  agent,
  config: initialConfig,
  tracker,
  memory,
  sessionId,
  osLabel,
}) => {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const cols = (stdout as NodeJS.WriteStream | undefined)?.columns ?? 100;
  const divider = "─".repeat(Math.max(40, cols - 2));

  const [config, setConfig] = useState<AbashConfig>(initialConfig);
  const theme = getTheme(config.theme);

  const [feed, setFeed] = useState<FeedItem[]>([
    { id: "banner_0", kind: "banner", text: "" },
  ]);
  const [streamingText, setStreamingText] = useState("");
  const [runningCommand, setRunningCommand] = useState<string | null>(null);

  const [inputValue, setInputValue] = useState("");
  const [cursorPos, setCursorPos] = useState(0);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const [busy, setBusy] = useState(false);
  const [busyStartMs, setBusyStartMs] = useState(0);
  const [elapsedSec, setElapsedSec] = useState("0.0");
  const [spinnerIdx, setSpinnerIdx] = useState(0);
  const [expandOutputs, setExpandOutputs] = useState(false);

  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [approvalCursor, setApprovalCursor] = useState(0);

  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [panelCursor, setPanelCursor] = useState(0);
  const [slashCursor, setSlashCursor] = useState(0);

  const [contextTokens, setContextTokens] = useState(agent.getContextTokens());
  const [usage, setUsage] = useState(tracker.getUsage());

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => {
      setSpinnerIdx((i) => (i + 1) % SPINNER_FRAMES.length);
      setElapsedSec(((Date.now() - busyStartMs) / 1000).toFixed(1));
    }, 85);
    return () => clearInterval(timer);
  }, [busy, busyStartMs]);

  const appendFeed = (item: Omit<FeedItem, "id">) => {
    setFeed((prev) => [...prev, { ...item, id: `${Date.now()}_${Math.random()}` }]);
  };

  const matchingSlash = inputValue.startsWith("/")
    ? SLASH_COMMANDS.filter((s) => s.cmd.startsWith(inputValue.trim().toLowerCase()))
    : [];

  const handleSubmitPrompt = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setSlashCursor(0);

    if (trimmed === "/exit" || trimmed === "/quit") {
      exit();
      return;
    }
    if (trimmed === "/help") {
      appendFeed({
        kind: "status",
        text: "Slash: /permissions /model /memory /sessions /skills /settings /compact /usage /theme /clear /exit | Keys: Ctrl+O expand, Ctrl+U clear line, Ctrl+C cancel",
      });
      return;
    }
    if (trimmed === "/clear") {
      agent.reset();
      setFeed([{ id: `banner_${Date.now()}`, kind: "banner", text: "" }]);
      setContextTokens(agent.getContextTokens());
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
      appendFeed({ kind: "status", text: `Theme switched to ${nextTheme}.` });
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
      setPanelCursor(config.models.activeTier === "fast" ? 0 : 1);
      setActivePanel("model");
      return;
    }

    appendFeed({ kind: "user", text: trimmed });
    setBusy(true);
    setBusyStartMs(Date.now());
    setElapsedSec("0.0");
    setStreamingText("");
    setRunningCommand(null);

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
          onCommandPlanned: (call, policy) => {
            setApprovalCursor(0);
            setRunningCommand(call.command);
            return new Promise<ApprovalChoice>((resolve) => {
              setPendingApproval({
                command: call.command,
                reason: call.reason,
                policy,
                resolve,
              });
            });
          },
          onCommandResult: (call, result) => {
            setRunningCommand(null);
            const combined = [result.truncatedStdout.trim(), result.truncatedStderr.trim()]
              .filter(Boolean)
              .join("\n");
            appendFeed({
              kind: "command",
              text: call.command,
              detail: combined || "(no output)",
              exitCode: result.exitCode,
              durationMs: result.durationMs,
              expanded: expandOutputs,
            });
          },
          onStatus: (msg) => appendFeed({ kind: "status", text: msg }),
          onCompaction: (n) => appendFeed({ kind: "status", text: `Auto-compacted ${n} messages.` }),
        },
        ac.signal
      );

      setStreamingText("");
      setRunningCommand(null);
      if (res.finalResponse) {
        appendFeed({ kind: "assistant", text: res.finalResponse });
      }
      setContextTokens(res.contextTokens);
      setUsage(tracker.getUsage());
    } catch (err) {
      setStreamingText("");
      setRunningCommand(null);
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
      if (key.upArrow) {
        setApprovalCursor((c) => (c - 1 + APPROVAL_OPTIONS.length) % APPROVAL_OPTIONS.length);
        return;
      }
      if (key.downArrow) {
        setApprovalCursor((c) => (c + 1) % APPROVAL_OPTIONS.length);
        return;
      }
      if (key.return) {
        const chosen = APPROVAL_OPTIONS[approvalCursor].choice;
        const res = pendingApproval.resolve;
        setPendingApproval(null);
        if (chosen === "deny") setRunningCommand(null);
        res(chosen);
        return;
      }
      const ch = input.toLowerCase();
      const matched = APPROVAL_OPTIONS.find((o) => o.key === ch || o.num === ch);
      if (matched || key.escape) {
        const res = pendingApproval.resolve;
        setPendingApproval(null);
        const choice = matched ? matched.choice : "deny";
        if (choice === "deny") setRunningCommand(null);
        res(choice);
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

    if (matchingSlash.length > 0 && inputValue.startsWith("/")) {
      if (key.tab) {
        const chosen = matchingSlash[slashCursor % matchingSlash.length];
        setInputValue(chosen.cmd);
        setCursorPos(chosen.cmd.length);
        return;
      }
      if (key.upArrow) {
        setSlashCursor((c) => (c - 1 + matchingSlash.length) % matchingSlash.length);
        return;
      }
      if (key.downArrow) {
        setSlashCursor((c) => (c + 1) % matchingSlash.length);
        return;
      }
    }

    if (key.return) {
      if (
        matchingSlash.length > 0 &&
        inputValue.startsWith("/") &&
        !SLASH_COMMANDS.some((s) => s.cmd === inputValue.trim())
      ) {
        const chosen = matchingSlash[slashCursor % matchingSlash.length];
        setInputValue("");
        setCursorPos(0);
        void handleSubmitPrompt(chosen.cmd);
        return;
      }
      const val = inputValue;
      setInputValue("");
      setCursorPos(0);
      void handleSubmitPrompt(val);
      return;
    }

    if (key.leftArrow) {
      setCursorPos((p) => Math.max(0, p - 1));
      return;
    }
    if (key.rightArrow) {
      setCursorPos((p) => Math.min(inputValue.length, p + 1));
      return;
    }
    if (key.ctrl && input === "a") {
      setCursorPos(0);
      return;
    }
    if (key.ctrl && input === "e") {
      setCursorPos(inputValue.length);
      return;
    }
    if (key.ctrl && input === "u") {
      setInputValue("");
      setCursorPos(0);
      return;
    }
    if (key.ctrl && input === "w") {
      const left = inputValue.slice(0, cursorPos).replace(/\S+\s*$/, "");
      const right = inputValue.slice(cursorPos);
      setInputValue(left + right);
      setCursorPos(left.length);
      return;
    }
    if (key.backspace || key.delete) {
      if (cursorPos > 0) {
        const next = inputValue.slice(0, cursorPos - 1) + inputValue.slice(cursorPos);
        setInputValue(next);
        setCursorPos(cursorPos - 1);
      }
      setSlashCursor(0);
      return;
    }
    if (key.upArrow && cmdHistory.length > 0) {
      const nextIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setInputValue(cmdHistory[nextIdx]);
      setCursorPos(cmdHistory[nextIdx].length);
      return;
    }
    if (key.downArrow) {
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInputValue("");
        setCursorPos(0);
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInputValue(cmdHistory[nextIdx]);
        setCursorPos(cmdHistory[nextIdx].length);
      }
      return;
    }
    if (input && !key.ctrl && !key.meta) {
      const next = inputValue.slice(0, cursorPos) + input + inputValue.slice(cursorPos);
      setInputValue(next);
      setCursorPos(cursorPos + input.length);
      setSlashCursor(0);
    }
  });

  const activeModel = config.models[config.models.activeTier];
  const pctQuota = Math.min(
    100,
    Math.round((usage.estimatedNeurons / config.limits.dailyNeuronLimit) * 100)
  );
  const quotaBar = renderQuotaBar(usage.estimatedNeurons, config.limits.dailyNeuronLimit);

  const beforeCursor = inputValue.slice(0, cursorPos);
  const cursorChar = inputValue[cursorPos] ?? " ";
  const afterCursor = inputValue.slice(cursorPos + 1);

  return (
    <Box flexDirection="column" paddingX={1}>
      <Static items={feed}>
        {(item) => (
          <StaticFeedItem
            key={item.id}
            item={item}
            theme={theme}
            osLabel={osLabel}
            sessionId={sessionId}
            activeModel={activeModel}
            activeTier={config.models.activeTier}
            cwd={process.cwd()}
            cols={cols}
          />
        )}
      </Static>

      {streamingText ? (
        <Box flexDirection="column" marginBottom={1}>
          {parseMarkdownLines(streamingText).map((line, idx) => (
            <Box key={idx}>
              <Text color={theme.accent} bold>
                {idx === 0 ? "⏺ " : "  "}
              </Text>
              <Text>{renderSpans(line.spans, theme.text)}</Text>
            </Box>
          ))}
        </Box>
      ) : null}

      {busy && !pendingApproval && (
        <Box marginBottom={1}>
          <Text color={theme.accent} bold>
            {SPINNER_FRAMES[spinnerIdx]}{" "}
          </Text>
          <Text color={theme.text}>
            {runningCommand ? `Bash(${runningCommand.slice(0, 56)})` : "Thinking…"}
          </Text>
          <Text color={theme.muted}> ({elapsedSec}s • Ctrl+C to interrupt)</Text>
        </Box>
      )}

      {pendingApproval && (
        <Box
          borderStyle="round"
          borderColor={pendingApproval.policy.destructive || pendingApproval.policy.bypassRisk ? theme.error : theme.warning}
          paddingX={2}
          flexDirection="column"
          marginBottom={1}
        >
          <Text bold color={theme.warning}>
            Bash command requires approval <Text color={theme.muted}>[{pendingApproval.policy.categories.join(", ")}]</Text>
          </Text>
          <Box marginTop={1}>
            <Text color={theme.muted}>$ </Text>
            <Text>{renderSpans(highlightBashTokens(pendingApproval.command))}</Text>
          </Box>
          {pendingApproval.reason ? (
            <Text color={theme.muted}>  {pendingApproval.reason}</Text>
          ) : null}
          {pendingApproval.policy.reasons.length > 0 ? (
            <Text color={theme.error}>  Risk: {pendingApproval.policy.reasons.join("; ")}</Text>
          ) : null}
          <Box flexDirection="column" marginTop={1}>
            {APPROVAL_OPTIONS.map((opt, idx) => (
              <Text
                key={opt.key}
                color={idx === approvalCursor ? opt.color : theme.muted}
                bold={idx === approvalCursor}
              >
                {idx === approvalCursor ? "❯ " : "  "}
                {opt.num}. {opt.label}
              </Text>
            ))}
          </Box>
        </Box>
      )}

      {activePanel === "permissions" && (
        <Box borderStyle="round" borderColor={theme.warning} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={theme.warning}>
            Permissions Policy <Text color={theme.muted}>(Up/Down, Space/Enter cycle, Esc close)</Text>
          </Text>
          {(Object.entries(agent.permissions.getPolicy().categories) as Array<[CapabilityCategory, PermissionMode]>).map(
            ([cat, mode], idx) => {
              const modeColor =
                mode === "always"
                  ? theme.success
                  : mode === "deny"
                    ? theme.error
                    : mode === "session"
                      ? theme.primary
                      : theme.warning;
              const selected = idx === panelCursor % 11;
              return (
                <Text key={cat}>
                  <Text color={selected ? theme.primary : theme.muted}>{selected ? "❯ " : "  "}</Text>
                  <Text color={selected ? theme.text : theme.muted} bold={selected}>
                    {cat.padEnd(18)}
                  </Text>
                  <Text color={modeColor} bold>
                    {mode}
                  </Text>
                </Text>
              );
            }
          )}
        </Box>
      )}

      {activePanel === "model" && (
        <Box borderStyle="round" borderColor={theme.primary} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={theme.primary}>
            Select Model Tier <Text color={theme.muted}>(Up/Down, Enter select, Esc close)</Text>
          </Text>
          <Text color={panelCursor % 2 === 0 ? theme.primary : theme.muted} bold={panelCursor % 2 === 0}>
            {panelCursor % 2 === 0 ? "❯ " : "  "}fast       {config.models.fast}
          </Text>
          <Text color={panelCursor % 2 === 1 ? theme.primary : theme.muted} bold={panelCursor % 2 === 1}>
            {panelCursor % 2 === 1 ? "❯ " : "  "}reasoning  {config.models.reasoning}
          </Text>
        </Box>
      )}

      {activePanel === "memory" && (
        <Box borderStyle="round" borderColor={theme.accent} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={theme.accent}>
            Local Memory Browser <Text color={theme.muted}>(Up/Down, d delete, Esc close)</Text>
          </Text>
          {memory.listMemories(undefined, 10).map((m, idx) => (
            <Text key={m.id} color={idx === panelCursor ? theme.primary : theme.muted}>
              {idx === panelCursor ? "❯ " : "  "}[{m.layer}] {m.content.slice(0, 68)}
            </Text>
          ))}
        </Box>
      )}

      {activePanel === "sessions" && (
        <Box borderStyle="round" borderColor={theme.primary} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={theme.primary}>
            Saved Sessions <Text color={theme.muted}>(Esc close)</Text>
          </Text>
          {memory.listSessions(8).map((s) => (
            <Text key={s.id} color={theme.text}>
              • <Text color={theme.accent}>{s.id}</Text> [{s.status}] {s.title.slice(0, 44)}{" "}
              <Text color={theme.muted}>({s.updatedAt.slice(0, 16)})</Text>
            </Text>
          ))}
        </Box>
      )}

      {activePanel === "skills" && (
        <Box borderStyle="round" borderColor={theme.success} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={theme.success}>
            Available Skills <Text color={theme.muted}>(Esc close)</Text>
          </Text>
          {loadAllSkills().map((sk) => (
            <Text key={sk.name}>
              <Text color={theme.primary}>• {sk.name.padEnd(23)}</Text>
              <Text color={theme.muted}>{sk.description}</Text>
            </Text>
          ))}
        </Box>
      )}

      {activePanel === "settings" && (
        <Box borderStyle="round" borderColor={theme.primary} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={theme.primary}>
            Settings <Text color={theme.muted}>(Enter toggle theme, Esc close)</Text>
          </Text>
          <Text color={theme.text}>❯ Theme: {config.theme}</Text>
          <Text color={theme.muted}>  Max steps/turn: {config.limits.maxSteps}</Text>
          <Text color={theme.muted}>  Daily Neuron limit: {config.limits.dailyNeuronLimit}</Text>
        </Box>
      )}

      {!pendingApproval && !activePanel && (
        <Box flexDirection="column">
          <Text color={theme.border}>{divider}</Text>
          <Box paddingX={1}>
            <Text bold color={theme.primary}>
              ❯{" "}
            </Text>
            {inputValue.length === 0 ? (
              <>
                <Text backgroundColor={theme.primary} color={theme.name === "dark" ? "black" : "white"}>
                  {" "}
                </Text>
                <Text color={theme.muted}> Ask ABash to inspect, fix, or automate anything on Linux…</Text>
              </>
            ) : (
              <Text color={theme.text}>
                {beforeCursor}
                <Text backgroundColor={theme.primary} color={theme.name === "dark" ? "black" : "white"}>
                  {cursorChar}
                </Text>
                {afterCursor}
              </Text>
            )}
          </Box>
          <Text color={theme.border}>{divider}</Text>

          {matchingSlash.length > 0 && inputValue.startsWith("/") && (
            <Box flexDirection="column" paddingX={2} marginBottom={1}>
              {matchingSlash.slice(0, 6).map((item, idx) => {
                const selected = idx === slashCursor % matchingSlash.length;
                return (
                  <Text key={item.cmd}>
                    <Text color={selected ? theme.primary : theme.muted} bold={selected}>
                      {selected ? "❯ " : "  "}
                      {item.cmd.padEnd(15)}
                    </Text>
                    <Text color={theme.muted}>{item.desc}</Text>
                  </Text>
                );
              })}
            </Box>
          )}

          <Box justifyContent="space-between" paddingX={1}>
            <Text color={theme.muted}>
              {activeModel} ({config.models.activeTier}) • {expandOutputs ? "expanded" : "compact"}
            </Text>
            <Text color={pctQuota > 85 ? theme.error : theme.success}>
              [{quotaBar}] {pctQuota}% ({usage.estimatedNeurons}/{config.limits.dailyNeuronLimit}) • ~{contextTokens} tok
            </Text>
          </Box>
        </Box>
      )}
    </Box>
  );
};
