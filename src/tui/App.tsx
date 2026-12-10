import fs from "node:fs";
import path from "node:path";
import React, { useRef, useState } from "react";
import { Box, Static, Text, useApp, useInput, useStdout } from "ink";
import { AgentRuntime, ApprovalChoice } from "../agent/runtime.js";
import { formatTraceSummary } from "../agent/trace.js";
import { getDataDir, saveConfig } from "../config/index.js";
import { AbashConfig, DEFAULT_CONFIG } from "../config/types.js";
import { MemoryLayer, MemoryStore } from "../memory/store.js";
import { UsageTracker } from "../provider/usage.js";
import { CapabilityCategory, PermissionMode, PolicyEvaluation } from "../security/policy.js";
import { loadAllSkills } from "../skills/loader.js";
import { completeFilePaths, filterSlashCommands, fuzzyMatch, SLASH_COMMANDS } from "./autocomplete.js";
import { copyToClipboard } from "./clipboard.js";
import { APPROVAL_OPTIONS, ApprovalModal } from "./components/ApprovalModal.js";
import { BashBlock, BashExecStatus } from "./components/BashBlock.js";
import { CommandPalette } from "./components/CommandPalette.js";
import { Composer } from "./components/Composer.js";
import { Dashboard } from "./components/Dashboard.js";
import { Spinner } from "./components/Spinner.js";
import { StatusBar } from "./components/StatusBar.js";
import { extractStructuredViews, StructuredView } from "./components/StructuredView.js";
import { ProgressStep, TaskProgress } from "./components/TaskProgress.js";
import { parseMarkdownLines } from "./highlight.js";
import { MEMORY_LAYERS, MemoryPanel } from "./panels/MemoryPanel.js";
import { KNOWN_MODELS, ModelPanel } from "./panels/ModelPanel.js";
import { PermissionsPanel } from "./panels/PermissionsPanel.js";
import { SessionsPanel } from "./panels/SessionsPanel.js";
import { SETTINGS_CATEGORIES, SettingsPanel, THEME_ORDER } from "./panels/SettingsPanel.js";
import { DesignTokens, resolveTokens } from "./tokens.js";

type UiPhase = "idle" | "thinking" | "awaiting_approval" | "running_bash";

export interface FeedItem {
  id: string;
  kind: "banner" | "user" | "assistant" | "command" | "status" | "error";
  text: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  durationMs?: number;
  status?: BashExecStatus;
  cwd?: string;
}

export function buildFeedFromSession(memory: MemoryStore, sessionId: string): FeedItem[] {
  const items: FeedItem[] = [{ id: "banner_0", kind: "banner", text: "" }];
  const events = memory.getSessionEvents(sessionId, 200);

  if (events.length > 0) {
    for (const ev of events) {
      if (ev.eventType === "user_message" && typeof ev.payload.text === "string") {
        items.push({ id: `ev_${ev.id}`, kind: "user", text: ev.payload.text });
      } else if (ev.eventType === "bash_result" && typeof ev.payload.command === "string") {
        const exitCode = ev.payload.exitCode === null ? null : Number(ev.payload.exitCode ?? 0);
        items.push({
          id: `ev_${ev.id}`,
          kind: "command",
          text: ev.payload.command,
          stdout: String(ev.payload.stdoutPreview ?? ""),
          exitCode,
          durationMs: Number(ev.payload.durationMs ?? 0),
          status: exitCode === 0 ? "completed" : "failed",
          cwd: ev.cwd,
        });
      } else if (ev.eventType === "assistant_message" && typeof ev.payload.text === "string") {
        items.push({ id: `ev_${ev.id}`, kind: "assistant", text: ev.payload.text });
      }
    }
    return items;
  }

  const msgs = memory.getSessionMessages(sessionId, 100);
  for (const m of msgs) {
    if (m.role === "user" || m.role === "assistant") {
      items.push({ id: `msg_${m.id}`, kind: m.role, text: m.content });
    }
  }
  return items;
}

interface PendingApproval {
  command: string;
  reason?: string;
  policy: PolicyEvaluation;
  resolve: (choice: ApprovalChoice) => void;
}

type ActivePanel =
  | null
  | "settings"
  | "permissions"
  | "sessions"
  | "memory"
  | "model"
  | "skills"
  | "inspect"
  | "palette";

export interface AppProps {
  agent: AgentRuntime;
  config: AbashConfig;
  tracker: UsageTracker;
  memory: MemoryStore;
  sessionId: string;
  osLabel: string;
  desktopEnv: string;
  credsMissing?: boolean;
  credsSummary?: string;
  initialFeed?: FeedItem[];
}

const PERM_MODES: PermissionMode[] = ["always", "ask", "session", "deny"];
const RECENT_INTERACTIVE_COUNT = 5;

const FeedEntry: React.FC<{
  item: FeedItem;
  tokens: DesignTokens;
  expanded: boolean;
  dashboardProps: {
    osLabel: string;
    desktopEnv: string;
    model: string;
    tier: string;
    cfStatus: "ready" | "missing_creds" | "quota_exhausted";
    sessionId: string;
    sessionCount: number;
    memoryCount: number;
    permissionSummary: string;
    warnings: string[];
    cols: number;
  };
}> = ({ item, tokens, expanded, dashboardProps }) => {
  if (item.kind === "banner") {
    return <Dashboard tokens={tokens} warnings={dashboardProps.warnings} />;
  }

  if (item.kind === "user") {
    return (
      <Box marginBottom={1} backgroundColor={tokens.userBg} paddingX={1}>
        <Text color={tokens.secondary} bold>
          ┃ »{" "}
        </Text>
        <Text color={tokens.fg} bold>
          {item.text}
        </Text>
      </Box>
    );
  }

  if (item.kind === "assistant") {
    const { cleanText, views } = extractStructuredViews(item.text);
    const mdLines = parseMarkdownLines(cleanText);
    return (
      <Box flexDirection="column" marginBottom={1} paddingLeft={1}>
        {mdLines.map((line, idx) => (
          <Box key={idx}>
            <Text>
              {line.spans.map((s, si) => (
                <Text
                  key={si}
                  color={tokens.noColor ? undefined : s.color ?? tokens.fg}
                  bold={s.bold}
                  dimColor={s.dim}
                  italic={s.italic}
                >
                  {s.text}
                </Text>
              ))}
            </Text>
          </Box>
        ))}
        {views.map((v, vi) => (
          <StructuredView key={vi} view={v} tokens={tokens} />
        ))}
      </Box>
    );
  }

  if (item.kind === "command") {
    return (
      <BashBlock
        command={item.text}
        cwd={item.cwd}
        status={item.status ?? (item.exitCode === 0 ? "completed" : "failed")}
        durationMs={item.durationMs}
        exitCode={item.exitCode}
        stdout={item.stdout}
        stderr={item.stderr}
        expanded={expanded}
        tokens={tokens}
      />
    );
  }

  if (item.kind === "error") {
    return (
      <Box marginBottom={1}>
        <Text color={tokens.error} bold>
          ✗ Error:{" "}
        </Text>
        <Text color={tokens.error}>{item.text}</Text>
      </Box>
    );
  }

  return (
    <Box marginBottom={1}>
      <Text color={tokens.secondary}>  ⎿  {item.text}</Text>
    </Box>
  );
};

export const App: React.FC<AppProps> = ({
  agent,
  config: initialConfig,
  tracker,
  memory,
  sessionId: initialSessionId,
  osLabel,
  desktopEnv,
  credsMissing,
  credsSummary = "not configured",
  initialFeed,
}) => {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const cols = (stdout as NodeJS.WriteStream | undefined)?.columns ?? 100;

  const [config, setConfig] = useState<AbashConfig>(initialConfig);
  const tokens = resolveTokens(config.theme);

  const [sessionId, setSessionId] = useState(initialSessionId);
  const [feed, setFeed] = useState<FeedItem[]>(
    initialFeed && initialFeed.length > 0 ? initialFeed : [{ id: "banner_0", kind: "banner", text: "" }]
  );
  const [streamingText, setStreamingText] = useState("");
  const [runningCommand, setRunningCommand] = useState<string | null>(null);
  const [progressSteps, setProgressSteps] = useState<ProgressStep[]>([]);

  const [inputValue, setInputValue] = useState("");
  const [cursorPos, setCursorPos] = useState(0);
  const [draftValue, setDraftValue] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const [phase, setPhase] = useState<UiPhase>("idle");
  const [busyStartMs, setBusyStartMs] = useState(0);
  const [expandOutputs, setExpandOutputs] = useState(false);
  const [showTrace, setShowTrace] = useState(false);

  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [approvalCursor, setApprovalCursor] = useState(0);

  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [panelCursor, setPanelCursor] = useState(0);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [slashCursor, setSlashCursor] = useState(0);
  const [pathCursor, setPathCursor] = useState(0);

  // Panel-specific states
  const [memLayer, setMemLayer] = useState<MemoryLayer | "all">("all");
  const [sessFilter, setSessFilter] = useState("");
  const [sessSearchMode, setSessSearchMode] = useState(false);
  const [sessConfirmDelete, setSessConfirmDelete] = useState<string | null>(null);
  const [sessStatusMsg, setSessStatusMsg] = useState<string | undefined>(undefined);

  const [contextTokens, setContextTokens] = useState(agent.getContextTokens());
  const [usage, setUsage] = useState(tracker.getUsage());

  const abortRef = useRef<AbortController | null>(null);
  const busy = phase !== "idle";

  const appendFeed = (item: Omit<FeedItem, "id">) => {
    setFeed((prev) => [...prev, { ...item, id: `${Date.now()}_${Math.random()}` }]);
  };

  const slashMatches = inputValue.startsWith("/") ? filterSlashCommands(inputValue) : [];
  const atTokenMatch = !inputValue.startsWith("/") ? inputValue.slice(0, cursorPos).match(/@([^\s]*)$/) : null;
  const pathMatches = atTokenMatch ? completeFilePaths(atTokenMatch[0], process.cwd(), 6) : [];

  const handleSubmitPrompt = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setSlashCursor(0);
    setPathCursor(0);

    if (trimmed === "/exit" || trimmed === "/quit") {
      exit();
      return;
    }
    if (trimmed === "/help") {
      appendFeed({
        kind: "status",
        text: "Panels: /settings /permissions /sessions /memory /model /skills /inspect | Actions: /compact /usage /theme /clear /exit",
      });
      return;
    }
    if (trimmed === "/clear") {
      agent.reset();
      setProgressSteps([]);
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
      const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(config.theme) + 1) % THEME_ORDER.length];
      const next = { ...config, theme: nextTheme };
      setConfig(next);
      saveConfig(next);
      appendFeed({ kind: "status", text: `Theme switched to ${nextTheme}.` });
      return;
    }
    if (trimmed === "/settings") {
      setPanelCursor(0);
      setActivePanel("settings");
      return;
    }
    if (trimmed === "/permissions") {
      setPanelCursor(0);
      setActivePanel("permissions");
      return;
    }
    if (trimmed === "/sessions") {
      setPanelCursor(0);
      setSessFilter("");
      setSessSearchMode(false);
      setSessConfirmDelete(null);
      setSessStatusMsg(undefined);
      setActivePanel("sessions");
      return;
    }
    if (trimmed === "/memory") {
      setPanelCursor(0);
      setActivePanel("memory");
      return;
    }
    if (trimmed === "/model") {
      setPanelCursor(0);
      setActivePanel("model");
      return;
    }
    if (trimmed === "/skills") {
      setPanelCursor(0);
      setActivePanel("skills");
      return;
    }
    if (trimmed === "/inspect") {
      setPanelCursor(0);
      setActivePanel("inspect");
      return;
    }
    if (trimmed === "/details") {
      setExpandOutputs((v) => {
        const next = !v;
        appendFeed({ kind: "status", text: `Bash output details: ${next ? "expanded" : "compact"}.` });
        return next;
      });
      return;
    }
    if (trimmed === "/trace") {
      setShowTrace((v) => {
        const next = !v;
        appendFeed({ kind: "status", text: `Developer trace ${next ? "enabled" : "disabled"}.` });
        return next;
      });
      return;
    }

    appendFeed({ kind: "user", text: trimmed });
    setPhase("thinking");
    setBusyStartMs(Date.now());
    setStreamingText("");
    setRunningCommand(null);
    setProgressSteps([]);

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
          onMemoryRetrieved: (count, layers) => {
            appendFeed({
              kind: "status",
              text: `${count} memories retrieved (${layers.join(", ")})`,
            });
          },
          onCommandPlanned: (call, policy) => {
            setApprovalCursor(0); // Always default to 1. Deny (Safest)
            setRunningCommand(call.command);
            setProgressSteps((prev) => [
              ...prev.map((s) => (s.status === "active" ? { ...s, status: "done" as const } : s)),
              { label: call.reason || call.command.slice(0, 52), status: "active", command: call.command },
            ]);
            setPhase("awaiting_approval");
            return new Promise<ApprovalChoice>((resolve) => {
              setPendingApproval({
                command: call.command,
                reason: call.reason,
                policy,
                resolve: (choice) => {
                  if (choice === "deny") {
                    setProgressSteps((prev) =>
                      prev.map((s) => (s.status === "active" ? { ...s, status: "failed" as const } : s))
                    );
                  }
                  setPhase(choice === "deny" ? "thinking" : "running_bash");
                  resolve(choice);
                },
              });
            });
          },
          onCommandResult: (call, result) => {
            setPhase("thinking");
            setRunningCommand(null);
            setProgressSteps((prev) =>
              prev.map((s) =>
                s.status === "active"
                  ? { ...s, status: result.exitCode === 0 ? ("done" as const) : ("failed" as const) }
                  : s
              )
            );
            const execStatus: BashExecStatus = result.timedOut
              ? "timed_out"
              : result.aborted
                ? "cancelled"
                : result.exitCode === 0
                  ? "completed"
                  : "failed";
            appendFeed({
              kind: "command",
              text: call.command,
              stdout: result.truncatedStdout,
              stderr: result.truncatedStderr,
              exitCode: result.exitCode,
              durationMs: result.durationMs,
              status: execStatus,
              cwd: process.cwd(),
            });
          },
          onStatus: (msg) => appendFeed({ kind: "status", text: msg }),
          onCompaction: (n) => appendFeed({ kind: "status", text: `Auto-compacted ${n} messages.` }),
          onTrace: (t) => {
            if (showTrace) {
              appendFeed({ kind: "status", text: formatTraceSummary(t) });
            }
          },
        },
        ac.signal
      );

      setStreamingText("");
      setRunningCommand(null);
      if (res.aborted) {
        appendFeed({ kind: "status", text: "Interrupted by user." });
      } else if (res.finalResponse) {
        appendFeed({ kind: "assistant", text: res.finalResponse });
      }
      setContextTokens(res.contextTokens);
      setUsage(tracker.getUsage());
    } catch (err) {
      setStreamingText("");
      setRunningCommand(null);
      if ((err as Error).name === "AbortError") {
        appendFeed({ kind: "status", text: "Interrupted by user." });
      } else {
        appendFeed({ kind: "error", text: (err as Error).message });
      }
    } finally {
      setPhase("idle");
      abortRef.current = null;
    }
  };

  useInput((input, key) => {
    if (key.ctrl && input === "c") {
      if (busy && abortRef.current) {
        if (pendingApproval) {
          const res = pendingApproval.resolve;
          setPendingApproval(null);
          res("deny");
        }
        abortRef.current.abort();
        return;
      }
      if (activePanel) {
        setActivePanel(null);
        return;
      }
      if (inputValue.length > 0) {
        setDraftValue(inputValue);
        setInputValue("");
        setCursorPos(0);
        return;
      }
      exit();
      return;
    }

    if (key.ctrl && input === "d" && !busy && inputValue.length === 0) {
      exit();
      return;
    }

    if (key.ctrl && input === "p" && !busy && !pendingApproval) {
      if (activePanel === "palette") {
        setActivePanel(null);
      } else {
        setPaletteQuery("");
        setPanelCursor(0);
        setActivePanel("palette");
      }
      return;
    }

    if (key.ctrl && input === "o") {
      if (activePanel === "inspect") {
        setActivePanel(null);
      } else {
        setExpandOutputs((v) => !v);
      }
      return;
    }

    if (key.ctrl && input === "y") {
      const lastCmd = [...feed].reverse().find((f) => f.kind === "command");
      if (lastCmd) {
        const text = lastCmd.stdout?.trim() || lastCmd.text;
        const res = copyToClipboard(text);
        appendFeed({
          kind: "status",
          text: res.ok ? `Copied to clipboard (${res.method}).` : "Clipboard unavailable.",
        });
      }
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

    if (busy && key.escape && abortRef.current) {
      abortRef.current.abort();
      return;
    }

    if (activePanel) {
      if (key.escape || input === "q") {
        setActivePanel(null);
        setSessConfirmDelete(null);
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

      if (activePanel === "palette") {
        const filtered = paletteQuery.trim()
          ? SLASH_COMMANDS.filter(
              (c) => fuzzyMatch(paletteQuery.trim(), c.cmd.slice(1)) || fuzzyMatch(paletteQuery.trim(), c.desc)
            )
          : SLASH_COMMANDS;
        if (key.return && filtered.length > 0) {
          const chosen = filtered[panelCursor % filtered.length];
          setActivePanel(null);
          setPaletteQuery("");
          void handleSubmitPrompt(chosen.cmd);
          return;
        }
        if (key.backspace || key.delete) {
          setPaletteQuery((q) => q.slice(0, -1));
          setPanelCursor(0);
          return;
        }
        if (input && !key.ctrl && !key.meta) {
          setPaletteQuery((q) => q + input);
          setPanelCursor(0);
        }
        return;
      }

      if (activePanel === "settings") {
        const cat = SETTINGS_CATEGORIES[panelCursor % SETTINGS_CATEGORIES.length];
        if (input === "r" || input === "R") {
          const resetCfg = structuredClone(DEFAULT_CONFIG);
          setConfig(resetCfg);
          saveConfig(resetCfg);
          return;
        }
        if (key.return || input === " ") {
          if (cat.id === "appearance") {
            const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(config.theme) + 1) % THEME_ORDER.length];
            const next = { ...config, theme: nextTheme };
            setConfig(next);
            saveConfig(next);
          } else if (cat.id === "models") {
            const nextTier: "fast" | "reasoning" = config.models.activeTier === "fast" ? "reasoning" : "fast";
            const next = { ...config, models: { ...config.models, activeTier: nextTier } };
            setConfig(next);
            saveConfig(next);
          } else if (cat.id === "general") {
            const nextMode: "inline" | "fullscreen" = config.tuiMode === "inline" ? "fullscreen" : "inline";
            const next = { ...config, tuiMode: nextMode };
            setConfig(next);
            saveConfig(next);
          }
        }
        if (cat.id === "bash" && (input === "+" || input === "-")) {
          const delta = input === "+" ? 5000 : -5000;
          const nextMs = Math.max(5000, config.limits.commandTimeoutMs + delta);
          const next = { ...config, limits: { ...config.limits, commandTimeoutMs: nextMs } };
          setConfig(next);
          saveConfig(next);
        }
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
        const chosen = KNOWN_MODELS[panelCursor % KNOWN_MODELS.length];
        const next: AbashConfig = {
          ...config,
          models: {
            ...config.models,
            activeTier: chosen.tier,
            [chosen.tier]: chosen.id,
          },
        };
        setConfig(next);
        saveConfig(next);
        setActivePanel(null);
        appendFeed({ kind: "status", text: `Activated model ${chosen.id} (${chosen.tier}).` });
        return;
      }

      if (activePanel === "memory") {
        if (key.tab) {
          const nextLayer = MEMORY_LAYERS[(MEMORY_LAYERS.indexOf(memLayer) + 1) % MEMORY_LAYERS.length];
          setMemLayer(nextLayer);
          setPanelCursor(0);
          return;
        }
        if (input === "d" || key.delete) {
          const mems = memory.listMemories(memLayer === "all" ? undefined : memLayer, 20);
          const target = mems[panelCursor % Math.max(1, mems.length)];
          if (target) {
            memory.deleteMemory(target.id);
            setPanelCursor((c) => Math.max(0, c - 1));
          }
        }
        return;
      }

      if (activePanel === "sessions") {
        if (sessSearchMode) {
          if (key.escape || key.return) {
            setSessSearchMode(false);
            return;
          }
          if (key.backspace || key.delete) {
            setSessFilter((q) => q.slice(0, -1));
            setPanelCursor(0);
            return;
          }
          if (input && !key.ctrl && !key.meta) {
            setSessFilter((q) => q + input);
            setPanelCursor(0);
          }
          return;
        }
        if (input === "/") {
          setSessSearchMode(true);
          return;
        }
        const list = sessFilter ? memory.searchSessions(sessFilter) : memory.listSessions(20);
        const target = list[panelCursor % Math.max(1, list.length)];
        if (sessConfirmDelete) {
          if (input.toLowerCase() === "y") {
            memory.deleteSession(sessConfirmDelete);
            setSessConfirmDelete(null);
            setSessStatusMsg("Session deleted.");
            setPanelCursor((c) => Math.max(0, c - 1));
          } else {
            setSessConfirmDelete(null);
          }
          return;
        }
        if (!target) return;
        if (key.return) {
          const msgs = memory.getSessionMessages(target.id, 60);
          agent.sessionId = target.id;
          agent.loadHistory(msgs);
          setSessionId(target.id);
          setFeed([
            ...buildFeedFromSession(memory, target.id),
            {
              id: `resumed_${Date.now()}`,
              kind: "status",
              text: `Resumed session ${target.id} (${target.title}).`,
            },
          ]);
          setActivePanel(null);
          return;
        }
        if (input === "f") {
          const forked = memory.forkSession(target.id);
          if (forked) setSessStatusMsg(`Forked to ${forked.id}`);
          return;
        }
        if (input === "e") {
          const outPath = path.join(getDataDir(), `session-${target.id}.json`);
          fs.writeFileSync(
            outPath,
            JSON.stringify({ session: target, messages: memory.getSessionMessages(target.id, 500) }, null, 2)
          );
          setSessStatusMsg(`Exported to ${outPath}`);
          return;
        }
        if (input === "d") {
          setSessConfirmDelete(target.id);
          return;
        }
      }
      return;
    }

    if (busy) return;

    if (slashMatches.length > 0 && inputValue.startsWith("/")) {
      if (key.tab) {
        const chosen = slashMatches[slashCursor % slashMatches.length];
        setInputValue(chosen.cmd);
        setCursorPos(chosen.cmd.length);
        return;
      }
      if (key.upArrow) {
        setSlashCursor((c) => (c - 1 + slashMatches.length) % slashMatches.length);
        return;
      }
      if (key.downArrow) {
        setSlashCursor((c) => (c + 1) % slashMatches.length);
        return;
      }
    }

    if (pathMatches.length > 0 && atTokenMatch) {
      if (key.tab) {
        const chosen = pathMatches[pathCursor % pathMatches.length];
        const before = inputValue.slice(0, cursorPos - atTokenMatch[0].length);
        const after = inputValue.slice(cursorPos);
        const inserted = `@${chosen}`;
        setInputValue(before + inserted + after);
        setCursorPos(before.length + inserted.length);
        return;
      }
      if (key.upArrow) {
        setPathCursor((c) => (c - 1 + pathMatches.length) % pathMatches.length);
        return;
      }
      if (key.downArrow) {
        setPathCursor((c) => (c + 1) % pathMatches.length);
        return;
      }
    }

    if (key.ctrl && input === "j") {
      const next = inputValue.slice(0, cursorPos) + "\n" + inputValue.slice(cursorPos);
      setInputValue(next);
      setCursorPos(cursorPos + 1);
      return;
    }

    if (key.return) {
      if (inputValue.endsWith("\\")) {
        const next = inputValue.slice(0, -1) + "\n";
        setInputValue(next);
        setCursorPos(next.length);
        return;
      }
      if (
        slashMatches.length > 0 &&
        inputValue.startsWith("/") &&
        !slashMatches.some((s) => s.cmd === inputValue.trim())
      ) {
        const chosen = slashMatches[slashCursor % slashMatches.length];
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
      setDraftValue(inputValue);
      setInputValue("");
      setCursorPos(0);
      return;
    }
    if (key.ctrl && input === "r" && draftValue && !inputValue) {
      setInputValue(draftValue);
      setCursorPos(draftValue.length);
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
      setPathCursor(0);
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
      const clean = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const next = inputValue.slice(0, cursorPos) + clean + inputValue.slice(cursorPos);
      setInputValue(next);
      setCursorPos(cursorPos + clean.length);
      setSlashCursor(0);
      setPathCursor(0);
    }
  });

  const activeModel = config.models[config.models.activeTier];
  const splitIdx = Math.max(1, feed.length - RECENT_INTERACTIVE_COUNT);
  const staticFeed = feed.slice(0, splitIdx);
  const recentFeed = feed.slice(splitIdx);

  const policy = agent.permissions.getPolicy();
  const permSummary = `read=${policy.categories.readOnly}, write=${policy.categories.fileModify}, priv=${policy.categories.privileged}`;

  const dashboardProps = {
    osLabel,
    desktopEnv,
    model: activeModel,
    tier: config.models.activeTier,
    cfStatus: credsMissing
      ? ("missing_creds" as const)
      : tracker.isOverLimit(config.limits.dailyNeuronLimit)
        ? ("quota_exhausted" as const)
        : ("ready" as const),
    sessionId,
    sessionCount: memory.listSessions(100).length,
    memoryCount: memory.listMemories(undefined, 1000).length,
    permissionSummary: permSummary,
    warnings: credsMissing ? ["Cloudflare credentials missing. Run `abash auth` or set env vars."] : [],
    cols,
  };

  const sessionsList = sessFilter ? memory.searchSessions(sessFilter) : memory.listSessions(20);
  const sessionMsgCounts: Record<string, number> = {};
  if (activePanel === "sessions") {
    for (const s of sessionsList) {
      sessionMsgCounts[s.id] = memory.getSessionMessages(s.id, 500).length;
    }
  }

  let dbSizeLabel = "0 KB";
  if (activePanel === "memory") {
    try {
      const stat = fs.statSync(path.join(getDataDir(), "abash.db"));
      dbSizeLabel = `${(stat.size / 1024).toFixed(1)} KB`;
    } catch {
      dbSizeLabel = "in-memory";
    }
  }

  const agentState =
    phase === "awaiting_approval"
      ? "approval"
      : phase === "running_bash"
        ? "running"
        : phase === "thinking"
          ? "thinking"
          : "idle";

  return (
    <Box flexDirection="column" paddingX={1}>
      <Static items={staticFeed}>
        {(item) => (
          <FeedEntry
            key={item.id}
            item={item}
            tokens={tokens}
            expanded={expandOutputs}
            dashboardProps={dashboardProps}
          />
        )}
      </Static>

      {recentFeed.map((item) => (
        <FeedEntry
          key={item.id}
          item={item}
          tokens={tokens}
          expanded={expandOutputs}
          dashboardProps={dashboardProps}
        />
      ))}

      {progressSteps.length > 0 && busy ? (
        <TaskProgress steps={progressSteps} tokens={tokens} expanded={expandOutputs} />
      ) : null}

      {streamingText ? (
        <Box flexDirection="column" marginBottom={1}>
          {parseMarkdownLines(streamingText).map((line, idx) => (
            <Box key={idx}>
              <Text color={tokens.primary} bold>
                {idx === 0 ? "◆ " : "  "}
              </Text>
              <Text>
                {line.spans.map((s, si) => (
                  <Text key={si} color={tokens.noColor ? undefined : s.color ?? tokens.fg} bold={s.bold}>
                    {s.text}
                  </Text>
                ))}
              </Text>
            </Box>
          ))}
        </Box>
      ) : null}

      {busy && !pendingApproval ? (
        <Spinner
          mode={phase === "running_bash" ? "running" : "thinking"}
          label={
            phase === "running_bash" && runningCommand
              ? `Bash: ${runningCommand.slice(0, 56)}`
              : "Thinking"
          }
          startedAtMs={busyStartMs}
          tokens={tokens}
          hint="Esc/Ctrl+C interrupt"
        />
      ) : null}

      {pendingApproval ? (
        <ApprovalModal
          command={pendingApproval.command}
          reason={pendingApproval.reason}
          policy={pendingApproval.policy}
          cursor={approvalCursor}
          tokens={tokens}
        />
      ) : null}

      {activePanel === "palette" ? (
        <CommandPalette query={paletteQuery} cursor={panelCursor} tokens={tokens} />
      ) : null}

      {activePanel === "settings" ? (
        <SettingsPanel
          config={config}
          tokens={tokens}
          catCursor={panelCursor}
          cols={cols}
          credsSummary={credsSummary}
        />
      ) : null}

      {activePanel === "permissions" ? (
        <PermissionsPanel policy={policy} cursor={panelCursor} tokens={tokens} />
      ) : null}

      {activePanel === "sessions" ? (
        <SessionsPanel
          sessions={sessionsList}
          messageCounts={sessionMsgCounts}
          cursor={panelCursor}
          searchQuery={sessFilter}
          confirmDeleteId={sessConfirmDelete}
          statusMessage={sessStatusMsg}
          cols={cols}
          tokens={tokens}
        />
      ) : null}

      {activePanel === "memory" ? (
        <MemoryPanel
          memories={memory.listMemories(memLayer === "all" ? undefined : memLayer, 20)}
          cursor={panelCursor}
          layerFilter={memLayer}
          dbSizeLabel={dbSizeLabel}
          tokens={tokens}
        />
      ) : null}

      {activePanel === "model" ? (
        <ModelPanel activeModel={activeModel} cursor={panelCursor} tokens={tokens} />
      ) : null}

      {activePanel === "skills" ? (
        <Box borderStyle="round" borderColor={tokens.success} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={tokens.success}>
            Loaded Skills <Text color={tokens.muted}>(Esc close)</Text>
          </Text>
          {loadAllSkills().map((sk) => (
            <Text key={sk.name}>
              <Text color={tokens.primary}>• {sk.name.padEnd(23)}</Text>
              <Text color={tokens.muted}>{sk.description}</Text>
            </Text>
          ))}
        </Box>
      ) : null}

      {activePanel === "inspect" ? (
        <Box borderStyle="round" borderColor={tokens.secondary} paddingX={2} flexDirection="column" marginBottom={1}>
          <Text bold color={tokens.secondary}>
            Command Timeline Inspector <Text color={tokens.muted}>(Ctrl+O or Esc close)</Text>
          </Text>
          {feed
            .filter((f) => f.kind === "command")
            .slice(-5)
            .map((cmd) => (
              <BashBlock
                key={cmd.id}
                command={cmd.text}
                cwd={cmd.cwd}
                status={cmd.status ?? "completed"}
                durationMs={cmd.durationMs}
                exitCode={cmd.exitCode}
                stdout={cmd.stdout}
                stderr={cmd.stderr}
                expanded={true}
                tokens={tokens}
              />
            ))}
        </Box>
      ) : null}

      {!pendingApproval && !activePanel ? (
        <>
          <Composer
            value={inputValue}
            cursorPos={cursorPos}
            busy={busy}
            cols={cols}
            tokens={tokens}
            slashMatches={slashMatches}
            slashCursor={slashCursor}
            pathMatches={pathMatches}
            pathCursor={pathCursor}
          />
          <StatusBar
            tokens={tokens}
            agentState={agentState}
            model={activeModel}
            tier={config.models.activeTier}
            cwd={process.cwd()}
            contextTokens={contextTokens}
            maxContextTokens={6000}
            neuronsUsed={usage.estimatedNeurons}
            neuronLimit={config.limits.dailyNeuronLimit}
            sessionId={sessionId}
            permissionMode={`read:${policy.categories.readOnly}`}
            cols={cols}
          />
        </>
      ) : null}
    </Box>
  );
};
